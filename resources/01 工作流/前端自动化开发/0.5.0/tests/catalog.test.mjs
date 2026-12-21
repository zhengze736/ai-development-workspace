import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderCapabilities, resolveCatalogFile, runCatalogCommand, searchCapabilities, validateCatalog } from '../scripts/catalog.mjs';

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const script = join(packageRoot, 'scripts', 'catalog.mjs');

function fixture(t, maturity = 'guided') {
  const root = mkdtempSync(join(tmpdir(), 'frontend-catalog-test-'));
  t.after(() => clean(root));
  for (const directory of ['catalog', 'references', 'docs', 'tests']) mkdirSync(join(root, directory));
  writeFileSync(join(root, 'references', 'route.md'), '# Small route\nRead only when relevant.\n');
  writeFileSync(join(root, 'docs', 'VALIDATION.md'), '# Fixture validation evidence\nThis file belongs to the test fixture, not a claim about project acceptance.\n');
  writeFileSync(join(root, 'tests', 'behavior.test.mjs'), '// Test fixture evidence\n');
  writeFileSync(join(root, 'CHANGELOG.md'), '# Fixture changes\n- Added fixture route and tests.\n');
  const catalog = { schemaVersion: 1, capabilities: [{
    id: 'framework.fixture', category: 'framework', title: 'Fixture framework',
    whenToUse: ['A fixture task'], technologies: ['Fixture technology'], route: 'references/route.md',
    checks: ['Read actual source'], maturity,
    evidence: maturity === 'verified' ? [{ kind: 'validation', path: 'docs/VALIDATION.md', claim: 'Fixture-only acceptance' }] : [],
  }] };
  writeCatalog(root, catalog);
  return { root, catalog };
}

function clean(root) {
  const path = resolve(root);
  const relation = relative(resolve(tmpdir()), path);
  assert.equal(isAbsolute(relation), false);
  assert.equal(relation.startsWith('..'), false);
  assert.match(basename(path), /^frontend-catalog-test-/);
  rmSync(path, { recursive: true, force: true });
}
function writeCatalog(root, catalog) { writeFileSync(join(root, 'catalog', 'capabilities.json'), JSON.stringify(catalog, null, 2)); }

test('validates guided, research and evidence-backed verified capability shapes', t => {
  const { root, catalog } = fixture(t);
  assert.equal(validateCatalog(catalog, root).valid, true);
  catalog.capabilities[0].maturity = 'research';
  assert.equal(validateCatalog(catalog, root).valid, true);
  catalog.capabilities[0].maturity = 'verified';
  assert.equal(validateCatalog(catalog, root).valid, false);
  catalog.capabilities[0].evidence = [{ kind: 'test', path: 'tests/behavior.test.mjs', claim: 'Fixture-only behavior test' }];
  assert.equal(validateCatalog(catalog, root).valid, true);
});

test('rejects duplicate IDs, unknown fields and invalid categories or maturity', t => {
  const { root, catalog } = fixture(t);
  catalog.capabilities.push(structuredClone(catalog.capabilities[0]));
  assert.match(validateCatalog(catalog, root).errors.join(' '), /重复能力 ID/);
  catalog.capabilities.pop();
  catalog.capabilities[0].unexpected = true;
  assert.equal(validateCatalog(catalog, root).valid, false);
  delete catalog.capabilities[0].unexpected;
  catalog.capabilities[0].category = 'deployment';
  assert.equal(validateCatalog(catalog, root).valid, false);
  catalog.capabilities[0].category = 'framework';
  catalog.capabilities[0].maturity = 'everything-tested';
  assert.equal(validateCatalog(catalog, root).valid, false);
});

test('requires actual local references and prevents lexical path escape', t => {
  const { root, catalog } = fixture(t);
  for (const path of ['../outside.md', '/outside.md', 'C:/outside.md', 'references/../route.md', 'references\\route.md', 'references/missing.md']) {
    catalog.capabilities[0].route = path;
    assert.equal(validateCatalog(catalog, root).valid, false, path);
  }
  assert.throws(() => resolveCatalogFile(root, '../outside.md'));
});

test('rejects realpath escape through a directory junction or symlink', t => {
  const { root, catalog } = fixture(t);
  const outside = mkdtempSync(join(tmpdir(), 'frontend-catalog-test-'));
  t.after(() => clean(outside));
  writeFileSync(join(outside, 'route.md'), '# Outside scope\n');
  symlinkSync(outside, join(root, 'references', 'escape'), 'junction');
  catalog.capabilities[0].route = 'references/escape/route.md';
  const result = validateCatalog(catalog, root);
  assert.equal(result.valid, false);
  assert.match(result.errors.join(' '), /链接越过/);
});

