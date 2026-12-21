import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,rmdirSync,existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve,basename} from 'node:path';
import {prepare,dispatch,codexInvocation,findCodex} from '../scripts/bridge.mjs';
import {spawnSync} from 'node:child_process';
import {execute} from '../scripts/runtime.mjs';
function fixture(t){const root=mkdtempSync(join(tmpdir(),'frontend-workflow-bridge-'));t.after(()=>{assert.ok(basename(root).startsWith('frontend-workflow-bridge-'));assert.ok(resolve(root).startsWith(resolve(tmpdir())));rmSync(root,{recursive:true,force:true});});const project=join(root,'project');mkdirSync(join(project,'src'),{recursive:true});writeFileSync(join(project,'package.json'),JSON.stringify({name:'fixture',scripts:{test:'node --test'}}));writeFileSync(join(project,'src/index.js'),'export const value = 1;');const task=join(root,'task.json');writeFileSync(task,JSON.stringify({schemaVersion:1,id:'bridge-fixture',projectRoot:project,request:'调整页面展示并检查结果',deployment:false,acceptanceCriteria:[{id:'a1',text:'页面显示正确'}],scope:{include:['src']}}));return{root,project,task,run:join(project,'.frontend-workflow/bridge-fixture')};}
test('prepare emits task pointers and a receipt without running an agent',t=>{const f=fixture(t);const result=prepare(f);assert.equal(result.status,'prepared');assert.ok(existsSync(result.promptPath));const prompt=readFileSync(result.promptPath,'utf8');assert.ok(prompt.includes('SKILL.md'));assert.ok(!existsSync(join(f.run,'result.json')));assert.equal(prepare(f).reused,true);});
test('executor arguments preserve paths as arguments and never bypass sandbox',()=>{const invocation=codexInvocation({executable:'C:/path with spaces/codex.js',projectRoot:'C:/project with spaces',run:'C:/project with spaces/run',prompt:'hello'});assert.equal(invocation.command,process.execPath);assert.ok(invocation.args.includes('workspace-write'));assert.ok(invocation.args.includes('C:/project with spaces'));assert.ok(!invocation.args.some(value=>value.includes('dangerously')||value==='--ignore-rules'));assert.equal(invocation.input,'hello');});
test('an executor exit zero without verified result is not completion',async t=>{const f=fixture(t);const executable=join(f.root,'fake-codex.mjs');writeFileSync(executable,"process.stdin.resume();process.stdin.on('end',()=>console.log(JSON.stringify({type:'turn.completed'})));");const result=await dispatch({...f,codexCli:executable,timeoutMs:10000});assert.equal(result.exitCode,0);assert.equal(result.status,'needs_review');assert.equal(result.resultFresh,false);assert.ok(!existsSync(join(f.run,'.executor.lock')));});
test('blocked task state is preserved instead of being obscured by executor warnings',async t=>{const f=fixture(t);const executable=join(f.root,'blocked-codex.mjs');writeFileSync(executable,`import {readFileSync,writeFileSync} from 'node:fs';process.stdin.resume();process.stdin.on('end',()=>{const p=${JSON.stringify(join(f.run,'state.json'))};const state=JSON.parse(readFileSync(p));state.status='blocked';state.summary='检查子进程权限不足';writeFileSync(p,JSON.stringify(state));console.error('unrelated warning');});`);const result=await dispatch({...f,codexCli:executable,timeoutMs:10000});assert.equal(result.status,'blocked');assert.equal(result.reason,'检查子进程权限不足');assert.equal(result.resultFresh,false);});
test('timeout ends the owned executor and retains a non-complete receipt',async t=>{const f=fixture(t);const executable=join(f.root,'slow-codex.mjs');writeFileSync(executable,'process.stdin.resume();setInterval(()=>{},1000);');const result=await dispatch({...f,codexCli:executable,timeoutMs:1000});assert.equal(result.timedOut,true);assert.equal(result.status,'timed_out');assert.ok(!existsSync(join(f.run,'.executor.lock')));});
test('unsupported shell wrappers and duplicate executor locks are refused',async t=>{const f=fixture(t);const wrapper=join(f.root,'codex.cmd');writeFileSync(wrapper,'echo nope');assert.throws(()=>findCodex(wrapper),/shell包装器/);prepare(f);writeFileSync(join(f.run,'.executor.lock'),'owned');const executable=join(f.root,'fake.mjs');writeFileSync(executable,'process.stdin.resume();');await assert.rejects(dispatch({...f,codexCli:executable,timeoutMs:1000}),/执行锁/);assert.equal(readFileSync(join(f.run,'.executor.lock'),'utf8'),'owned');});

const readReceipt = f => JSON.parse(readFileSync(join(f.run, 'receipt.json'), 'utf8'));
function simulatedExecutor(f, code = 0) {
  const executable = join(f.root, 'simulated-executor.mjs');
  writeFileSync(executable, `process.stdin.resume(); process.stdin.on('end', () => process.exitCode = ${code});`);
  return executable;
}

