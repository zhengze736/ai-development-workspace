#!/usr/bin/env node
import { pathToFileURL } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { atomicJson, checkedProjectPath, fail, hash, now, readJson, RuntimeError, validId, withLock } from './lib/common.mjs';
import { planContract, resultDraft } from './lib/contracts.mjs';
import { auditRun, amendRun, currentEvidence, intake, loadForMutation, loadRun, needsInput, saveState, stages } from './lib/store.mjs';
import { baseline, fingerprintFile, probeProject } from './lib/project.mjs';
import { evidenceIntegrity, recordEvidence, runCheck } from './lib/checks.mjs';
import { evaluateIntegrationGate } from './lib/integration-gates.mjs';

const usage = 'intake --task file --run dir; amend --run dir --file task.json; probe --project dir [--run dir]; plan --run dir --file plan.json; stage --run dir --to stage; check --run dir --id name --argv-file file [--timeout-ms n]; evidence --run dir --file evidence.json; finish --run dir --file draft.json; status|resume --run dir';
function parse(argv) {
  const command = argv[0]; const options = {};
  for (let index = 1; index < argv.length; index++) {
    const key = argv[index]; fail(!key.startsWith('--'), 'INVALID_ARGUMENT', usage);
    if (key === '--allow-scope-change') options[key.slice(2)] = true;
    else { fail(index + 1 >= argv.length || argv[index + 1].startsWith('--'), 'INVALID_ARGUMENT', `${key} needs a value.`); options[key.slice(2)] = argv[++index]; }
  }
  const allowed = { intake: ['task', 'run'], amend: ['run', 'file', 'allow-scope-change', 'reason'], probe: ['project', 'run'], plan: ['run', 'file'], stage: ['run', 'to', 'reason'], check: ['run', 'id', 'argv-file', 'timeout-ms'], evidence: ['run', 'file'], 'record-evidence': ['run', 'file'], finish: ['run', 'file'], status: ['run'], resume: ['run'] };
  fail(!allowed[command] || Object.keys(options).some(key => !allowed[command].includes(key)), 'INVALID_ARGUMENT', usage);
  return { command, options };
}
const required = (options, key) => { fail(!options[key], 'MISSING_ARGUMENT', `--${key} is required.`); return options[key]; };

async function attachPlan(data, file) {
  const plan = planContract(await readJson(resolve(file)), data.task);
  for (const path of plan.changedFiles) await checkedProjectPath(data.task.projectRoot, path, data.task.scope);
  for (const path of plan.baselineFiles) await checkedProjectPath(data.task.projectRoot, path, data.task.scope, false);
  const planHash = hash(plan);
  const initial = await baseline(data.task, plan, data.state.taskHash, planHash);
  const original = new Map((data.state.initialBaseline?.files || []).map(item => [item.path, item]));
  const previousTargets = data.plan?.changedFiles || data.state.previousTargets || [];
  for (const path of previousTargets) {
    if (plan.changedFiles.includes(path)) continue;
    const checked = await checkedProjectPath(data.task.projectRoot, path, data.task.scope, false);
    const current = await fingerprintFile(checked.path, path);
    fail(hash(current) !== hash(original.get(path)), 'UNREPORTED_CHANGE', 'A revised plan omitted a modified file. Keep it declared or reconcile the change with the task owner.', 2, { path });
  }
  initial.files = initial.files.map(item => original.get(item.path) || item);
  delete data.state.previousTargets;
  data.plan = plan; data.state.planHash = planHash; data.state.initialBaseline = initial;
  data.state.status = needsInput(data.task, plan) ? 'needs_input' : 'planning'; data.state.summary = plan.summary;
  await atomicJson(join(data.run, 'plan.json'), plan); await saveState(data);
  return { taskId: data.task.id, status: data.state.status, planHash, plannedChangedFiles: plan.changedFiles, baselineHash: initial.hash, baselineScope: initial.scope };
}

