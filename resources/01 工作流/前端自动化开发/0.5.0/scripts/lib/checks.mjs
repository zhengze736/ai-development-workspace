import { spawn } from 'node:child_process';
import { dirname, isAbsolute, join, resolve, delimiter, basename } from 'node:path';
import { mkdir, writeFile, copyFile } from 'node:fs/promises';
import { atomicJson, checkedProjectPath, exists, fail, hash, now, projectRoot, readJson, RuntimeError, validId } from './common.mjs';
import { baseline, fingerprintFile, forbiddenAction } from './project.mjs';
import { commandContract, manualContract } from './contracts.mjs';
import { saveState } from './store.mjs';
import { captureTrace } from './integration-gates.mjs';

export async function resolveCommand(argv, root) {
  const name = basename(argv[0]).replace(/\.(cmd|exe)$/i, '').toLowerCase();
  if (name === 'node' && !isAbsolute(argv[0])) return [process.execPath, ...argv.slice(1)];
  if (!['npm', 'yarn', 'pnpm'].includes(name)) {
    fail(/\.(cmd|bat|ps1)$/i.test(argv[0]), 'WINDOWS_SHELL_WRAPPER', 'Use Node plus an absolute reviewed CLI path; shell wrappers are not executed.');
    return argv;
  }
  const managerPaths = { npm: ['npm', 'bin', 'npm-cli.js'], yarn: ['yarn', 'bin', 'yarn.js'], pnpm: ['pnpm', 'bin', 'pnpm.cjs'] };
  const roots = [dirname(process.execPath), ...String(process.env.PATH || '').split(delimiter).filter(Boolean).slice(0, 64), ...(isAbsolute(argv[0]) ? [dirname(argv[0])] : [])];
  for (const directory of [...new Set(roots)]) {
    const cli = join(directory, 'node_modules', ...managerPaths[name]);
    if (await exists(cli)) return [process.execPath, cli, ...argv.slice(1)];
  }
  if (process.platform !== 'win32' && !/\.(cmd|bat|ps1)$/i.test(argv[0])) return argv;
  throw new RuntimeError('PACKAGE_MANAGER_CLI_NOT_FOUND', `Could not resolve ${name} to a known Node CLI. Supply node plus its reviewed absolute CLI path.`);
}

async function rejectDeployment(command, task) {
  fail(forbiddenAction(command.argv), 'DEPLOYMENT_DISABLED', forbiddenAction(command.argv));
  const executable = basename(command.argv[0]).replace(/\.(cmd|exe)$/i, '').toLowerCase();
  const nodeCli = executable === 'node' ? basename(command.argv[1] || '').toLowerCase() : '';
  const name = nodeCli === 'npm-cli.js' ? 'npm' : nodeCli === 'yarn.js' ? 'yarn' : nodeCli === 'pnpm.cjs' ? 'pnpm' : executable;
  if (['npm', 'yarn', 'pnpm'].includes(name) && await exists(join(task.projectRoot, 'package.json'))) {
    const pkg = await readJson(join(task.projectRoot, 'package.json'));
    const args = command.argv.slice(nodeCli ? 2 : 1);
    const runIndex = args.indexOf('run');
    const scriptName = runIndex >= 0 ? args[runIndex + 1] : name === 'yarn' || ['test', 'start', 'stop', 'restart'].includes(args[0]) ? args[0] : undefined;
    for (const key of scriptName ? [scriptName, `pre${scriptName}`, `post${scriptName}`] : []) {
      const script = pkg.scripts?.[key];
      if (typeof script === 'string') fail(forbiddenAction(['node', script]), 'DEPLOYMENT_DISABLED', 'The explicitly requested package script or its lifecycle hook contains a deployment/publication action.');
    }
  }
}

function killTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    const executable = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe');
    const killer = spawn(executable, ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, shell: false, stdio: 'ignore' });
    killer.on('error', () => child.kill());
  } else { try { process.kill(-child.pid, 'SIGKILL'); } catch { child.kill('SIGKILL'); } }
}