test('verified cannot rely on installation/source notes or missing evidence', t => {
  const { root, catalog } = fixture(t, 'verified');
  catalog.capabilities[0].evidence = [{ kind: 'source', path: 'references/route.md', claim: 'A package is installed, not runtime evidence' }];
  assert.equal(validateCatalog(catalog, root).valid, false);
  catalog.capabilities[0].evidence = [{ kind: 'validation', path: 'docs/MISSING.md', claim: 'Missing evidence' }];
  assert.equal(validateCatalog(catalog, root).valid, false);
  catalog.capabilities[0].evidence = [{ kind: 'validation', path: 'references/route.md', claim: 'Wrong evidence location' }];
  assert.equal(validateCatalog(catalog, root).valid, false);
});

test('requires capability maintenance in CHANGELOG', t => {
  const { root, catalog } = fixture(t);
  rmSync(join(root, 'CHANGELOG.md'));
  assert.match(validateCatalog(catalog, root).errors.join(' '), /CHANGELOG/);
});

test('generates deterministic human-readable guidance and evidence links', t => {
  const { root, catalog } = fixture(t, 'verified');
  catalog.capabilities.push({ ...structuredClone(catalog.capabilities[0]), id: 'framework.another', maturity: 'guided', evidence: [], title: 'A | <safe> title' });
  writeCatalog(root, catalog);
  assert.equal(runCatalogCommand('generate', root).ok, true);
  const first = readFileSync(join(root, 'docs', 'CAPABILITIES.md'), 'utf8');
  assert.equal(runCatalogCommand('generate', root).ok, true);
  assert.equal(readFileSync(join(root, 'docs', 'CAPABILITIES.md'), 'utf8'), first);
  assert.equal(renderCapabilities({ ...catalog, capabilities: [...catalog.capabilities].reverse() }), first);
  assert.match(first, /接入指导/);
  assert.match(first, /\.\.\/docs\/VALIDATION.md/);
  assert.match(first, /A \\\| &lt;safe&gt; title/);
  assert.match(first, /catalog-sha256:[a-f0-9]{64}/);
  assert.equal(runCatalogCommand('check', root).ok, true);
});

test('check fails when catalog or generated documentation is stale', t => {
  const { root, catalog } = fixture(t);
  assert.equal(runCatalogCommand('check', root).ok, false);
  runCatalogCommand('generate', root);
  catalog.capabilities[0].checks.push('New behavior check');
  writeCatalog(root, catalog);
  assert.equal(runCatalogCommand('check', root).ok, false);
  assert.equal(runCatalogCommand('generate', root).ok, true);
  writeFileSync(join(root, 'docs', 'CAPABILITIES.md'), '# Manually overwritten\n');
  assert.equal(runCatalogCommand('check', root).ok, false);
});

test('failed validation never overwrites the generated document', t => {
  const { root, catalog } = fixture(t);
  runCatalogCommand('generate', root);
  const before = readFileSync(join(root, 'docs', 'CAPABILITIES.md'), 'utf8');
  catalog.capabilities[0].route = 'references/missing.md';
  writeCatalog(root, catalog);
  assert.equal(runCatalogCommand('generate', root).ok, false);
  assert.equal(readFileSync(join(root, 'docs', 'CAPABILITIES.md'), 'utf8'), before);
});

test('generation refuses an output directory linked outside the workflow root', t => {
  const { root, catalog } = fixture(t);
  catalog.capabilities[0].evidence = [];
  writeCatalog(root, catalog);
  rmSync(join(root, 'docs'), { recursive: true });
  const outside = mkdtempSync(join(tmpdir(), 'frontend-catalog-test-'));
  t.after(() => clean(outside));
  symlinkSync(outside, join(root, 'docs'), 'junction');
  const result = runCatalogCommand('generate', root);
  assert.equal(result.ok, false);
  assert.equal(existsSync(join(outside, 'CAPABILITIES.md')), false);
});

test('CLI is portable across working directories and reports stale docs as nonzero', t => {
  const { root } = fixture(t);
  const command = action => spawnSync(process.execPath, [script, action, '--root', root], { cwd: tmpdir(), encoding: 'utf8' });
  assert.equal(command('validate').status, 0);
  assert.equal(command('check').status, 1);
  assert.equal(command('generate').status, 0);
  assert.equal(command('check').status, 0);
  assert.equal(command('unknown').status, 1);
});

test('real catalog stays honest about framework guidance and the SDK verification scope', () => {
  const catalog = JSON.parse(readFileSync(join(packageRoot, 'catalog', 'capabilities.json'), 'utf8'));
  assert.equal(new Set(catalog.capabilities.map(item => item.id)).size, catalog.capabilities.length);
  for (const item of catalog.capabilities.filter(item => item.category === 'framework')) assert.equal(item.maturity, 'guided', item.id);
  const sdk = catalog.capabilities.find(item => item.id === 'ai.runtime-sdk');
  assert.equal(sdk.maturity, 'verified');
  assert.equal(sdk.evidence[0].path, 'docs/VALIDATION.md');
  assert.equal(catalog.capabilities.find(item => item.id === 'research.unknown').maturity, 'research');
  assert.ok(!catalog.capabilities.some(item => ['deployment', 'release'].includes(item.category)));
});

