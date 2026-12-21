import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { execute } from '../scripts/runtime.mjs';
import { CLAIMS, REQUIRED_CASES, validateTrace } from '../scripts/lib/integration-gates.mjs';
import { integrationContract, integrationTrace } from './fixtures/integration.mjs';

const json = (path, value) => writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const cli = fileURLToPath(new URL('../scripts/runtime.mjs', import.meta.url));
async function invoke(argv) {
  const processResult = spawn(process.execPath, [cli, ...argv], { shell: false, windowsHide: true });
  let stdout = ''; let stderr = ''; processResult.stdout.on('data', chunk => { stdout += chunk; }); processResult.stderr.on('data', chunk => { stderr += chunk; });
  const code = await new Promise((resolve, reject) => { processResult.once('error', reject); processResult.once('close', resolve); });
  assert.equal(stderr, ''); return { code, body: JSON.parse(stdout) };
}
async function fixture(t, { environment = 'simulated', traceEnvironment = environment, claims = ['ui.rendered'], contract = integrationContract(claims), evidenceType = 'automatic_check' } = {}) {
  const project = await mkdtemp(join(tmpdir(), 'workflow-integration-')); t.after(() => rm(project, { recursive: true, force: true }));
  const run = join(project, 'run');
  await writeFile(join(project, 'sdk.mjs'), 'export const version = "1.0.0";\n'); await writeFile(join(project, 'contract.mjs'), 'export const transport = "fixture";\n');
  await writeFile(join(project, 'runner.mjs'), 'import {readFile,writeFile} from "node:fs/promises";const trace=JSON.parse(await readFile("trace-input.json","utf8"));await writeFile("trace-output.json",JSON.stringify(trace));console.log("Fixture emitted structured observations; no remote service/device used.");\n');
  const task = { schemaVersion: 1, id: 'integration-task', projectRoot: project, request: 'Verify a runtime integration contract, without deployment.', deployment: false, acceptanceCriteria: [{ id: 'runtime', text: 'Validate runtime observations in the declared environment.', required: true, evidenceType, integrationRequirement: { contractId: 'sample-flow', environment, claims } }], context: { integrationVerification: 'forged-task-value' } };
  const plan = { schemaVersion: 1, summary: 'Review contract, then verify bounded observations.', steps: ['Review sources', 'Run fixtures'], changedFiles: [], baselineFiles: ['runner.mjs'], integrationContracts: contract ? [contract] : [] };
  const command = { argv: [process.execPath, 'runner.mjs'], reviewed: true, reviewNote: 'Reviewed local fixture generator; no network/audio/device operation.', integrationEvidence: { contractId: 'sample-flow', environment: traceEnvironment, traceFile: 'project:trace-output.json' } };
  const taskFile = join(project, 'task-input.json'); const planFile = join(project, 'plan-input.json'); const commandFile = join(project, 'command-input.json'); const draftFile = join(project, 'draft-input.json');
  await json(taskFile, task); await json(planFile, plan); await json(commandFile, command); await json(join(project, 'trace-input.json'), integrationTrace(traceEnvironment, claims));
  await execute(['intake', '--task', taskFile, '--run', run]); await execute(['plan', '--run', run, '--file', planFile]);
  const check = async (id = 'integration') => (await execute(['check', '--run', run, '--id', id, '--argv-file', commandFile])).evidence;
  const finish = async ids => { await json(draftFile, { summary: 'Fixture observations recorded truthfully.', changedFiles: [], acceptance: [{ id: 'runtime', evidenceIds: ids }], context: { integrationVerification: 'forged-draft-value' } }); return execute(['finish', '--run', run, '--file', draftFile]); };
  return { project, run, task, plan, command, taskFile, planFile, commandFile, draftFile, check, finish };
}

