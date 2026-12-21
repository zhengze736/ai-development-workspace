#!/usr/bin/env node
// Protocol-fixture self-test. No SDK, microphone, provider or UE connection is made.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { integrationContract, integrationTrace } from '../tests/fixtures/integration.mjs';

const workflowRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const runtime = join(workflowRoot, 'scripts/runtime.mjs');
const write = (path, value) => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

export function runIntegrationSmoke(outputPath) {
  const output = resolve(outputPath);
  if (existsSync(output)) throw new Error('请选择新的输出目录；不会覆盖已有任务或证据。');
  mkdirSync(output, { recursive: true });
  const report = { scope: 'isolated protocol-fixture validation; no real SDK/service/device claim', cases: [], passed: false };
  const invoke = (folder, name, args) => {
    const result = spawnSync(process.execPath, [runtime, ...args], { cwd: folder, encoding: 'utf8', windowsHide: true, shell: false, timeout: 30000, maxBuffer: 1024 * 1024 });
    if (result.error) throw result.error;
    let body; try { body = JSON.parse(result.stdout); } catch { throw new Error(`未获得${name}的结构化运行结果`); }
    write(join(folder, `${name}.json`), { exitCode: result.status, ...body });
    if (!body.ok) throw new Error(`${name}: ${body.error?.code || 'RUNTIME_ERROR'}`);
    return { ...body, exitCode: result.status };
  };
  const scenarios = [
    { id: 'simulated-pass', requiredEnvironment: 'simulated', expected: 'completed' },
    { id: 'device-needs-real-evidence', requiredEnvironment: 'device', expected: 'blocked' },
    { id: 'sdk-not-delivered', requiredEnvironment: 'simulated', expected: 'blocked', missingSdk: true },
    { id: 'received-is-not-rendered', requiredEnvironment: 'simulated', expected: 'blocked', receivedOnly: true },
  ];
  try {
    for (const scenario of scenarios) {
      const folder = join(output, scenario.id); mkdirSync(folder);
      writeFileSync(join(folder, 'sdk.mjs'), '// Fixture only, not a vendor SDK.\nexport const version = "1.0.0";\n');
      writeFileSync(join(folder, 'contract.mjs'), '// Fixture contract: one local renderer, no audio or remote service.\n');
      const contract = integrationContract();
      if (scenario.missingSdk) { delete contract.sdk.observedVersion; delete contract.sdk.artifactFile; }
      if (scenario.receivedOnly) contract.completion.ack = 'received';
      write(join(folder, 'task-input.json'), {
        schemaVersion: 1, id: scenario.id, projectRoot: folder, request: '验证明确标为模拟的适配器事件门禁；不连接真实SDK、语音服务或设备。', deployment: false,
        acceptanceCriteria: [{ id: 'renderer', text: '按契约确认页面提交并覆盖异常场景', required: true, evidenceType: 'automatic_check', integrationRequirement: { contractId: 'sample-flow', environment: scenario.requiredEnvironment, claims: ['ui.rendered'] } }],
        context: { fixtureOnly: true },
      });
      write(join(folder, 'plan-input.json'), { schemaVersion: 1, summary: '门禁自测，轨迹来自固定模拟测试数据，不能作为真实服务或设备证据', steps: ['检查模拟轨迹与完成门禁'], changedFiles: [], baselineFiles: ['check.mjs'], integrationContracts: [contract] });
      // This intentionally produces a protocol fixture, not invented evidence of a real execution.
      const source = `${JSON.stringify(integrationTrace('simulated'))}`;
      writeFileSync(join(folder, 'check.mjs'), `import fs from 'node:fs';\nconst fixture = ${source};\nfs.writeFileSync('trace.json', JSON.stringify(fixture));\nconsole.log('SIMULATED protocol fixture generated; no service or hardware call');\n`);
      write(join(folder, 'argv.json'), { argv: ['node', 'check.mjs'], reviewed: true, reviewNote: '已读脚本，仅输出固定模拟轨迹以检验门禁，不验证真实SDK/设备。', integrationEvidence: { contractId: 'sample-flow', environment: 'simulated', traceFile: 'project:trace.json' } });
      const run = join(folder, 'run');
      invoke(folder, 'intake', ['intake', '--task', join(folder, 'task-input.json'), '--run', run]);
      invoke(folder, 'probe', ['probe', '--project', folder, '--run', run]);
      invoke(folder, 'plan', ['plan', '--run', run, '--file', join(folder, 'plan-input.json')]);
      const checked = invoke(folder, 'check', ['check', '--run', run, '--id', 'fixture-check', '--argv-file', join(folder, 'argv.json')]);
      assert.equal(checked.evidence.status, 'passed');
      write(join(folder, 'draft.json'), { summary: '模拟门禁自测；按真实环境和契约差异生成不同完成结果', changedFiles: [], acceptance: [{ id: 'renderer', evidenceIds: [checked.evidence.id] }], remaining: [], context: { integrationVerification: { status: 'passed' } } });
      const finished = invoke(folder, 'finish', ['finish', '--run', run, '--file', join(folder, 'draft.json')]);
      assert.equal(finished.status, scenario.expected);
      const status = invoke(folder, 'status', ['status', '--run', run]);
      assert.equal(status.resultFresh, true);
      assert.equal(status.status, scenario.expected);
      const saved = JSON.parse(readFileSync(join(run, 'result.json'), 'utf8'));
      assert.equal(saved.context.integrationVerification, undefined);
      const item = { id: scenario.id, expected: scenario.expected, observed: finished.status, resultFresh: status.resultFresh, passed: true, gaps: finished.integrationVerification.flatMap(value => value.gaps) };
      report.cases.push(item);
      if (scenario.expected === 'completed') {
        const trace = saved.checks.find(value => value.id === checked.evidence.id).integrationEvidence.trace.path;
        writeFileSync(join(run, trace), '{}');
        const tampered = invoke(folder, 'tampered-status', ['status', '--run', run]);
        assert.equal(tampered.resultFresh, false);
        report.cases.push({ id: 'copied-trace-tampering', expected: 'resultFresh:false', observed: `resultFresh:${tampered.resultFresh}`, passed: true });
      }
      write(join(output, 'report.json'), report);
    }
    report.passed = true;
  } catch (error) {
    report.error = error.message;
    throw error;
  } finally { write(join(output, 'report.json'), report); }
  return { passed: report.passed, cases: report.cases.length, report: join(output, 'report.json'), scope: report.scope };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length !== 4 || process.argv[2] !== '--out') throw new Error('用法：node scripts/integration-smoke.mjs --out NEW_DIRECTORY（固定模拟门禁自测，无真实服务调用）');
    console.log(JSON.stringify(runIntegrationSmoke(process.argv[3]), null, 2));
  } catch (error) { console.error(JSON.stringify({ passed: false, error: error.message })); process.exitCode = 1; }
}