test('search locates React and Vue routes with small metadata-only results', () => {
  const catalog = JSON.parse(readFileSync(join(packageRoot, 'catalog', 'capabilities.json'), 'utf8'));
  const react = searchCapabilities(catalog, 'React 表单');
  assert.equal(react.fallback, false);
  assert.equal(react.matches[0].id, 'framework.react');
  assert.ok(react.matches.some(item => ['data.api-contract', 'components.existing-system'].includes(item.id)));
  assert.ok(!react.matches.some(item => ['ai.runtime-sdk', 'framework.taro'].includes(item.id)));
  assert.ok(!Object.hasOwn(react.matches[0], 'technologies'));
  assert.ok(!Object.hasOwn(react.matches[0], 'evidence'));
  const vue = searchCapabilities(catalog, 'Vue3 表格');
  assert.equal(vue.fallback, false);
  assert.ok(vue.matches.some(item => item.id === 'framework.vue3'));
  assert.ok(vue.matches.length <= 5);
});

test('specialized AI and cross-platform routes require explicit task cues', () => {
  const catalog = JSON.parse(readFileSync(join(packageRoot, 'catalog', 'capabilities.json'), 'utf8'));
  assert.equal(searchCapabilities(catalog, 'React 语音自定义', { limit: 1 }).matches[0].id, 'ai.runtime-sdk');
  assert.ok(searchCapabilities(catalog, 'React 小程序').matches.some(item => item.id === 'framework.taro'));
  assert.ok(searchCapabilities(catalog, 'CRUD 列表').matches.some(item => ['data.api-contract', 'components.existing-system'].includes(item.id)));
});

test('unknown technology recommends research rather than fuzzy substring support', () => {
  const catalog = JSON.parse(readFileSync(join(packageRoot, 'catalog', 'capabilities.json'), 'utf8'));
  assert.equal(searchCapabilities(catalog, 'Preact 表单').matches[0].id, 'framework.preact');
  for (const query of ['FutureReactX 表单', 'UnknownFrontendX 组件', '陌生能力不在目录内']) {
    const result = searchCapabilities(catalog, query);
    assert.equal(result.fallback, true, query);
    assert.equal(result.matches[0].id, 'research.unknown');
    assert.equal(result.matches[0].maturity, 'research');
    assert.match(result.note, /不表示该技术已经支持/);
  }
});

test('MCP routing locates both integration directions without enabling them for ordinary pages', () => {
  const catalog = JSON.parse(readFileSync(join(packageRoot, 'catalog', 'capabilities.json'), 'utf8'));
  for (const [query, expected] of [['外部MCP服务登记', 'ai.mcp-external'], ['向主AI提供前端MCP工具', 'ai.mcp-frontend']]) {
    const result = searchCapabilities(catalog, query, { limit: 3 });
    assert.equal(result.fallback, false);
    assert.ok(result.matches.some(item => item.id === expected), query);
  }
  for (const query of ['React 页面布局修改', 'Vue 表单错误状态', '多页面目标隔离']) {
    assert.ok(!searchCapabilities(catalog, query, { limit: 20 }).matches.some(item => item.id.startsWith('ai.mcp-')), query);
  }
});

test('search enforces explicit result limits and rejects invalid input', () => {
  const catalog = JSON.parse(readFileSync(join(packageRoot, 'catalog', 'capabilities.json'), 'utf8'));
  assert.equal(searchCapabilities(catalog, 'React Vue CSS 表单', { limit: 1 }).matches.length, 1);
  assert.throws(() => searchCapabilities(catalog, 'React', { limit: 0 }), /limit/);
  assert.throws(() => searchCapabilities(catalog, 'React', { limit: 21 }), /limit/);
  assert.throws(() => searchCapabilities(catalog, '  '), /query/);
});

test('search CLI works without repository dependencies', t => {
  const { root, catalog } = fixture(t);
  catalog.capabilities.push({ ...structuredClone(catalog.capabilities[0]), id: 'research.unknown', category: 'research', maturity: 'research', title: 'Research fallback', technologies: ['Official sources'] });
  writeCatalog(root, catalog);
  const result = spawnSync(process.execPath, [script, 'search', '--query', 'UnknownTechnology', '--limit', '1', '--root', root], { cwd: tmpdir(), encoding: 'utf8' });
  assert.equal(result.status, 0);
  assert.equal(JSON.parse(result.stdout).fallback, true);
  assert.equal(JSON.parse(result.stdout).matches[0].id, 'research.unknown');
});
