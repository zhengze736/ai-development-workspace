#!/usr/bin/env node
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadRun, auditRun } from './lib/store.mjs';
import { readJson, hash, fail } from './lib/common.mjs';
import { baseline } from './lib/project.mjs';

/** Read-only check from the original requirements, independently of the executor's message. */
export async function review(run) {
  const data = await loadRun(run);
  const status = await auditRun(data);
  const result = status.resultPath ? await readJson(join(data.run, 'result.json'), 2 * 1024 * 1024) : null;
  const original = new Map((data.state.initialBaseline?.files ?? []).map(file => [file.path, file]));
  const current = await baseline(data.task, data.plan, status.taskHash, status.planHash);
  const touched = current.files.filter(file => data.plan?.changedFiles.includes(file.path) &&
    (!original.has(file.path) || hash(file) !== hash(original.get(file.path)))).map(file => file.path);
  const remaining = [];
  if (status.status !== 'completed') remaining.push('任务状态为 ' + status.status);
  if (!status.resultFresh || !result || hash(result) !== data.state.resultHash || current.hash !== status.baselineHash) remaining.push('缺少与当前版本匹配的有效结果');
  if (status.activeCheck) remaining.push('仍有检查运行中或异常中断');
  const omitted = touched.filter(name => !result?.changedFiles?.includes(name));
  if (omitted.length) remaining.push('修改清单遗漏 ' + omitted.join(', '));
  const criteria = data.task.acceptanceCriteria.filter(item => item.required).map(item => {
    const accepted = result?.acceptance.find(row => row.id === item.id);
    if (accepted?.status !== 'passed' || !accepted.evidenceIds.length) remaining.push('需补验收 ' + item.id);
    return { id: item.id, requirement: item.text, status: accepted?.status || 'not_run', evidenceIds: accepted?.evidenceIds || [] };
  });
  if (!criteria.length) remaining.push('尚未定义必需验收条件');
  const latest = new Map(data.state.checks
    .filter(item => item.taskHash === status.taskHash && item.planHash === status.planHash &&
      [item.baselineHash, item.baselineAfterHash].includes(current.hash))
    .map(item => [item.checkId, item]));
  const optionalIds = new Set(result?.acceptance.filter(item => !item.required).flatMap(item => item.evidenceIds) || []);
  const requiredIds = new Set(criteria.flatMap(item => item.evidenceIds));
  const optional = id => optionalIds.has(id) && !requiredIds.has(id);
  const failed = [...latest.values()].filter(item => item.status !== 'passed').map(item => item.id);
  const unresolved = failed.filter(id => !optional(id));
  if (unresolved.length) remaining.push('当前版本仍有失败检查，请复核 ' + unresolved.join(', '));
  return { taskId: status.taskId, status: status.status, resultFresh: status.resultFresh,
    readyForHandoff: remaining.length === 0, criteria, touched, remaining, optionalWarnings: failed.filter(optional),
    reviewTasks: ['检查项目实际差异与允许修改范围', '核对交互和证据是否证明每个业务条件', '确认示例、真实环境和设备验收范围'] };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    fail(process.argv[2] !== '--run' || !process.argv[3] || process.argv.length !== 4, 'INVALID_ARGUMENT', '需要 --run');
    const report = await review(process.argv[3]);
    console.log(JSON.stringify(report, null, 2));
    if (!report.readyForHandoff) process.exitCode = 1;
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error.code || 'REVIEW_FAILED', usage: 'node scripts/review.mjs --run RUN_DIRECTORY' }));
    process.exitCode = 2;
  }
}
