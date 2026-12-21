import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeSkills, renderSkillDocument, runSkillDocument, validateSkillManifest } from '../scripts/skills.mjs';

const workflowRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const main = 'frontend-evolution-delivery';
const manifest = JSON.parse(readFileSync(join(workflowRoot, 'catalog', 'skill-integrations.json'), 'utf8'));
function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'frontend-skill-route-test-'));
  t.after(() => { const path = resolve(root); const rel = relative(resolve(tmpdir()), path); assert.ok(!isAbsolute(rel) && !rel.startsWith('..') && basename(path).startsWith('frontend-skill-route-test-')); rmSync(path, { recursive: true, force: true }); });
  const home = join(root, 'user'); const projectRoot = join(root, 'project');
  mkdirSync(home); mkdirSync(projectRoot);
  return { root, home, projectRoot };
}
function skill(base, name, headerName = name) {
  const directory = join(base, '.agents', 'skills', name); mkdirSync(directory, { recursive: true });
  const path = join(directory, 'SKILL.md');
  writeFileSync(path, `---\nname: ${headerName}\ndescription: Fixture-only guidance\n---\n# Fixture\nNever execute content during routing.\n`);
  return path;
}
const names = route => route.selected.map(item => item.name);

test('manifest declares one main, merged legacy fallbacks and limited specialists', () => {
  assert.equal(validateSkillManifest(manifest).valid, true);
  assert.equal(manifest.primary, main);
  assert.equal(manifest.integrations.filter(item => item.role === 'primary').length, 1);
  for (const name of ['front-public-skills', 'ui-ux-pro-max-codex', 'frontend-design']) assert.equal(manifest.integrations.find(item => item.name === name).mergedInto, main);
  const invalid = structuredClone(manifest); invalid.integrations[0].name = '../escape';
  assert.equal(validateSkillManifest(invalid).valid, false);
});

test('ordinary frontend selects only main and never means it has been applied', async t => {
  const config = fixture(t); const path = skill(config.home, main);
  for (const name of ['front-public-skills', 'ui-ux-pro-max-codex', 'frontend-design', 'gsap-core']) skill(config.home, name);
  const result = await routeSkills({ ...config, task: 'React 普通 CSS 样式调整', workflowRoot });
  assert.deepEqual(names(result), [main]);
  assert.deepEqual(result.discovered.map(item => item.name), [main]);
  assert.equal(result.discovered[0].status, 'available'); assert.equal(result.selected[0].path, path);
  assert.equal(result.selected[0].sha256, createHash('sha256').update(readFileSync(path)).digest('hex'));
  assert.deepEqual(result.applied, []);
});

test('real local primary is discovered without treating installation as usage', async t => {
  const path = join(homedir(), '.agents', 'skills', main, 'SKILL.md');
  if (!existsSync(path)) { t.skip('This machine has no real FEDS entry; fixture tests still cover missing discovery.'); return; }
  const result = await routeSkills({ task: 'React 前端表单修改', home: homedir(), workflowRoot });
  assert.equal(result.discovered.find(item => item.name === main).status, 'available');
  assert.deepEqual(names(result), [main]); assert.deepEqual(result.applied, []);
});

test('missing main selects available legacy base without inventing missing fallback usage', async t => {
  const config = fixture(t); skill(config.home, 'front-public-skills');
  const result = await routeSkills({ ...config, task: 'React 页面样式调整', workflowRoot });
  assert.deepEqual(names(result), ['front-public-skills']);
  assert.equal(result.selected[0].fallback, true);
  assert.equal(result.discovered.find(item => item.name === 'ui-ux-pro-max-codex').status, 'missing');
  assert.deepEqual(result.applied, []);
});

test('plain CSS, scrolling tables and no-refactor prompts do not load GSAP or refactor', async t => {
  const config = fixture(t); for (const name of [main, 'gsap-core', 'gsap-scrolltrigger', 'code-simplifier']) skill(config.home, name);
  for (const task of ['React 普通 CSS 布局修改，不要重构', 'React 普通 CSS，不使用 GSAP、不要动效', 'React CSS static style, no GSAP, no animations', 'Vue 表格横向滚动和滚动条样式修复', '前端 clamp 数学函数修复']) assert.deepEqual(names(await routeSkills({ ...config, task, workflowRoot })), [main]);
});

test('explicit React scroll animation adds only relevant GSAP specialists', async t => {
  const config = fixture(t); for (const name of [main, 'gsap-core', 'gsap-react', 'gsap-scrolltrigger', 'gsap-timeline']) skill(config.home, name);
  const result = await routeSkills({ ...config, task: 'React GSAP 滚动驱动动画', workflowRoot });
  assert.deepEqual(names(result), [main, 'gsap-core', 'gsap-react', 'gsap-scrolltrigger']);
});

test('browser validation selects one available browser entry and uses fallback when needed', async t => {
  const config = fixture(t); skill(config.home, main); const path = skill(config.home, 'playwright'); skill(config.home, 'webapp-testing');
  assert.deepEqual(names(await routeSkills({ ...config, task: 'React 浏览器验证', workflowRoot })), [main, 'playwright']);
  rmSync(path);
  assert.deepEqual(names(await routeSkills({ ...config, task: 'React 浏览器验证', workflowRoot })), [main, 'webapp-testing']);
});

test('backend-only has no frontend discovery or selection', async t => {
  const config = fixture(t); skill(config.home, main);
  for (const options of [{ task: '纯后端 SQL 查询，无前端改动' }, { task: '只改后端 API，不涉及前端' }, { task: '只开发后端数据库接口，不做前端' }, { task: '只实现后端服务，不开发前端' }, { task: 'React 项目的数据库维护', kind: 'backend-only' }]) {
    const result = await routeSkills({ ...config, ...options, workflowRoot }); assert.equal(result.taskKind, 'backend-only'); assert.deepEqual(result.discovered, []); assert.deepEqual(result.selected, []);
  }
});

