import { mkdir, readdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { atomicJson, executorLockStatus, exists, fail, hash, now, processExited, readJson, withLock } from './common.mjs';
import { taskContract } from './contracts.mjs';
import { baseline, workflowVersion } from './project.mjs';
import { evaluateIntegrationGate, requirementChanged } from './integration-gates.mjs';

export const stages = ['read', 'analysis', 'planning', 'implementing', 'verifying', 'completed', 'needs_input', 'blocked', 'failed'];

export function needsInput(task, plan) {
  return !task.request.trim() || !task.acceptanceCriteria.some(item => item.required) || Boolean(plan?.questions.length);
}

// Check attempts are append-only. Keep the complete history for diagnosis, but
// let only the latest attempt of each check validate the current revision.
export function currentEvidence(state, baselineHash) {
  const latest = new Map();
  const evidence = new Map();
  const superseded = new Map();
  for (const item of state.checks) {
    if (item.taskHash !== state.taskHash || item.planHash !== state.planHash) continue;
    if (item.baselineHash !== baselineHash && item.baselineBeforeHash !== baselineHash && item.baselineAfterHash !== baselineHash) continue;
    latest.set(item.checkId, item);
  }
  for (const item of state.checks) {
    const last = latest.get(item.checkId);
    if (last && item.baselineHash === baselineHash && item.id !== last.id) superseded.set(item.id, last);
    else evidence.set(item.id, item);
  }
  for (const item of state.evidence) {
    fail(evidence.has(item.id) || superseded.has(item.id), 'EVIDENCE_ID_CONFLICT', 'A manual evidence ID collides with a check attempt.');
    evidence.set(item.id, item);
  }
  return { evidence, superseded };
}
export async function loadRun(path) {
  const run = resolve(path);
  const state = await readJson(join(run, 'state.json'), 2 * 1024 * 1024);
  const task = await readJson(join(run, 'task.json'));
  fail(state.schemaVersion !== 1 || state.taskId !== task.id || state.taskHash !== hash(task), 'RUN_INTEGRITY_ERROR', 'Task/state hashes disagree; use the explicit amend command, not manual edits.');
  const plan = state.planHash ? await readJson(join(run, 'plan.json')) : null;
  fail(plan && hash(plan) !== state.planHash, 'RUN_INTEGRITY_ERROR', 'Plan/state hashes disagree; use the explicit plan command.');
  return { run, state, task, plan };
}

// Only a command holding this run's write lock may reconcile an abandoned
// check. Its attempt ID stays consumed, so old successes cannot fill the gap.
export async function loadForMutation(path) {
  const data = await loadRun(path);
  const active = data.state.activeCheck;
  if (!active) return data;
  fail(active.childPid && !processExited(active.childPid), 'CHECK_PROCESS_ACTIVE', 'An interrupted check still has a live child. Inspect status before resuming.');
  const match = /^check-(.+)-(\d+)$/.exec(active.id);
  fail(!match, 'RUN_INTEGRITY_ERROR', 'Interrupted check has an invalid attempt ID.');
  const interrupted = {
    id: active.id, checkId: match[1], attempt: Number(match[2]), type: 'automatic_check',
    startedAt: active.startedAt, finishedAt: now(), exitCode: null, status: 'not_run', interrupted: true,
    taskHash: active.taskHash || data.state.taskHash, planHash: active.planHash || data.state.planHash,
    baselineHash: active.baselineHash || (await baseline(data.task, data.plan, data.state.taskHash, data.state.planHash)).hash,
  };
  data.state.checks.push(interrupted);
  delete data.state.activeCheck;
  data.state.status = 'blocked';
  data.state.summary = 'Interrupted verification needs a new attempt: ' + active.id;
  await saveState(data);
  return data;
}
export async function saveState(data) { data.state.updatedAt = now(); fail(JSON.stringify(data.state).length > 2 * 1024 * 1024, 'STATE_LIMIT', 'Run state is too large; keep a bounded task and evidence history.'); await atomicJson(join(data.run, 'state.json'), data.state); }
export async function intake(taskFile, runPath) {
  const task = await taskContract(await readJson(resolve(taskFile)), dirname(resolve(taskFile)));
  const run = resolve(runPath);
  fail(run === task.projectRoot, 'INVALID_RUN_DIRECTORY', 'Run directory cannot be the project root.');
  await mkdir(run, { recursive: true });
  return withLock(run, async () => {
    if (await exists(join(run, 'state.json'))) {
      const old = await loadRun(run);
      fail(old.task.id !== task.id || old.state.taskHash !== hash(task), 'TASK_INPUT_CONFLICT', 'This run already belongs to different task input. Use amend for an explicit revision.');
      return { runDir: run, taskId: task.id, status: old.state.status, reused: true, taskHash: old.state.taskHash, statePath: join(run, 'state.json'), taskPath: join(run, 'task.json') };
    }
    fail((await readdir(run)).some(name => name !== '.runtime.lock'), 'RUN_NOT_EMPTY', 'A new run must use an empty dedicated directory.');
    const gaps = [];
    if (!task.request.trim()) gaps.push('request is empty');
    if (!task.acceptanceCriteria.some(item => item.required)) gaps.push('at least one required acceptance criterion is missing');
    const state = { schemaVersion: 1, workflowVersion: await workflowVersion(), taskId: task.id, taskHash: hash(task), status: gaps.length ? 'needs_input' : 'read', summary: gaps.join('; ') || 'Task received; project and instruction context still need review.', createdAt: now(), updatedAt: now(), planHash: null, checks: [], evidence: [], history: [] };
    await atomicJson(join(run, 'task.json'), task); await atomicJson(join(run, 'state.json'), state);
    return { runDir: run, taskId: task.id, status: state.status, reused: false, taskHash: state.taskHash, statePath: join(run, 'state.json'), taskPath: join(run, 'task.json'), gaps };
  });
}

export async function amendRun(data, file, allowScopeChange, reason) {
  const next = await taskContract(await readJson(resolve(file)), dirname(resolve(file)));
  fail(next.id !== data.task.id || next.projectRoot !== data.task.projectRoot, 'TASK_IDENTITY_CHANGED', 'An amended task must retain its ID and projectRoot.');
  const removed = data.task.acceptanceCriteria.some(old => {
    const item = next.acceptanceCriteria.find(criterion => criterion.id === old.id);
    return !item || (old.required && item.required === false) || old.text !== item.text || old.evidenceType !== item.evidenceType || requirementChanged(old.integrationRequirement, item.integrationRequirement);
  });
  const prefixContains = (outer, inner) => outer === '.' || inner === outer || inner.startsWith(`${outer}/`);
  const oldIncludes = data.task.scope.include.length ? data.task.scope.include : ['.'];
  const newIncludes = next.scope.include.length ? next.scope.include : ['.'];
  const scopeChanged = newIncludes.some(prefix => !oldIncludes.some(old => prefixContains(old, prefix)))
    || data.task.scope.exclude.some(old => !next.scope.exclude.some(prefix => prefixContains(prefix, old)) && newIncludes.some(prefix => prefixContains(prefix, old) || prefixContains(old, prefix)));
  fail((removed || scopeChanged) && (!allowScopeChange || !reason?.trim()), 'SCOPE_CHANGE_DECLARATION_REQUIRED', 'Changing/removing acceptance criteria or expanding scope requires --allow-scope-change and --reason; this is an audit declaration, not identity verification.');
  if (hash(next) === data.state.taskHash) return { taskId: next.id, unchanged: true, status: data.state.status };
  const archive = `history/task-${data.state.history.length + 1}.json`;
  await atomicJson(join(data.run, archive), data.task);
  data.state.history.push({ taskHash: data.state.taskHash, archivedTask: archive, reason: reason || 'Explicit amendment of task information.', scopeChangeDeclared: Boolean(allowScopeChange), at: now() });
  // Revision-specific evidence expires, but the first observed content of each
  // planned file stays relevant to the cumulative change report.
  if (data.plan) data.state.previousTargets = data.plan.changedFiles;
  data.task = next; data.state.taskHash = hash(next); data.state.planHash = null; delete data.state.resultHash;
  data.state.status = needsInput(next) ? 'needs_input' : 'analysis'; data.state.summary = 'Task amended; create/review a new plan. Earlier evidence belongs to the old task hash.';
  await atomicJson(join(data.run, 'task.json'), next); await saveState(data);
  return { taskId: next.id, status: data.state.status, taskHash: data.state.taskHash, oldEvidenceInvalidated: true };
}

export async function auditRun(data) {
  const current = await baseline(data.task, data.plan, data.state.taskHash, data.state.planHash);
  let result;
  if (await exists(join(data.run, 'result.json'))) result = await readJson(join(data.run, 'result.json'), 2 * 1024 * 1024);
  const { evidence, superseded } = currentEvidence(data.state, current.hash);
  const active = data.state.activeCheck;
  const activeCheck = active ? { ...active, status: active.ownerPid && !processExited(active.ownerPid) ? 'running'
    : active.childPid && !processExited(active.childPid) ? 'child_active' : 'interrupted' } : null;
  const staleEvidence = [...data.state.checks, ...data.state.evidence].filter(item => item.baselineHash !== current.hash || superseded.has(item.id)).map(item => item.id);
  let resultFresh = Boolean(result && data.state.resultHash && hash(result) === data.state.resultHash && result.status === data.state.status && result.baseline?.hash === current.hash && result.taskId === data.task.id);
  let integrationVerification = [];
  if (data.plan) {
    const mappings = new Map((result?.acceptance || []).map(item => [item.id, item.evidenceIds || []]));
    integrationVerification = await evaluateIntegrationGate({ run: data.run, task: data.task, plan: data.plan, baseline: current, evidence, mappings, taskHash: data.state.taskHash, planHash: data.state.planHash });
    if (result?.status === 'completed' && integrationVerification.some(report => data.task.acceptanceCriteria.find(item => item.id === report.criterionId)?.required && report.status !== 'passed')) resultFresh = false;
    if (result?.integrationVerification && hash(result.integrationVerification) !== hash(integrationVerification)) resultFresh = false;
  }
  if (resultFresh) {
    const { evidenceIntegrity } = await import('./checks.mjs');
    if (result.status === 'completed') {
      resultFresh = !needsInput(data.task, data.plan) && !data.state.activeCheck &&
        data.task.acceptanceCriteria.filter(item => item.required).every(item => {
          const mapped = result.acceptance.find(record => record.id === item.id);
          return mapped?.status === 'passed' && mapped.evidenceIds.length > 0 &&
            mapped.evidenceIds.every(id => evidence.get(id)?.status === 'passed');
        });
    }
    resultFresh = resultFresh && result.acceptance.every(item => item.evidenceIds.every(id => evidence.has(id) && evidence.get(id).baselineHash === current.hash));
    if (resultFresh) for (const item of result.acceptance) for (const id of item.evidenceIds) if (!(await evidenceIntegrity(data.run, evidence.get(id)))) resultFresh = false;
  }
  return { integrationVerification, runDir: data.run, taskId: data.task.id, status: data.state.status, summary: data.state.summary, workflowVersion: data.state.workflowVersion, currentWorkflowVersion: current.workflowVersion, taskHash: data.state.taskHash, planHash: data.state.planHash, baselineHash: current.hash, resultFresh, staleEvidence,
    executorLock: executorLockStatus(data.run), activeCheck,
    checks: data.state.checks.map(({ id, status, exitCode, timedOut }) => ({ id, status, exitCode, timedOut })), manualEvidence: data.state.evidence.map(({ id, type, status }) => ({ id, type, status })), taskPath: join(data.run, 'task.json'), planPath: data.plan ? join(data.run, 'plan.json') : null, statePath: join(data.run, 'state.json'), resultPath: result ? join(data.run, 'result.json') : null, baselineScope: current.scope };
}