test('repeated prepare preserves the final receipt and dispatch reuses a valid completion', async t => {
  const f = fixture(t);
  const prepared = prepare(f);
  assert.match(readFileSync(prepared.promptPath, 'utf8'), /scripts\/assist\.mjs" --file .*task\.json"/);
  const put = (name, value) => {
    const path = join(f.root, name + '.json');
    writeFileSync(path, JSON.stringify(value));
    return path;
  };
  const plan = put('plan', { schemaVersion: 1, summary: 'Check fixture', changedFiles: ['src/index.js'], steps: ['Check source'] });
  await execute(['plan', '--run', f.run, '--file', plan]);
  const argv = put('argv', { reviewed: true, argv: ['node', '--check', 'src/index.js'] });
  const { evidence } = await execute(['check', '--run', f.run, '--id', 'syntax', '--argv-file', argv]);
  const draft = put('draft', { summary: 'Fixture syntax checked', changedFiles: [], acceptance: [{ id: 'a1', evidenceIds: [evidence.id] }] });
  assert.equal((await execute(['finish', '--run', f.run, '--file', draft])).status, 'completed');
  const options = { ...f, codexCli: join(f.root, 'must-not-run.mjs') };
  assert.equal((await dispatch(options)).status, 'completed');
  const original = readReceipt(f);
  assert.equal(prepare(f).status, 'completed');
  assert.deepEqual(readReceipt(f), original);
  assert.equal((await dispatch(options)).resultFresh, true);
  writeFileSync(join(f.project, 'src/index.js'), 'export const value = 2;');
  assert.equal(prepare(f).status, 'needs_review');
  assert.equal((await dispatch(options)).status, 'executor_failed');
});

test('dispatch records preflight failure and cleans up even when event-file initialization fails', async t => {
  const f = fixture(t);
  const failed = await dispatch({ ...f, codexCli: join(f.root, 'missing.mjs') });
  assert.equal(failed.status, 'executor_failed');
  assert.equal(failed.exitCode, null);
  assert.equal(failed.resultFresh, false);
  assert.deepEqual(readReceipt(f), failed);
  assert.equal(prepare(f).status, 'executor_failed');
  assert.deepEqual(readReceipt(f), failed);
  const events = join(f.run, 'executor-events.jsonl');
  mkdirSync(events);
  const options = { ...f, codexCli: simulatedExecutor(f, 3) };
  const blocked = await dispatch(options);
  assert.equal(blocked.status, 'executor_failed');
  assert.equal(blocked.exitCode, null);
  assert.equal(existsSync(join(f.run, '.executor.lock')), false);
  assert.notEqual(blocked.attemptId, failed.attemptId);
  rmdirSync(events);
  const retry = await dispatch(options);
  assert.equal(retry.exitCode, 3);
  assert.equal(retry.status, 'executor_failed');
  assert.equal(readReceipt(f).attemptId, retry.attemptId);
});

test('status diagnoses stale and ambiguous locks; a live executor child is never displaced', async t => {
  const f = fixture(t);
  prepare(f);
  const lock = join(f.run, '.executor.lock');
  const closed = spawnSync(process.execPath, ['--version'], { windowsHide: true });
  assert.equal(closed.status, 0);
  const options = { ...f, codexCli: simulatedExecutor(f) };
  for (const [status, metadata] of [
    ['unverified', { pid: closed.pid }],
    ['unverified', { pid: closed.pid, phase: 'launching' }],
    ['child_active', { pid: closed.pid, phase: 'running', childPid: process.pid }],
  ]) {
    writeFileSync(lock, JSON.stringify(metadata));
    const view = (await execute(['resume', '--run', f.run])).executorLock;
    assert.equal(view.status, status);
    assert.equal(view.recoverable, false);
    await assert.rejects(dispatch(options), /执行锁/);
    assert.deepEqual(JSON.parse(readFileSync(lock, 'utf8')), metadata);
  }
  writeFileSync(lock, JSON.stringify({ pid: closed.pid, phase: 'preparing' }));
  const stale = (await execute(['status', '--run', f.run])).executorLock;
  assert.equal(stale.recoverable, true);
  assert.equal((await dispatch(options)).status, 'needs_review');
  assert.equal((await execute(['status', '--run', f.run])).executorLock, null);
});

test('a duplicate attempt cannot replace an active executor or its running receipt', async t => {
  const f = fixture(t);
  const executable = join(f.root, 'simulated-busy.mjs');
  writeFileSync(executable, "process.stdin.resume(); setTimeout(() => {}, 1100);");
  const running = dispatch({ ...f, codexCli: executable, timeoutMs: 10000 });
  try {
    const receipt = readReceipt(f);
    assert.equal(receipt.status, 'running');
    const view = await execute(['status', '--run', f.run]);
    assert.equal(view.executorLock.status, 'active');
    assert.equal(view.executorLock.attemptId, receipt.attemptId);
    await assert.rejects(dispatch({ ...f, codexCli: executable }), /执行锁/);
    assert.deepEqual(readReceipt(f), receipt);
  } finally { await running; }
  assert.equal(readReceipt(f).status, 'needs_review');
});
