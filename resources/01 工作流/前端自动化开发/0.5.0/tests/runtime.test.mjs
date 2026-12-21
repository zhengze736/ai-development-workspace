import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname, delimiter } from 'node:path';
import childProcess, { spawn } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { execute } from '../scripts/runtime.mjs';
import { workflowVersion } from '../scripts/lib/project.mjs';
import { resolveCommand } from '../scripts/lib/checks.mjs';

const cli = fileURLToPath(new URL('../scripts/runtime.mjs', import.meta.url));
const json = (path, value) => writeFile(path, `${JSON.stringify(value, null, 2)}\n`);
const read = async path => JSON.parse(await readFile(path, 'utf8'));

test('skill use stays an explicit plan attestation and is retained in the final result',async t=>{
  const f=await fixture(t);const usage=[{name:'frontend-evolution-delivery',path:'C:/fixture/SKILL.md',sha256:'a'.repeat(64),status:'applied',reason:'Applied framework and browser verification steps.'},{name:'optional-visual-tool',status:'unavailable',reason:'No visual tool is installed; not required by this model-only fixture.'}];
  await json(f.planFile,{...f.plan,skillUsage:usage});await prepare(f);await writeFile(join(f.project,'model.mjs'),'export const answer=42;');const checked=await execute(['check','--run',f.run,'--id','skill-check','--argv-file',f.argvFile]);await draft(f,[checked.evidence.id],{context:{skillUsage:['forged replacement']}});
  const result=await read(join(f.run,'result.json'));assert.deepEqual(result.context.skillUsage,usage);assert.match(result.context.skillUsageBasis,/attested/);assert.equal(result.status,'completed');
});
test('mere discovery cannot be recorded as applied and skill entries stay bounded and unique',async t=>{
  const f=await fixture(t);await execute(['intake','--task',f.taskFile,'--run',f.run]);
  for(const skillUsage of [[{name:'feds',status:'selected',reason:'present'}],[{name:'feds',status:'applied',reason:'present'}],[{name:'feds',status:'unavailable',reason:'missing'},{name:'feds',status:'unavailable',reason:'missing'}]]){await json(f.planFile,{...f.plan,skillUsage});await assert.rejects(execute(['plan','--run',f.run,'--file',f.planFile]),e=>e.code==='INVALID_PLAN');}
});
test('legacy plans cannot receive unvalidated skill claims from task or result context',async t=>{
  const f=await fixture(t,{context:{skillUsage:[{name:'task-forged',status:'applied'}],skillUsageBasis:'automatic proof'}});await prepare(f);await writeFile(join(f.project,'model.mjs'),'export const answer=42;');const checked=await execute(['check','--run',f.run,'--id','legacy-check','--argv-file',f.argvFile]);await draft(f,[checked.evidence.id],{context:{skillUsage:[{name:'draft-forged',status:'applied'}],skillUsageBasis:'automatic proof'}});
  const result=await read(join(f.run,'result.json'));assert.deepEqual(result.context.skillUsage,[]);assert.match(result.context.skillUsageBasis,/attested/);assert.equal(result.status,'completed');
});