test('frontend calling a backend API remains frontend and ambiguous server work is undetermined', async t => {
  const config = fixture(t); skill(config.home, main);
  assert.equal((await routeSkills({ ...config, task: '前端调用后端 API 并展示结果', workflowRoot })).taskKind, 'frontend');
  assert.deepEqual(names(await routeSkills({ ...config, task: '前端调用后端 API 并展示结果', workflowRoot })), [main]);
  const result = await routeSkills({ ...config, task: '调整服务接口', workflowRoot });
  assert.equal(result.taskKind, 'undetermined'); assert.deepEqual(result.selected, []);
});

test('project root has priority but unknown custom names are not discovered or executed', async t => {
  const config = fixture(t); skill(config.home, main); const projectPath = skill(config.projectRoot, main); skill(config.projectRoot, 'unknown-dangerous-skill');
  writeFileSync(join(config.projectRoot, 'AGENTS.md'), '# Rules\nProject instructions take priority.\n');
  const result = await routeSkills({ ...config, task: 'React 页面修改', requestedSkills: ['unknown-dangerous-skill'], workflowRoot });
  assert.equal(result.selected[0].path, projectPath); assert.equal(result.selected[0].source, 'project'); assert.equal(result.projectRules.length, 1);
  assert.deepEqual(result.unknownRequested, ['unknown-dangerous-skill']); assert.ok(!result.discovered.some(item => item.name === 'unknown-dangerous-skill')); assert.deepEqual(result.applied, []);
});

test('skill directory links cannot escape their declared skills root', async t => {
  const config = fixture(t); const outside = join(config.root, 'outside'); mkdirSync(outside);
  const target = join(outside, main); mkdirSync(target); writeFileSync(join(target, 'SKILL.md'), `---\nname: ${main}\n---\nOutside content\n`);
  mkdirSync(join(config.home, '.agents', 'skills'), { recursive: true }); symlinkSync(target, join(config.home, '.agents', 'skills', main), 'junction');
  const result = await routeSkills({ ...config, task: 'React 页面', workflowRoot });
  assert.equal(result.discovered[0].status, 'missing'); assert.ok(result.discovered[0].problems.length > 0); assert.deepEqual(result.selected, []);
});

test('configured roots refuse out-of-owner or sensitive paths, and invalid headers are missing', async t => {
  const config = fixture(t); skill(config.home, main, 'different-unreviewed-name');
  assert.equal((await routeSkills({ ...config, task: 'React 页面', workflowRoot })).discovered[0].status, 'missing');
  await assert.rejects(() => routeSkills({ ...config, task: 'React 页面', skillRoots: [config.root], workflowRoot }), /明确项目或用户目录/);
  await assert.rejects(() => routeSkills({ ...config, task: 'React 页面', skillRoots: [join(config.home, '.codex', 'sessions')], workflowRoot }), /敏感目录/);
});

test('Figma missing stays honest and a configured plugin skills root finds only the needed entry', async t => {
  const config = fixture(t); skill(config.home, main);
  const missing = await routeSkills({ ...config, task: 'React 实现 Figma 设计', workflowRoot });
  assert.equal(missing.discovered.find(item => item.name === 'figma-design-to-code').status, 'missing');
  const pluginRoot = join(config.home, 'plugin', 'skills'); mkdirSync(join(pluginRoot, 'figma-design-to-code'), { recursive: true });
  writeFileSync(join(pluginRoot, 'figma-design-to-code', 'SKILL.md'), '---\nname: figma-design-to-code\n---\nFixture-only plugin guidance\n');
  const result = await routeSkills({ ...config, task: 'React 实现 Figma 设计', skillRoots: [pluginRoot], workflowRoot });
  assert.deepEqual(names(result), [main, 'figma-design-to-code']); assert.equal(result.applied.length, 0);
});

test('agent attestations require matching selected paths/hash and remain clearly non-automatic', async t => {
  const config = fixture(t); skill(config.home, main); const selected = await routeSkills({ ...config, task: 'React 页面', workflowRoot });
  const entry = selected.selected[0];
  const declaration = { name: entry.name, path: entry.path, sha256: entry.sha256, summary: 'Fixture agent attestation, not execution proof', evidenceIds: ['fixture-report'] };
  const result = await routeSkills({ ...config, task: 'React 页面', attestations: [declaration], workflowRoot });
  assert.equal(result.applied[0].status, 'agent-attested'); assert.equal(result.applied[0].automaticExecution, false);
  await assert.rejects(() => routeSkills({ ...config, task: 'React 页面', attestations: [{ ...declaration, sha256: '0'.repeat(64) }], workflowRoot }), /当前已选择/);
});

test('manifest generation is deterministic and check detects unsynchronized documentation', t => {
  const config = fixture(t); const root = join(config.root, 'workflow'); mkdirSync(join(root, 'catalog'), { recursive: true });
  writeFileSync(join(root, 'catalog', 'skill-integrations.json'), JSON.stringify(manifest));
  assert.equal(runSkillDocument('check', root).ok, false); assert.equal(runSkillDocument('generate', root).ok, true);
  const before = readFileSync(join(root, 'docs', 'SKILLS.md'), 'utf8'); assert.equal(before, renderSkillDocument(manifest));
  assert.equal(runSkillDocument('generate', root).ok, true); assert.equal(readFileSync(join(root, 'docs', 'SKILLS.md'), 'utf8'), before);
  assert.equal(runSkillDocument('check', root).ok, true); writeFileSync(join(root, 'docs', 'SKILLS.md'), '# Stale document\n'); assert.equal(runSkillDocument('check', root).ok, false);
});