async function finish(data, file) {
  const draft = resultDraft(await readJson(resolve(file)));
  fail(!data.plan, 'PLAN_REQUIRED', 'A recorded plan is needed for a final result.');
  for (const path of draft.changedFiles) { await checkedProjectPath(data.task.projectRoot, path, data.task.scope); fail(!data.plan.changedFiles.includes(path.replaceAll('\\', '/')), 'UNPLANNED_CHANGE', 'Result changedFiles must come from plan.changedFiles.'); }
  const current = await baseline(data.task, data.plan, data.state.taskHash, data.state.planHash);
  const first = new Map((data.state.initialBaseline?.files || []).map(item => [item.path, item]));
  const changed = current.files.filter(item => data.plan.changedFiles.includes(item.path) && hash(item) !== hash(first.get(item.path))).map(item => item.path);
  fail(changed.some(path => !draft.changedFiles.includes(path)), 'UNREPORTED_CHANGE', 'Result omitted a modified planned file. Agent must also audit undeclared changes; runtime does not scan them.');
  const { evidence, superseded } = currentEvidence(data.state, current.hash);
  const mappings = new Map(draft.acceptance.map(item => [item.id, item.evidenceIds || []]));
  fail([...mappings.keys()].some(id => !data.task.acceptanceCriteria.some(item => item.id === id)), 'UNKNOWN_CRITERION', 'Result contains an unknown acceptance ID.');
  const acceptance = [];
  for (const criterion of data.task.acceptanceCriteria) {
    const ids = mappings.get(criterion.id) || []; let status = ids.length ? 'passed' : 'not_run'; let reason = ids.length ? '' : 'No evidence was mapped.';
    for (const id of ids) {
      const item = evidence.get(id);
      const latest = superseded.get(id);
      if (latest) {
        status = latest.status === 'failed' ? 'failed' : 'not_run';
        reason = 'An earlier check attempt was superseded by ' + latest.id + ' (' + latest.status + '). Review and map the current attempt.';
        break;
      }
      if (!item) { status = 'not_run'; reason = 'Evidence ID was not produced or recorded by this run.'; break; }
      if (item.baselineHash !== current.hash || item.taskHash !== data.state.taskHash || item.planHash !== data.state.planHash) { status = 'not_run'; reason = 'Evidence is stale for the current declared baseline.'; break; }
      if (criterion.evidenceType !== 'any' && item.type !== criterion.evidenceType) { status = 'not_run'; reason = 'Evidence type does not match the criterion; manual declarations are not automatic execution proof.'; break; }
      if (!(await evidenceIntegrity(data.run, item))) { status = 'not_run'; reason = 'Evidence files are missing or their hashes changed.'; break; }
      if (item.status === 'failed') { status = 'failed'; reason = 'Mapped verification failed.'; }
      else if (item.status !== 'passed' && status !== 'failed') { status = 'not_run'; reason = 'Mapped verification did not run.'; }
    }
    acceptance.push({ ...criterion, status, evidenceIds: ids, ...(reason ? { reason } : {}) });
  }
  const integrationVerification = await evaluateIntegrationGate({ run: data.run, task: data.task, plan: data.plan, baseline: current, evidence, mappings, taskHash: data.state.taskHash, planHash: data.state.planHash });
  for (const report of integrationVerification) if (report.status !== 'passed') {
    const item = acceptance.find(criterion => criterion.id === report.criterionId);
    if (item.status !== 'failed') item.status = 'not_run';
    item.reason = report.gaps.join(' ');
  }
  const missingInput = needsInput(data.task, data.plan);
  const mandatory = acceptance.filter(item => item.required);
  const status = missingInput ? 'needs_input' : mandatory.some(item => item.status === 'failed') ? 'failed' : mandatory.some(item => item.status !== 'passed') ? 'blocked' : 'completed';
  const remaining = [...(draft.remaining || []), ...acceptance.filter(item => item.required && item.status !== 'passed').map(item => `${item.id}: ${item.reason}`)];
  if (missingInput) remaining.push('Resolve the task/plan requirement or acceptance gaps before completion.');
  const result = { schemaVersion: 1, workflowVersion: current.workflowVersion, taskId: data.task.id, status, deployment: false, summary: draft.summary, changedFiles: draft.changedFiles.map(path => path.replaceAll('\\', '/')), acceptance, checks: [...data.state.checks, ...data.state.evidence], remaining, context: { ...data.task.context, ...(draft.context || {}), workflowVersion: current.workflowVersion, baselineScope: current.scope, agentResponsibilities: 'Review actual scripts, business mappings and all actual changes. Runtime is not a sandbox and does not cover undeclared files.' }, sourceRouting: data.task.sourceRouting, baseline: current, completedAt: now() };
  result.context.skillUsage=data.plan.skillUsage||[];result.context.skillUsageBasis='Agent-attested use of the recorded skill content; presence or selection alone is not proof of use.';
  delete result.context.integrationVerification;
  if (integrationVerification.length) result.integrationVerification = integrationVerification;
  await atomicJson(join(data.run, 'result.json'), result); data.state.status = status; data.state.summary = result.summary; data.state.resultHash = hash(result); await saveState(data);
  const { resultFresh } = await auditRun(data);
  return { taskId: data.task.id, status, resultPath: join(data.run, 'result.json'), resultFresh, acceptance: acceptance.map(({ id, status, evidenceIds, reason }) => ({ id, status, evidenceIds, ...(reason ? { reason } : {}) })), integrationVerification, remaining };
}