test('all supported claims have actual ordered fixtures with five mandatory scenarios', () => {
  for (const claim of CLAIMS) { const checked = validateTrace(integrationTrace('simulated', [claim])); assert.equal(checked.valid, true, checked.errors.join(';')); assert.deepEqual(checked.cases.map(item => item.id), REQUIRED_CASES); }
});
test('accepted and service-completed traces cannot stand in for local playback ended', async t => {
  const f = await fixture(t, { claims: ['audio.playback.ended'] });
  await json(join(f.project, 'trace-input.json'), integrationTrace('simulated', ['audio.playback.service-completed']));
  const evidence = await f.check(); assert.equal(evidence.status, 'passed'); const result = await f.finish([evidence.id]); assert.equal(result.status, 'blocked');
  assert.match(result.integrationVerification[0].gaps.join(' '), /required claims/);
});
test('valid integration evidence completes finish and remains fresh under status/resume', async t => {
  const f = await fixture(t); const evidence = await f.check(); assert.equal(evidence.executionStarted, true); assert.equal(evidence.status, 'passed');
  const result = await f.finish([evidence.id]); assert.equal(result.status, 'completed');
  for (const command of ['status', 'resume']) { const audit = await execute([command, '--run', f.run]); assert.equal(audit.resultFresh, true); assert.equal(audit.integrationVerification[0].status, 'passed'); }
  const saved = await read(join(f.run, 'result.json')); assert.equal(saved.context.integrationVerification, undefined); assert.equal(saved.integrationVerification[0].status, 'passed'); assert.match(saved.integrationVerification[0].limitations, /do not independently prove physical/);
});
for (const [required, observed] of [['device', 'simulated'], ['service', 'simulated'], ['device', 'service'], ['service', 'device'], ['simulated', 'service']]) test(`environment ${observed} cannot substitute for ${required}`, async t => {
  const f = await fixture(t, { environment: required, traceEnvironment: observed }); const result = await f.finish([(await f.check()).id]); assert.equal(result.status, 'blocked'); assert.equal(result.integrationVerification[0].status, 'not_run');
});
test('missing/unknown SDK and unsupported capabilities remain real blocked gaps', async t => {
  for (const change of ['missing-contract', 'version', 'unobserved', 'missing-artifact', 'unknown', 'unsupported']) {
    const contract = integrationContract();
    if (change === 'version') contract.sdk.observedVersion = '0.9.0';
    if (change === 'unobserved') { delete contract.sdk.observedVersion; delete contract.sdk.artifactFile; }
    if (change === 'missing-artifact') contract.sdk.artifactFile = 'not-delivered.mjs';
    if (['unknown', 'unsupported'].includes(change)) contract.capabilities[0].status = change;
    const f = await fixture(t, { contract: change === 'missing-contract' ? null : contract }); const result = await f.finish([(await f.check()).id]); assert.equal(result.status, 'blocked', change);
  }
});
test('SDK/contract source changes invalidate old evidence and final status', async t => {
  const f = await fixture(t); const plan = await read(join(f.run, 'plan.json')); assert.ok(plan.baselineFiles.includes('sdk.mjs')); assert.ok(plan.baselineFiles.includes('contract.mjs'));
  const evidence = await f.check(); await f.finish([evidence.id]); await writeFile(join(f.project, 'sdk.mjs'), 'export const version = "changed";');
  assert.equal((await execute(['status', '--run', f.run])).resultFresh, false); assert.equal((await f.finish([evidence.id])).status, 'blocked');
});
test('trace tampering cannot remain fresh or pass finish even when metadata is unchanged', async t => {
  const f = await fixture(t); const evidence = await f.check(); await f.finish([evidence.id]); await json(join(f.run, evidence.integrationEvidence.trace.path), integrationTrace('device'));
  const audit = await execute(['resume', '--run', f.run]); assert.equal(audit.resultFresh, false); assert.equal(audit.integrationVerification[0].status, 'not_run'); assert.equal((await f.finish([evidence.id])).status, 'blocked');
});
test('invalid automatic trace is retained as failed evidence; a repaired attempt uses a new record', async t => {
  const f = await fixture(t); const trace = integrationTrace(); trace.cases = trace.cases.slice(0, 1); await json(join(f.project, 'trace-input.json'), trace);
  const failed = await f.check(); assert.equal(failed.exitCode, 0); assert.equal(failed.status, 'failed'); assert.equal(failed.integrationEvidence.validation.valid, false); assert.equal((await f.finish([failed.id])).status, 'failed');
  await json(join(f.project, 'trace-input.json'), integrationTrace()); const passed = await f.check(); assert.notEqual(passed.id, failed.id); assert.equal((await f.finish([passed.id])).status, 'completed');
  assert.equal((await read(join(f.run, 'state.json'))).checks[0].status, 'failed');
});
test('manual evidence stays a declaration and cannot satisfy automatic execution requirements', async t => {
  const f = await fixture(t); const file = join(f.project, 'external.json'); await json(join(f.project, 'trace-output.json'), integrationTrace());
  await json(file, { id: 'external', type: 'external_validation', status: 'passed', summary: 'Executor-reported observations; no physical audibility attestation.', integrationEvidence: f.command.integrationEvidence });
  const recorded = (await execute(['evidence', '--run', f.run, '--file', file])).evidence; assert.equal(recorded.automaticExecution, false); assert.equal((await f.finish([recorded.id])).status, 'blocked');
});
test('weaker integration environment/claims or removing requirements needs explicit amend declaration', async t => {
  const f = await fixture(t, { environment: 'device', claims: ['ui.rendered', 'control.executed'] });
  for (const change of ['environment', 'claims', 'remove']) {
    const next = structuredClone(f.task); if (change === 'remove') delete next.acceptanceCriteria[0].integrationRequirement;
    else if (change === 'environment') next.acceptanceCriteria[0].integrationRequirement.environment = 'simulated'; else next.acceptanceCriteria[0].integrationRequirement.claims = ['request.accepted'];
    await json(f.taskFile, next); await assert.rejects(execute(['amend', '--run', f.run, '--file', f.taskFile]), error => error.code === 'SCOPE_CHANGE_DECLARATION_REQUIRED');
  }
  const declared = await execute(['amend', '--run', f.run, '--file', f.taskFile, '--allow-scope-change', '--reason', 'Explicit scope amendment audit statement.']); assert.equal(declared.oldEvidenceInvalidated, true);
});
for (const scenario of ['missing-case', 'completion-first', 'cross-session', 'duplicate-result', 'late-applied', 'replay-on-reconnect', 'wrong-playback']) test(`structured trace rejects ${scenario}`, () => {
  const trace = integrationTrace('simulated', ['audio.playback.ended']); const happy = trace.cases[0].events;
  if (scenario === 'missing-case') trace.cases.pop();
  if (scenario === 'completion-first') [happy[2], happy[3]] = [happy[3], happy[2]];
  if (scenario === 'cross-session') happy.at(-1).sessionId = 'foreign';
  if (scenario === 'wrong-playback') happy.at(-1).playbackId = 'foreign';
  if (scenario === 'duplicate-result') happy.push({ ...happy.at(-1) });
  if (scenario === 'late-applied') trace.cases[1].events.push({ ...happy.at(-1), requestId: 'request-1', sessionId: 'session-1', playbackId: 'playback-1' });
  if (scenario === 'replay-on-reconnect') trace.cases[4].events.splice(3, 0, { ...trace.cases[4].events[0] });
  assert.equal(validateTrace(trace).valid, false);
});
test('CLI end-to-end preserves failed attempt and permits only a new valid trace to complete', async t => {
  const f = await fixture(t); const invalid = integrationTrace(); invalid.cases.pop(); await json(join(f.project, 'trace-input.json'), invalid);
  const failed = await invoke(['check', '--run', f.run, '--id', 'cli', '--argv-file', f.commandFile]); assert.notEqual(failed.code, 0); assert.equal(failed.body.evidence.status, 'failed');
  await json(f.draftFile, { summary: 'Failed attempt retained.', changedFiles: [], acceptance: [{ id: 'runtime', evidenceIds: [failed.body.evidence.id] }] }); const blocked = await invoke(['finish', '--run', f.run, '--file', f.draftFile]); assert.notEqual(blocked.code, 0);
  await json(join(f.project, 'trace-input.json'), integrationTrace()); const passed = await invoke(['check', '--run', f.run, '--id', 'cli', '--argv-file', f.commandFile]); assert.equal(passed.code, 0);
  await json(f.draftFile, { summary: 'Repaired fixture passes.', changedFiles: [], acceptance: [{ id: 'runtime', evidenceIds: [passed.body.evidence.id] }] }); assert.equal((await invoke(['finish', '--run', f.run, '--file', f.draftFile])).body.status, 'completed');
  assert.equal((await invoke(['resume', '--run', f.run])).body.resultFresh, true);
});