export async function runCheck(data, id, file, timeoutOverride) {
  fail(!validId(id), 'INVALID_CHECK_ID', 'Check ID must be a safe bounded identifier.');
  fail(!data.plan, 'PLAN_REQUIRED', 'Review and record a plan before running checks.');
  fail(data.state.checks.length >= 100, 'CHECK_LIMIT', 'This bounded run already has 100 check attempts.');
  const command = commandContract(await readJson(resolve(file)));
  const timeoutMs = timeoutOverride === undefined ? command.timeoutMs || 120000 : Number(timeoutOverride);
  fail(!Number.isInteger(timeoutMs) || timeoutMs < 10 || timeoutMs > 600000, 'INVALID_TIMEOUT', 'Timeout must be between 10 and 600000 ms.');
  if (command.cwd) fail(await projectRoot(isAbsolute(command.cwd) ? command.cwd : resolve(data.task.projectRoot, command.cwd)) !== data.task.projectRoot, 'CHECK_CWD_OUTSIDE_PROJECT', 'Check cwd must be exactly the project root.');
  await rejectDeployment(command, data.task);
  const argv = await resolveCommand(command.argv, data.task.projectRoot);
  const before = await baseline(data.task, data.plan, data.state.taskHash, data.state.planHash);
  const attempt = data.state.checks.filter(item => item.checkId === id).length + 1;
  const evidenceId = `check-${id}-${attempt}`;
  fail(data.state.evidence.some(item => item.id === evidenceId), 'EVIDENCE_ID_CONFLICT', 'An evidence record already owns this check attempt ID. Use another check ID.');
  const directory = `evidence/${evidenceId}`;
  await mkdir(join(data.run, directory), { recursive: true });
  const chunks = { stdout: [], stderr: [] };
  const counts = { stdout: 0, stderr: 0 };
  let timedOut = false; let outputLimitExceeded = false; let spawnError = null; let child;
  const startedAt = now(); const started = Date.now();
  data.state.activeCheck = { id: evidenceId, checkId: id, attempt, startedAt, timeoutMs, ownerPid: process.pid,
    baselineHash: before.hash, taskHash: data.state.taskHash, planHash: data.state.planHash };
  data.state.status = 'verifying';
  data.state.summary = `Running explicitly reviewed check ${evidenceId}.`;
  await saveState(data);
  const done = new Promise(resolveExit => {
    try { child = spawn(argv[0], argv.slice(1), { cwd: data.task.projectRoot, shell: false, windowsHide: true, detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'] }); }
    catch (error) { spawnError = error.code || 'SPAWN_FAILED'; resolveExit({ exitCode: null, signal: null }); return; }
    const timer = setTimeout(() => { timedOut = true; killTree(child); }, timeoutMs);
    for (const stream of ['stdout', 'stderr']) child[stream]?.on('data', chunk => {
      counts[stream] += chunk.length;
      const captured = chunks[stream].reduce((total, item) => total + item.length, 0);
      if (captured < 2 * 1024 * 1024) chunks[stream].push(chunk.subarray(0, 2 * 1024 * 1024 - captured));
      if (counts[stream] > 2 * 1024 * 1024 && !outputLimitExceeded) { outputLimitExceeded = true; killTree(child); }
    });
    child.once('error', error => { spawnError = error.code || 'SPAWN_FAILED'; clearTimeout(timer); if (child.pid) killTree(child); resolveExit({ exitCode: null, signal: null }); });
    child.once('close', (code, signal) => { clearTimeout(timer); resolveExit({ exitCode: Number.isInteger(code) && code >= 0 ? code : null, signal }); });
  });
  if (child?.pid) {
    data.state.activeCheck.childPid = child.pid;
    try { await saveState(data); }
    catch (error) { killTree(child); await done; throw error; }
  }
  const execution = await done;
  const outputs = {};
  for (const stream of ['stdout', 'stderr']) {
    const content = Buffer.concat(chunks[stream]); const path = `${directory}/${stream}.log`;
    await writeFile(join(data.run, path), content, { mode: 0o600 });
    outputs[stream] = { path, sha256: hash(content), bytes: content.length, bytesObserved: counts[stream] };
  }
  const after = await baseline(data.task, data.plan, data.state.taskHash, data.state.planHash);
  const changedDuringCheck = before.hash !== after.hash;
  const integrationEvidence = await captureTrace(data, command.integrationEvidence, directory);
  const status = spawnError ? 'not_run' : execution.exitCode === 0 && !timedOut && !outputLimitExceeded && !changedDuringCheck && (!integrationEvidence || integrationEvidence.validation.valid) ? 'passed' : 'failed';
  const evidence = { id: evidenceId, checkId: id, attempt, type: 'automatic_check', status, executionStarted: Boolean(child?.pid && !spawnError), argv: command.argv, resolvedArgv: argv, cwd: data.task.projectRoot, reviewed: true, reviewNote: command.reviewNote || '', startedAt, finishedAt: now(), durationMs: Date.now() - started, timeoutMs, timedOut, outputLimitExceeded, changedDuringCheck, ...execution, spawnError, outputs, baselineHash: changedDuringCheck ? null : before.hash, baselineBeforeHash: before.hash, baselineAfterHash: after.hash, taskHash: data.state.taskHash, planHash: data.state.planHash };
  if (integrationEvidence) evidence.integrationEvidence = integrationEvidence;
  await atomicJson(join(data.run, directory, 'check.json'), evidence);
  data.state.checks.push(evidence); delete data.state.activeCheck; data.state.status = 'verifying'; data.state.summary = `Check ${evidenceId}: ${status}; inspect recorded output for diagnostics.`; await saveState(data);
  return evidence;
}

export async function recordEvidence(data, file) {
  fail(!data.plan, 'PLAN_REQUIRED', 'Record a reviewed plan before attaching validation evidence.');
  const input = manualContract(await readJson(resolve(file)));
  fail(data.state.evidence.length >= 100, 'EVIDENCE_LIMIT', 'This bounded run already has 100 manual/external records.');
  fail([...data.state.checks, ...data.state.evidence].some(item => item.id === input.id), 'EVIDENCE_ID_CONFLICT', 'Evidence IDs must be unique; record a new ID for a new attempt.');
  const current = await baseline(data.task, data.plan, data.state.taskHash, data.state.planHash);
  const outputs = [];
  for (const [index, entry] of input.files.entries()) {
    const fromRun = entry.startsWith('run:'); const fromProject = entry.startsWith('project:');
    const value = fromRun || fromProject ? entry.slice(entry.indexOf(':') + 1) : entry;
    const checked = await checkedProjectPath(fromRun ? data.run : data.task.projectRoot, value, fromRun ? {} : data.task.scope, false);
    const info = await fingerprintFile(checked.path, checked.relative); fail(!info.exists, 'EVIDENCE_FILE_MISSING', 'Explicit evidence attachment does not exist.');
    const destination = `evidence/manual-${input.id}/file-${index}-${basename(checked.path)}`;
    await mkdir(dirname(join(data.run, destination)), { recursive: true }); await copyFile(checked.path, join(data.run, destination));
    outputs.push({ path: destination, sha256: info.sha256, bytes: info.bytes, source: entry });
  }
  const integrationEvidence = await captureTrace(data, input.integrationEvidence, `evidence/manual-${input.id}`);
  const evidence = { id: input.id, type: input.type, status: integrationEvidence && !integrationEvidence.validation.valid ? 'failed' : input.status, summary: input.summary, attested: true, automaticExecution: false, recordedAt: now(), outputs, baselineHash: current.hash, taskHash: data.state.taskHash, planHash: data.state.planHash, ...(integrationEvidence ? { integrationEvidence } : {}) };
  data.state.evidence.push(evidence); data.state.status = 'verifying'; data.state.summary = `Recorded ${input.type} declaration; it is not automatic execution proof.`; await saveState(data);
  await atomicJson(join(data.run, `evidence/manual-${input.id}/evidence.json`), evidence);
  return evidence;
}

export async function evidenceIntegrity(run, evidence) {
  const outputs = [...(Array.isArray(evidence.outputs) ? evidence.outputs : Object.values(evidence.outputs || {})), ...(evidence.integrationEvidence?.trace ? [evidence.integrationEvidence.trace] : [])];
  for (const output of outputs) {
    const checked = await checkedProjectPath(run, output.path, {}, false);
    const actual = await fingerprintFile(checked.path, output.path);
    if (!actual.exists || actual.sha256 !== output.sha256) return false;
  }
  return true;
}