export async function execute(argv) {
  if (argv.length === 1 && ['--help', '-h', 'help'].includes(argv[0])) return { command: 'help', usage, node: '>=22', deployment: false, schemas: ['task.schema.json', 'plan.schema.json', 'check.schema.json', 'evidence.schema.json', 'integration.schema.json', 'integration-trace.schema.json', 'result.schema.json'], limits: 'Known-file probe; declared-file baseline; reviewed argv with shell:false. Optional integration gates compare executor-reported environments/events; they do not prove physical audibility. This is not a sandbox.' };
  const { command, options } = parse(argv);
  if (command === 'intake') return { command, ...await intake(required(options, 'task'), required(options, 'run')) };
  if (command === 'probe') {
    const project = await probeProject(required(options, 'project'));
    if (options.run) {
      await withLock(resolve(options.run), async () => {
        const data = await loadForMutation(options.run);
        fail(project.projectRoot !== data.task.projectRoot, 'PROJECT_MISMATCH', 'Probe project differs from this task.');
        await atomicJson(join(data.run, 'probe.json'), project);
        if (['read', 'analysis', 'needs_input'].includes(data.state.status)) {
          data.state.status = needsInput(data.task, data.plan) ? 'needs_input' : 'analysis';
          data.state.summary = 'Bounded project declarations inspected; agent must review actual instruction files and script content.';
          await saveState(data);
        }
      });
    }
    return { command, ...project };
  }
  const run = resolve(required(options, 'run'));
  if (command === 'status' || command === 'resume') return { command, ...await auditRun(await loadRun(run)) };
  return withLock(run, async () => {
    const data = await loadForMutation(run);
    if (command === 'amend') return { command, ...await amendRun(data, required(options, 'file'), options['allow-scope-change'], options.reason) };
    if (command === 'plan') return { command, ...await attachPlan(data, required(options, 'file')) };
    if (command === 'stage') {
      const stage = required(options, 'to'); fail(!stages.includes(stage) || stage === 'completed', 'INVALID_STAGE', 'Completed can only be established by finish with fresh required evidence.');
      fail(['blocked', 'needs_input', 'failed'].includes(stage) && !options.reason?.trim(), 'STAGE_REASON_REQUIRED', 'This stage needs a brief factual --reason.');
      data.state.status = stage; data.state.summary = options.reason || `Agent entered ${stage}; this is progress, not a verification outcome.`; await saveState(data); return { command, taskId: data.task.id, status: stage };
    }
    if (command === 'check') return { command, evidence: await runCheck(data, required(options, 'id'), required(options, 'argv-file'), options['timeout-ms']) };
    if (command === 'evidence' || command === 'record-evidence') return { command, evidence: await recordEvidence(data, required(options, 'file')) };
    if (command === 'finish') return { command, ...await finish(data, required(options, 'file')) };
    throw new RuntimeError('INVALID_ARGUMENT', usage);
  });
}

export async function main(argv = process.argv.slice(2)) {
  try {
    const result = await execute(argv); console.log(JSON.stringify({ ok: true, ...result }));
    if ((result.evidence && result.evidence.status !== 'passed') || (result.command === 'finish' && (result.status !== 'completed' || !result.resultFresh))) process.exitCode = 1;
  } catch (error) {
    console.log(JSON.stringify({ ok: false, error: { code: error.code || 'RUNTIME_ERROR', message: error instanceof RuntimeError ? error.message : 'Runtime operation failed; inspect the named inputs and permissions.', ...(error.details ? { details: error.details } : {}) } }));
    process.exitCode = error.exitCode || 2;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