test('trace references require explicit bounded local paths and do not read secrets or traverse', async t => {
  const f = await fixture(t);
  for (const traceFile of ['trace-output.json', 'https://example.invalid/trace', 'project:../outside.json', 'run:../outside.json', 'project:.env', 'project:node_modules/sdk.json']) {
    await json(f.commandFile, { ...f.command, integrationEvidence: { ...f.command.integrationEvidence, traceFile } });
    await assert.rejects(execute(['check', '--run', f.run, '--id', 'invalid-path', '--argv-file', f.commandFile]));
  }
  const state = await read(join(f.run, 'state.json')); assert.equal(state.checks.length, 0); assert.equal(state.activeCheck, undefined);
});
test('missing trace records a failed real process attempt and clears activeCheck', async t => {
  const f = await fixture(t); await json(f.commandFile, { ...f.command, integrationEvidence: { ...f.command.integrationEvidence, traceFile: 'project:missing.json' } });
  const evidence = await f.check(); assert.equal(evidence.exitCode, 0); assert.equal(evidence.status, 'failed'); assert.equal(evidence.integrationEvidence.trace, null);
  assert.equal((await read(join(f.run, 'state.json'))).activeCheck, undefined); assert.equal((await f.finish([evidence.id])).status, 'failed');
});
test('manual device observations remain explicitly attested and can satisfy only matching typed acceptance', async t => {
  const f = await fixture(t, { environment: 'device', evidenceType: 'external_validation' });
  await json(join(f.run, 'observations.json'), integrationTrace('device'));
  const declaration = join(f.project, 'device-evidence.json'); await json(declaration, { id: 'device-observed', type: 'external_validation', status: 'passed', summary: 'Executor declaration of a fixture, not independent proof of physical output.', integrationEvidence: { contractId: 'sample-flow', environment: 'device', traceFile: 'run:observations.json' } });
  const evidence = (await execute(['evidence', '--run', f.run, '--file', declaration])).evidence; assert.equal(evidence.attested, true); assert.equal(evidence.automaticExecution, false);
  assert.equal((await f.finish([evidence.id])).status, 'completed');
});
test('request acceptance alone cannot prove UI rendering, control execution or playback', async t => {
  for (const claim of ['ui.rendered', 'control.executed', 'audio.playback.ended']) {
    const f = await fixture(t, { claims: [claim] }); await json(join(f.project, 'trace-input.json'), integrationTrace('simulated', ['request.accepted']));
    const result = await f.finish([(await f.check()).id]); assert.equal(result.status, 'blocked', claim);
  }
});
test('claimed local playback end cannot pass a service-only completion contract', async t => {
  const contract = integrationContract(['audio.playback.ended']); contract.completion.playback = 'service';
  const f = await fixture(t, { claims: ['audio.playback.ended'], contract }); const result = await f.finish([(await f.check()).id]); assert.equal(result.status, 'blocked'); assert.match(result.integrationVerification[0].gaps.join(' '), /Service completion/);
});
test('unknown ownership and ACK semantics do not masquerade as supported execution', async t => {
  for (const missing of ['owner', 'ack']) {
    const contract = integrationContract(); if (missing === 'owner') contract.owners.auth = 'unknown'; else contract.completion.ack = 'unknown';
    const f = await fixture(t, { contract }); assert.equal((await f.finish([(await f.check()).id])).status, 'blocked');
  }
});
test('computed gate reports cannot be supplied through a result draft', async t => {
  const f = await fixture(t); await json(f.draftFile, { summary: 'Forged', changedFiles: [], acceptance: [], integrationVerification: [{ status: 'passed' }] });
  await assert.rejects(execute(['finish', '--run', f.run, '--file', f.draftFile]), error => error.code === 'UNKNOWN_FIELD');
});
test('each non-cancel safety scenario must still observe every required successful claim', async t => {
  for (const id of ['duplicate', 'session_isolation', 'reconnect']) {
    const f = await fixture(t); const trace = integrationTrace(); const scenario = trace.cases.find(item => item.id === id);
    scenario.events = scenario.events.filter(event => event.type !== 'rendered');
    if (id === 'duplicate') scenario.events.find(event => event.type === 'rejected').attemptedType = 'accepted';
    await json(join(f.project, 'trace-input.json'), trace); const evidence = await f.check(); const result = await f.finish([evidence.id]); assert.notEqual(result.status, 'completed', id);
  }
});
test('reject records are positive safety evidence but post-completion cancellation is not a pending-work cancellation test', () => {
  const valid = integrationTrace(); assert.equal(validateTrace(valid).valid, true);
  const late = structuredClone(valid); late.cases[1].events.splice(2, 0, { ...late.cases[1].events[0], type: 'rendered' }); assert.equal(validateTrace(late).valid, false);
  const extra = structuredClone(valid); extra.cases[0].events[0].reason = 'cancelled'; assert.equal(validateTrace(extra).valid, false);
});
for (const variant of ['rendered-received', 'rendered-none', 'executed-rendered', 'accepted-no-owner', 'service-completed-none']) test(`contract semantics reject ${variant} despite a claimed successful trace`, async t => {
  const claim = variant.startsWith('rendered') ? 'ui.rendered' : variant.startsWith('executed') ? 'control.executed' : variant.startsWith('accepted') ? 'request.accepted' : 'audio.playback.service-completed';
  const contract = integrationContract([claim]);
  if (variant === 'rendered-received') contract.completion.ack = 'received';
  if (variant === 'rendered-none') contract.completion.ack = 'none';
  if (variant === 'executed-rendered') contract.completion.ack = 'rendered';
  if (variant === 'accepted-no-owner') contract.owners.request = 'none';
  if (variant === 'service-completed-none') contract.completion.playback = 'none';
  const f = await fixture(t, { claims: [claim], contract }); assert.equal((await f.finish([(await f.check()).id])).status, 'blocked');
});
test('executed ACK can support both executed and rendered claims only with independent corresponding events', async t => {
  const claims = ['control.executed', 'ui.rendered']; const contract = integrationContract(claims); contract.completion.ack = 'executed';
  const f = await fixture(t, { claims, contract }); assert.equal((await f.finish([(await f.check()).id])).status, 'completed');
});
test('tampered process output invalidates the integration report as well as ordinary acceptance', async t => {
  const f = await fixture(t); const evidence = await f.check(); await f.finish([evidence.id]); await writeFile(join(f.run, evidence.outputs.stdout.path), 'Changed output');
  const audit = await execute(['status', '--run', f.run]); assert.equal(audit.resultFresh, false); assert.equal(audit.integrationVerification[0].status, 'not_run');
});
test('adding runtime requirements or strengthening claims may amend without weakening declaration', async t => {
  const f = await fixture(t); const next = structuredClone(f.task); next.acceptanceCriteria[0].integrationRequirement.claims.push('control.executed'); await json(f.taskFile, next);
  assert.equal((await execute(['amend', '--run', f.run, '--file', f.taskFile])).oldEvidenceInvalidated, true);
});
test('literal unknown SDK version cannot be treated as observed delivery', async t => {
  const contract = integrationContract(); contract.sdk.version = 'unknown'; contract.sdk.observedVersion = 'unknown';
  const f = await fixture(t, { contract }); assert.equal((await f.finish([(await f.check()).id])).status, 'blocked');
});
test('ordinary 0.3 finish output retains the complete 0.2.1 result top-level field whitelist', async t => {
  const f = await fixture(t);
  delete f.task.acceptanceCriteria[0].integrationRequirement;
  delete f.plan.integrationContracts;
  delete f.command.integrationEvidence;
  await json(f.taskFile, f.task); await execute(['amend', '--run', f.run, '--file', f.taskFile, '--allow-scope-change', '--reason', 'Compatibility fixture explicitly becomes a legacy non-integration task.']);
  await json(f.planFile, f.plan); await execute(['plan', '--run', f.run, '--file', f.planFile]); await json(f.commandFile, f.command);
  const result = await f.finish([(await f.check()).id]); assert.equal(result.status, 'completed');
  const saved = await read(join(f.run, 'result.json'));
  const oldFields = ['schemaVersion', 'workflowVersion', 'taskId', 'status', 'deployment', 'summary', 'changedFiles', 'acceptance', 'checks', 'remaining', 'context', 'sourceRouting', 'baseline', 'completedAt'];
  assert.deepEqual(Object.keys(saved).sort(), oldFields.sort());
  assert.equal(Object.hasOwn(saved, 'integrationVerification'), false); assert.equal(Object.hasOwn(saved.context, 'integrationVerification'), false);
  assert.equal((await execute(['status', '--run', f.run])).resultFresh, true);
});