async function fixture(t, changes = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'frontend-workflow-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const project = join(directory, 'project'); const run = join(directory, 'run'); await mkdir(project);
  await writeFile(join(project, 'model.mjs'), 'export const answer = 41;\n');
  await writeFile(join(project, 'check.mjs'), "import {answer} from './model.mjs'; if(answer !== 42) { console.error('actual fixture assertion failed'); process.exit(7); } console.log('actual answer 42 verified');\n");
  const taskFile = join(directory, 'task.json');
  const task = { schemaVersion: 1, id: 'fixture-task', projectRoot: project, request: 'Change the fixture answer to 42.', deployment: false, acceptanceCriteria: [{ id: 'correct-answer', text: 'Actual fixture assertion returns success.', evidenceType: 'automatic_check' }], scope: { include: ['model.mjs'], exclude: [] }, ...changes };
  await json(taskFile, task);
  const planFile = join(directory, 'plan.json'); const plan = { schemaVersion: 1, summary: 'Modify the explicit fixture and run its real assertion.', steps: ['Read the fixture', 'Modify answer', 'Run the reviewed assertion'], changedFiles: ['model.mjs'], baselineFiles: ['check.mjs'] }; await json(planFile, plan);
  const argvFile = join(directory, 'argv.json'); await json(argvFile, { argv: [process.execPath, 'check.mjs'], cwd: project, reviewed: true, reviewNote: 'The test fixture source is written and inspected by this test.', timeoutMs: 5000 });
  const resultFile = join(directory, 'result-draft.json');
  return { directory, project, run, taskFile, task, planFile, plan, argvFile, resultFile };
}
async function prepare(f) { await execute(['intake', '--task', f.taskFile, '--run', f.run]); await execute(['plan', '--run', f.run, '--file', f.planFile]); }
async function draft(f, evidenceIds = [], extra = {}) { await json(f.resultFile, { summary: 'Actual fixture work and evidence result.', changedFiles: ['model.mjs'], acceptance: [{ id: 'correct-answer', evidenceIds }], ...extra }); return execute(['finish', '--run', f.run, '--file', f.resultFile]); }
async function invoke(args) {
  const child = spawn(process.execPath, [cli, ...args], { shell: false, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = ''; let stderr = ''; child.stdout.on('data', chunk => { stdout += chunk; }); child.stderr.on('data', chunk => { stderr += chunk; });
  const code = await new Promise(resolve => child.once('close', resolve));
  return { code, body: JSON.parse(stdout.trim()), stderr };
}

test('standalone CLI help succeeds and invalid commands produce error JSON/nonzero exit', async () => {
  const help = await invoke(['--help']); assert.equal(help.code, 0); assert.equal(help.body.ok, true); assert.equal(help.body.deployment, false);
  const bad = await invoke(['nonexistent-command']); assert.notEqual(bad.code, 0); assert.equal(bad.body.ok, false); assert.equal(bad.body.error.code, 'INVALID_ARGUMENT');
});

test('intake is idempotent, rejects changed input, and records actual workflow version', async t => {
  const f = await fixture(t);
  const first = await invoke(['intake', '--task', f.taskFile, '--run', f.run]); assert.equal(first.code, 0); assert.equal(first.body.reused, false); assert.equal(first.body.status, 'read');
  const second = await execute(['intake', '--task', f.taskFile, '--run', f.run]); assert.equal(second.reused, true);
  const state = await read(join(f.run, 'state.json')); assert.equal(state.workflowVersion, await workflowVersion());
  await json(f.taskFile, { ...f.task, request: 'A different request.' });
  await assert.rejects(execute(['intake', '--task', f.taskFile, '--run', f.run]), error => error.code === 'TASK_INPUT_CONFLICT');
});

test('missing acceptance produces needs_input and completed cannot be manually staged', async t => {
  const f = await fixture(t, { acceptanceCriteria: [] });
  const result = await execute(['intake', '--task', f.taskFile, '--run', f.run]); assert.equal(result.status, 'needs_input');
  await assert.rejects(execute(['stage', '--run', f.run, '--to', 'completed']), error => error.code === 'INVALID_STAGE');
  await execute(['plan', '--run', f.run, '--file', f.planFile]);
  await json(f.resultFile, { summary: 'No acceptance was supplied.', changedFiles: [], acceptance: [] });
  assert.equal((await execute(['finish', '--run', f.run, '--file', f.resultFile])).status, 'needs_input');
});

test('bounded probe detects declared React/Vue/vanilla/unknown and conflicting locks without executing scripts', async t => {
  const f = await fixture(t);
  await writeFile(join(f.project, 'should-not-run.mjs'), "import {writeFileSync} from 'node:fs'; writeFileSync('executed.marker','bad');\n");
  await json(join(f.project, 'package.json'), { dependencies: { react: '18.2.0' }, scripts: { test: 'node should-not-run.mjs' } });
  let probe = await execute(['probe', '--project', f.project]); assert.equal(probe.framework, 'react'); assert.equal(probe.runtimeVerified, false); assert.equal(probe.scriptCandidates[0].requiresReview, true);
  await assert.rejects(readFile(join(f.project, 'executed.marker')));
  await json(join(f.project, 'package.json'), { dependencies: { vue: '3.5.0' } }); assert.equal((await execute(['probe', '--project', f.project])).framework, 'vue');
  await json(join(f.project, 'package.json'), {}); await writeFile(join(f.project, 'index.html'), '<!doctype html><main>Fixture</main>'); assert.equal((await execute(['probe', '--project', f.project])).framework, 'vanilla');
  await rm(join(f.project, 'index.html')); assert.equal((await execute(['probe', '--project', f.project])).framework, 'unknown');
  await writeFile(join(f.project, 'yarn.lock'), '# fixture lock'); await writeFile(join(f.project, 'package-lock.json'), '{}');
  probe = await execute(['probe', '--project', f.project]); assert.equal(probe.packageManager, null); assert(probe.conflicts.some(item => item.code === 'PACKAGE_MANAGER_CONFLICT'));
});

test('scope restricts changed files but permits declared read-only test baseline; traversal/secrets/junction escape reject', async t => {
  const f = await fixture(t, { scope: { include: ['model.mjs'], exclude: ['check.mjs'] } });
  await prepare(f); // check.mjs is read-only baseline despite the modification exclusion.
  const unsafe = ['../outside.mjs', '.env', 'node_modules/anything.mjs', 'check.mjs'];
  for (const path of unsafe) { await json(f.planFile, { ...f.plan, changedFiles: [path] }); await assert.rejects(execute(['plan', '--run', f.run, '--file', f.planFile])); }
  const outside = join(f.directory, 'outside'); await mkdir(outside); await writeFile(join(outside, 'value.mjs'), 'export const x=1;');
  await symlink(outside, join(f.project, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  await json(f.planFile, { ...f.plan, changedFiles: ['link/value.mjs'] });
  await assert.rejects(execute(['plan', '--run', f.run, '--file', f.planFile]), error => ['PATH_OUTSIDE_SCOPE', 'PATH_TRAVERSAL'].includes(error.code));
  await json(f.planFile, { ...f.plan, baselineFiles: ['link/value.mjs'] });
  await assert.rejects(execute(['plan', '--run', f.run, '--file', f.planFile]), error => error.code === 'PATH_TRAVERSAL');
});

test('actual failing and successful Node scripts record exit codes, output hashes and final acceptance', async t => {
  const f = await fixture(t, { sourceRouting: { sourceTaskId: 'company-42' }, context: { workflowVersion: 'forged-context-version' } }); await prepare(f);
  const failed = (await execute(['check', '--run', f.run, '--id', 'fixture', '--argv-file', f.argvFile])).evidence;
  assert.equal(failed.status, 'failed'); assert.equal(failed.exitCode, 7); assert.equal(failed.type, 'automatic_check'); assert.equal(failed.timedOut, false);
  const stderr = await readFile(join(f.run, failed.outputs.stderr.path)); assert.match(stderr.toString(), /actual fixture assertion failed/); assert.equal(failed.outputs.stderr.sha256, createHash('sha256').update(stderr).digest('hex'));
  assert.equal((await draft(f, [failed.id])).status, 'failed');
  await writeFile(join(f.project, 'model.mjs'), 'export const answer = 42;\n');
  const passed = (await execute(['check', '--run', f.run, '--id', 'fixture', '--argv-file', f.argvFile])).evidence;
  assert.equal(passed.status, 'passed'); assert.equal(passed.exitCode, 0); assert.equal(passed.attempt, 2);
  const finished = await draft(f, [passed.id]); assert.equal(finished.status, 'completed');
  const result = await read(join(f.run, 'result.json')); assert.equal(result.acceptance[0].status, 'passed'); assert.equal(result.sourceRouting.sourceTaskId, 'company-42'); assert.equal(result.context.workflowVersion, await workflowVersion()); assert.equal(result.deployment, false);
  assert.equal((await execute(['resume', '--run', f.run])).resultFresh, true);
});

test('failure CLI exit is nonzero and never transformed into completion', async t => {
  const f = await fixture(t); await prepare(f);
  const output = await invoke(['check', '--run', f.run, '--id', 'failure', '--argv-file', f.argvFile]); assert.equal(output.code, 1); assert.equal(output.body.ok, true); assert.equal(output.body.evidence.exitCode, 7);
});

test('latest verification controls acceptance after the same check fails on unchanged files', async t => {
  const f = await fixture(t);
  await writeFile(join(f.project, 'check.mjs'), "import {existsSync} from 'node:fs'; process.exitCode = existsSync('../offline') ? 7 : 0;");
  await prepare(f);
  const check = async () => (await execute(['check', '--run', f.run, '--id', 'service', '--argv-file', f.argvFile])).evidence;
  const first = await check();
  assert.equal((await draft(f, [first.id])).status, 'completed');
  await writeFile(join(f.directory, 'offline'), 'Simulated service unavailable.');
  const second = await check();
  assert.equal(second.status, 'failed');
  assert.equal(first.baselineHash, second.baselineHash);
  const rejected = await draft(f, [first.id]);
  assert.equal(rejected.status, 'failed');
  assert.match(rejected.acceptance[0].reason, /check-service-2/);
  const stale = await execute(['resume', '--run', f.run]);
  assert.equal(stale.resultFresh, false);
  assert.deepEqual(stale.staleEvidence, [first.id]);
  await rm(join(f.directory, 'offline'));
  const third = await check();
  assert.equal((await draft(f, [third.id])).status, 'completed');
  const resumed = await execute(['status', '--run', f.run]);
  assert.equal(resumed.resultFresh, true);
  assert.deepEqual(resumed.checks.map(item => item.status), ['passed', 'failed', 'passed']);
});

test('optional criteria alone cannot complete a task without verification', async t => {
  const f = await fixture(t, { acceptanceCriteria: [{ id: 'correct-answer', text: 'Extra check', required: false }] });
  const intake = await execute(['intake', '--run', f.run, '--task', f.taskFile]);
  assert.equal(intake.status, 'needs_input');
  const plan = await execute(['plan', '--run', f.run, '--file', f.planFile]);
  assert.equal(plan.status, 'needs_input');
  assert.equal((await draft(f, [])).status, 'needs_input');
  assert.equal((await execute(['resume', '--run', f.run])).checks.length, 0);
});

test('an interrupted retry cannot reuse a prior pass or start a second check beside a live child', async t => {
  const f = await fixture(t);
  await prepare(f);
  await writeFile(join(f.project, 'model.mjs'), 'export const answer = 42;\n');
  const check = async () => (await execute(['check', '--run', f.run, '--id', 'repeat', '--argv-file', f.argvFile])).evidence;
  const first = await check();
  assert.equal((await draft(f, [first.id])).status, 'completed');
  const statePath = join(f.run, 'state.json');
  const state = await read(statePath);
  const closed = childProcess.spawnSync(process.execPath, ['--version'], { windowsHide: true });
  assert.equal(closed.status, 0);
  // Simulate the durable state just after the original worker was terminated.
  state.activeCheck = { id: 'check-repeat-2', ownerPid: closed.pid, childPid: process.pid,
    startedAt: new Date().toISOString(), baselineHash: first.baselineHash };
  state.status = 'verifying';
  await json(statePath, state);
  assert.equal((await execute(['status', '--run', f.run])).activeCheck.status, 'child_active');
  await assert.rejects(check(), { code: 'CHECK_PROCESS_ACTIVE' });
  state.activeCheck.childPid = closed.pid;
  await json(statePath, state);
  await writeFile(join(f.run, '.runtime.lock'), String(closed.pid));
  assert.equal((await execute(['resume', '--run', f.run])).activeCheck.status, 'interrupted');
  const blocked = await draft(f, [first.id]);
  assert.equal(blocked.status, 'blocked');
  assert.equal(blocked.resultFresh, false);
  const retry = await check();
  assert.equal(retry.attempt, 3);
  assert.equal((await draft(f, [retry.id])).status, 'completed');
  assert.equal((await read(statePath)).checks[1].interrupted, true);
});

test('two amendments preserve the original change report and retire verification from earlier requirements', async t => {
  const f = await fixture(t);
  await prepare(f);
  await writeFile(join(f.project, 'model.mjs'), 'export const answer = 42;\n');
  const check = async () => (await execute(['check', '--run', f.run, '--id', 'fixture', '--argv-file', f.argvFile])).evidence;
  const old = await check();
  for (const request of ['Keep the existing API.', 'Keep the API and include the changed file.']) {
    await json(f.taskFile, { ...f.task, request: f.task.request + request });
    await execute(['amend', '--run', f.run, '--file', f.taskFile]);
  }
  await json(f.planFile, { ...f.plan, changedFiles: [] });
  await assert.rejects(execute(['plan', '--run', f.run, '--file', f.planFile]), { code: 'UNREPORTED_CHANGE' });
  await json(f.planFile, f.plan);
  await execute(['plan', '--run', f.run, '--file', f.planFile]);
  assert.equal((await draft(f, [old.id])).status, 'blocked');
  const current = await check();
  await assert.rejects(draft(f, [current.id], { changedFiles: [] }), { code: 'UNREPORTED_CHANGE' });
  assert.equal((await draft(f, [current.id])).status, 'completed');
  assert.deepEqual((await read(join(f.run, 'result.json'))).changedFiles, ['model.mjs']);
  await execute(['probe', '--run', f.run, '--project', f.project]);
  assert.equal((await execute(['resume', '--run', f.run])).resultFresh, true);
});

test('literal framework parameter files can be reported with Windows separators while unsafe paths stay rejected', async t => {
  const f = await fixture(t, { scope: { include: ['app'] } });
  const routes = ['app/devices/[id]/page.tsx', 'app/[...slug]/page.tsx', 'app/blog/[[...path]]/page.tsx', 'app/item/[id].vue'];
  for (const route of routes) await mkdir(dirname(join(f.project, route)), { recursive: true });
  await writeFile(join(f.project, 'check.mjs'), `import {existsSync} from 'node:fs'; process.exitCode = ${JSON.stringify(routes)}.every(existsSync) ? 0 : 1;`);
  await json(f.planFile, { ...f.plan, changedFiles: routes });
  await prepare(f);
  for (const route of routes) await writeFile(join(f.project, route), 'Fixture route');
  const checked = await execute(['check', '--run', f.run, '--id', 'fixture', '--argv-file', f.argvFile]);
  assert.equal((await draft(f, [checked.evidence.id], { changedFiles: routes.map(route => route.replaceAll('/', '\\')) })).status, 'completed');
  for (const route of ['app/**/page.tsx', 'app/?.tsx', 'app/[id]/../../outside', 'app/[]/page.tsx', 'app/[id]/.env.local']) {
    await json(f.planFile, { ...f.plan, changedFiles: [route] });
    await assert.rejects(execute(['plan', '--run', f.run, '--file', f.planFile]), error => ['PATH_OUTSIDE_SCOPE', 'PROTECTED_PATH'].includes(error.code));
  }
});

test('probe recognizes declared platform hosts without suppressing independent UI candidates', async t => {
  const f = await fixture(t);
  const probe = async dependencies => {
    await json(join(f.project, 'package.json'), { dependencies });
    return execute(['probe', '--project', f.project]);
  };
  for (const [framework, key, base] of [
    ['next', 'next', 'react'], ['remix', '@remix-run/react', 'react'],
    ['nuxt', 'nuxt', 'vue'], ['sveltekit', '@sveltejs/kit', 'svelte'],
    ['uniapp', '@dcloudio/uni-app', 'vue'], ['taro', '@tarojs/taro', 'react'],
    ['react-native', 'react-native', 'react'], ['expo', 'expo', 'react-native'],
    ['solid', 'solid-js'], ['preact', 'preact'], ['qwik', '@builder.io/qwik'],
    ['lit', 'lit'], ['angular', '@angular/core'], ['astro', 'astro'],
  ]) {
    const dependencies = { [key]: 'fixture-version' };
    if (base) dependencies[base] = 'fixture-base';
    if (framework === 'expo') dependencies.react = 'fixture-base';
    const result = await probe(dependencies);
    assert.equal(result.framework, framework);
    assert.equal(result.frameworkCandidates[0].declaredVersion, 'fixture-version');
    assert.equal(result.runtimeVerified, false);
  }
  const mixed = await probe({ react: '18', vue: '3', lit: '2' });
  assert.equal(mixed.framework, 'mixed');
  assert.deepEqual(mixed.frameworkCandidates.map(item => item.name).sort(), ['lit', 'react', 'vue']);
  assert.ok(mixed.conflicts.some(item => item.code === 'MULTIPLE_FRAMEWORKS'));
});

test('timeout kills an actual long-running Node fixture and captures a truthful failed record', async t => {
  const f = await fixture(t); await prepare(f);
  await writeFile(join(f.project, 'hold.mjs'), "console.log('actual long-running fixture started'); setInterval(()=>{},1000);\n");
  await json(f.argvFile, { argv: [process.execPath, 'hold.mjs'], reviewed: true, timeoutMs: 1200 });
  const record = (await execute(['check', '--run', f.run, '--id', 'timeout', '--argv-file', f.argvFile])).evidence;
  assert.equal(record.status, 'failed'); assert.equal(record.timedOut, true); assert.match(await readFile(join(f.run, record.outputs.stdout.path), 'utf8'), /actual long-running fixture started/);
});

test('direct deploy/publish/push/upload and a package lifecycle publish hook reject before execution', async t => {
  const f = await fixture(t); await prepare(f);
  for (const argv of [['npm', 'publish'], ['git', 'push'], ['npx', 'vercel', '--prod'], ['scp', 'file', 'host:path'], ['cmd.exe', '/c', 'echo', 'x']]) {
    await json(f.argvFile, { argv, reviewed: true }); await assert.rejects(execute(['check', '--run', f.run, '--id', 'forbidden', '--argv-file', f.argvFile]), error => error.code === 'DEPLOYMENT_DISABLED');
  }
  await json(join(f.project, 'package.json'), { scripts: { test: 'node check.mjs', posttest: 'npm publish' } });
  await json(f.argvFile, { argv: ['npm', 'test'], reviewed: true }); await assert.rejects(execute(['check', '--run', f.run, '--id', 'lifecycle', '--argv-file', f.argvFile]), error => error.code === 'DEPLOYMENT_DISABLED');
  await json(f.argvFile, { argv: [process.execPath, 'check.mjs'], cwd: f.directory, reviewed: true }); await assert.rejects(execute(['check', '--run', f.run, '--id', 'wrong-cwd', '--argv-file', f.argvFile]), error => error.code === 'CHECK_CWD_OUTSIDE_PROJECT');
  await json(f.argvFile, { argv: [process.execPath, 'check.mjs'] }); await assert.rejects(execute(['check', '--run', f.run, '--id', 'unreviewed', '--argv-file', f.argvFile]), error => error.code === 'COMMAND_NOT_REVIEWED');
});

test('Windows-safe known Yarn mapping runs Node CLI with shell:false and exact project cwd', async t => {
  const f = await fixture(t); await prepare(f);
  const tools = join(f.directory, 'tools'); const fakeCli = join(tools, 'node_modules/yarn/bin/yarn.js'); await mkdir(dirname(fakeCli), { recursive: true });
  await writeFile(fakeCli, "console.log('reviewed local Yarn CLI fixture', process.cwd(), process.argv.slice(2).join(','));\n");
  const old = process.env.PATH; process.env.PATH = `${tools}${delimiter}${old}`;
  try {
    await json(f.argvFile, { argv: ['yarn', '--version'], reviewed: true });
    const record = (await execute(['check', '--run', f.run, '--id', 'manager', '--argv-file', f.argvFile])).evidence;
    assert.equal(record.status, 'passed'); assert.equal(record.resolvedArgv[0], process.execPath); assert.equal(record.resolvedArgv[1], fakeCli); assert.equal(record.cwd, f.project);
    assert.match(await readFile(join(f.run, record.outputs.stdout.path), 'utf8'), /reviewed local Yarn CLI fixture/);
  } finally { process.env.PATH = old; }
});

test('stale declared source or read-only baseline prevents old evidence reuse and marks completed result not fresh', async t => {
  const f = await fixture(t); await prepare(f); await writeFile(join(f.project, 'model.mjs'), 'export const answer = 42;\n');
  const record = (await execute(['check', '--run', f.run, '--id', 'fresh', '--argv-file', f.argvFile])).evidence; assert.equal((await draft(f, [record.id])).status, 'completed');
  await writeFile(join(f.project, 'check.mjs'), "console.log('changed test baseline');\n");
  const status = await execute(['status', '--run', f.run]); assert.equal(status.resultFresh, false); assert(status.staleEvidence.includes(record.id));
  assert.equal((await draft(f, [record.id])).status, 'blocked');
});

test('tampered recorded output fails integrity and cannot support a completed result', async t => {
  const f = await fixture(t); await prepare(f); await writeFile(join(f.project, 'model.mjs'), 'export const answer = 42;\n');
  const record = (await execute(['check', '--run', f.run, '--id', 'integrity', '--argv-file', f.argvFile])).evidence; await draft(f, [record.id]);
  await writeFile(join(f.run, record.outputs.stdout.path), 'edited output');
  assert.equal((await execute(['status', '--run', f.run])).resultFresh, false); assert.equal((await draft(f, [record.id])).status, 'blocked');
});

test('manual browser declarations remain typed and cannot impersonate an automatic required check', async t => {
  const f = await fixture(t); await prepare(f);
  const manual = join(f.directory, 'manual.json'); await json(manual, { id: 'browser-declaration', type: 'manual_browser', status: 'passed', summary: 'Protocol fixture declaration only; no browser automation was performed by this test.' });
  const evidence = (await execute(['evidence', '--run', f.run, '--file', manual])).evidence;
  assert.equal(evidence.automaticExecution, false); assert.equal(evidence.attested, true);
  const finished = await draft(f, [evidence.id]); assert.equal(finished.status, 'blocked'); assert.match(finished.acceptance[0].reason, /not automatic execution proof/);
});

test('finish rejects unplanned changes, omitted actual planned changes, and caller-forged pass/status fields', async t => {
  const f = await fixture(t); await prepare(f); await writeFile(join(f.project, 'model.mjs'), 'export const answer = 42;\n');
  await assert.rejects(draft(f, [], { changedFiles: [] }), error => error.code === 'UNREPORTED_CHANGE');
  await assert.rejects(draft(f, [], { changedFiles: ['unknown.mjs'] }), error => ['PATH_OUTSIDE_SCOPE', 'UNPLANNED_CHANGE'].includes(error.code));
  await assert.rejects(draft(f, [], { status: 'completed' }), error => error.code === 'UNKNOWN_FIELD');
  const unknown = await draft(f, ['invented-evidence']); assert.equal(unknown.status, 'blocked');
});

test('amend fills missing acceptance, requires declared weakening, archives old task and invalidates old evidence', async t => {
  const f = await fixture(t, { acceptanceCriteria: [] }); await prepare(f);
  const filled = { ...f.task, acceptanceCriteria: [{ id: 'correct-answer', text: 'Verified answer', evidenceType: 'automatic_check' }] }; await json(f.taskFile, filled);
  const amended = await execute(['amend', '--run', f.run, '--file', f.taskFile]); assert.equal(amended.oldEvidenceInvalidated, true); assert.equal(amended.status, 'analysis');
  await json(f.taskFile, { ...filled, acceptanceCriteria: [] });
  await assert.rejects(execute(['amend', '--run', f.run, '--file', f.taskFile]), error => error.code === 'SCOPE_CHANGE_DECLARATION_REQUIRED');
  const weakened = await execute(['amend', '--run', f.run, '--file', f.taskFile, '--allow-scope-change', '--reason', 'Test audit declaration, not a human identity claim.']); assert.equal(weakened.status, 'needs_input');
  const state = await read(join(f.run, 'state.json')); assert.equal(state.history.length, 2); assert.equal(state.planHash, null);
});

test('amend protects existing acceptance text and scope expansion, while allowing scope narrowing', async t => {
  const f = await fixture(t); await prepare(f);
  const changedText = { ...f.task, acceptanceCriteria: [{ ...f.task.acceptanceCriteria[0], text: 'A weaker or different acceptance description.' }] };
  await json(f.taskFile, changedText);
  await assert.rejects(execute(['amend', '--run', f.run, '--file', f.taskFile]), error => error.code === 'SCOPE_CHANGE_DECLARATION_REQUIRED');
  await json(f.taskFile, { ...f.task, scope: { include: ['.'], exclude: [] } });
  await assert.rejects(execute(['amend', '--run', f.run, '--file', f.taskFile]), error => error.code === 'SCOPE_CHANGE_DECLARATION_REQUIRED');
  await execute(['amend', '--run', f.run, '--file', f.taskFile, '--allow-scope-change', '--reason', 'Explicit test scope-change audit declaration.']);
  await json(f.taskFile, f.task);
  const narrowed = await execute(['amend', '--run', f.run, '--file', f.taskFile]); assert.equal(narrowed.status, 'analysis');
});

test('current Windows npm maps to Node CLI and runs version without network or global configuration changes', async t => {
  const f = await fixture(t); await prepare(f);
  const resolved = await resolveCommand(['npm', '--version'], f.project);
  assert.equal(resolved[0], process.execPath); assert.match(resolved[1].replaceAll('\\', '/'), /node_modules\/npm\/bin\/npm-cli\.js$/);
  const cache = process.env.npm_config_cache; process.env.npm_config_cache = join(f.directory, 'npm-fixture-cache');
  try {
    await json(f.argvFile, { argv: ['npm', '--version'], reviewed: true, reviewNote: 'Only local npm version; temporary cache; no install or network action.' });
    const record = (await execute(['check', '--run', f.run, '--id', 'npm-version', '--argv-file', f.argvFile])).evidence;
    assert.equal(record.status, 'passed'); assert.equal(record.resolvedArgv[0], process.execPath); assert.match(await readFile(join(f.run, record.outputs.stdout.path), 'utf8'), /^\d+\.\d+\.\d+/);
  } finally { if (cache === undefined) delete process.env.npm_config_cache; else process.env.npm_config_cache = cache; }
});

test('explicit Node plus npm-cli path cannot hide a lifecycle deployment action', async t => {
  const f = await fixture(t); await prepare(f);
  await json(join(f.project, 'package.json'), { scripts: { test: 'node check.mjs', posttest: 'npm publish' } });
  const resolved = await resolveCommand(['npm', 'test'], f.project);
  await json(f.argvFile, { argv: resolved, reviewed: true });
  await assert.rejects(execute(['check', '--run', f.run, '--id', 'node-cli-publish', '--argv-file', f.argvFile]), error => error.code === 'DEPLOYMENT_DISABLED');
});

test('tampering final result acceptance or status invalidates resultFresh even when source and evidence match', async t => {
  const f = await fixture(t); await prepare(f); await writeFile(join(f.project, 'model.mjs'), 'export const answer = 42;\n');
  const record = (await execute(['check', '--run', f.run, '--id', 'result-integrity', '--argv-file', f.argvFile])).evidence;
  await draft(f, [record.id]);
  assert.equal((await execute(['status', '--run', f.run])).resultFresh, true);
  const resultPath = join(f.run, 'result.json'); const result = await read(resultPath); result.acceptance = [];
  await json(resultPath, result); assert.equal((await execute(['resume', '--run', f.run])).resultFresh, false);
  await draft(f, [record.id]); assert.equal((await execute(['status', '--run', f.run])).resultFresh, true);
  const changed = await read(resultPath); changed.status = 'failed'; await json(resultPath, changed);
  assert.equal((await execute(['status', '--run', f.run])).resultFresh, false);
});

test('synchronous EPERM and asynchronous missing executable are recorded as not-run attempts and clear activeCheck', async t => {
  const f = await fixture(t); await prepare(f);
  const original = childProcess.spawn;
  childProcess.spawn = () => { const error = new Error('Fixture permission denial; no OS permissions were changed.'); error.code = 'EPERM'; throw error; };
  syncBuiltinESMExports();
  try {
    const record = (await execute(['check', '--run', f.run, '--id', 'denied', '--argv-file', f.argvFile])).evidence;
    assert.equal(record.status, 'not_run'); assert.equal(record.spawnError, 'EPERM'); assert.equal(record.exitCode, null); assert.equal(record.executionStarted, false);
    const state = await read(join(f.run, 'state.json')); assert.equal(state.activeCheck, undefined); assert.equal(state.checks.length, 1);
    assert.equal((await draft(f, [record.id])).status, 'blocked');
  } finally { childProcess.spawn = original; syncBuiltinESMExports(); }
  await json(f.argvFile, { argv: [join(f.directory, 'nonexistent-executable')], reviewed: true });
  const missing = (await execute(['check', '--run', f.run, '--id', 'missing', '--argv-file', f.argvFile])).evidence;
  assert.equal(missing.status, 'not_run'); assert.equal(missing.spawnError, 'ENOENT'); assert.equal((await read(join(f.run, 'state.json'))).activeCheck, undefined);
});
