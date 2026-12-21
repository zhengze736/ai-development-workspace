import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const categories = new Map([
  ['workflow', '工作流运行与维护'],
  ['framework', '框架与运行形态'], ['components', '组件体系'], ['styling', '样式'],
  ['state', '状态'], ['data', '接口与数据'], ['routing', '路由与权限'],
  ['visualization', '图表、地图与三维'], ['quality', '验证与质量'],
  ['layout', '页面布局'], ['ai', '页内 AI 自定义'], ['research', '未知技术研究'],
]);
const maturities = new Map([['guided', '接入指导'], ['verified', '已有验证'], ['research', '需研究']]);
const ownFields = (value, fields) => Object.keys(value).every(key => fields.includes(key));
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 1200;
const texts = value => Array.isArray(value) && value.length > 0 && value.length <= 40 && value.every(text);
const identifier = /^[a-z][a-z0-9]*(?:[.-][a-z0-9]+)*$/;

function within(root, target) {
  const path = relative(root, target);
  return path === '' || (!isAbsolute(path) && path !== '..' && !path.startsWith(`..${process.platform === 'win32' ? '\\' : '/'}`));
}

/** Resolves only real files inside the selected workflow package, including symlink targets. */
export function resolveCatalogFile(root, path) {
  if (typeof path !== 'string' || !/^[A-Za-z0-9_./-]+$/.test(path) || path.startsWith('/') || path.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('文件引用必须是包内的规范相对路径');
  const base = realpathSync(root);
  const requested = resolve(base, ...path.split('/'));
  if (!within(base, requested)) throw new Error('文件引用越过工作流目录');
  const actual = realpathSync(requested);
  if (!within(base, actual)) throw new Error('文件引用通过链接越过工作流目录');
  if (!statSync(actual).isFile()) throw new Error('文件引用必须指向文件');
  return actual;
}

export function validateCatalog(catalog, root) {
  const errors = [];
  if (!object(catalog) || !ownFields(catalog, ['schemaVersion', 'capabilities']) || catalog.schemaVersion !== 1 || !Array.isArray(catalog.capabilities) || catalog.capabilities.length < 1 || catalog.capabilities.length > 200) return { valid: false, errors: ['catalog 必须包含 schemaVersion:1 和 1 至 200 项 capabilities'] };
  const ids = new Set();
  for (const [index, item] of catalog.capabilities.entries()) {
    const at = `capabilities[${index}]`;
    if (!object(item) || !ownFields(item, ['id', 'category', 'title', 'whenToUse', 'technologies', 'route', 'checks', 'maturity', 'evidence'])) { errors.push(`${at} 包含非法结构或未声明字段`); continue; }
    if (typeof item.id !== 'string' || item.id.length > 80 || !identifier.test(item.id)) errors.push(`${at}.id 格式无效`);
    if (ids.has(item.id)) errors.push(`重复能力 ID：${item.id}`);
    ids.add(item.id);
    if (!categories.has(item.category)) errors.push(`${at}.category 未登记`);
    if (!text(item.title) || !texts(item.whenToUse) || !texts(item.technologies) || !texts(item.checks)) errors.push(`${at} 标题、触发条件、技术或检查项无效`);
    if (!maturities.has(item.maturity)) errors.push(`${at}.maturity 无效`);
    if (typeof item.route !== 'string' || !item.route.startsWith('references/') || !item.route.endsWith('.md')) errors.push(`${at}.route 必须指向 references 下的 Markdown`);
    else {
      try { if (!readFileSync(resolveCatalogFile(root, item.route), 'utf8').trim()) errors.push(`${at}.route 为空`); }
      catch (error) { errors.push(`${at}.route 不可用：${error.message}`); }
    }
    if (!Array.isArray(item.evidence) || item.evidence.length > 20) { errors.push(`${at}.evidence 必须是数组`); continue; }
    let verifiedEvidence = false;
    for (const [number, evidence] of item.evidence.entries()) {
      if (!object(evidence) || !ownFields(evidence, ['kind', 'path', 'claim']) || !['source', 'validation', 'test', 'reference'].includes(evidence.kind) || !text(evidence.claim)) { errors.push(`${at}.evidence[${number}] 无效`); continue; }
      if (evidence.kind === 'validation' && (typeof evidence.path !== 'string' || !evidence.path.startsWith('docs/') || !evidence.path.endsWith('.md'))) errors.push(`${at} 验证证据必须是 docs 下的 Markdown`);
      if (evidence.kind === 'test' && (typeof evidence.path !== 'string' || !evidence.path.startsWith('tests/') || !/\.(mjs|js|ts)$/.test(evidence.path))) errors.push(`${at} 测试证据必须是 tests 下的测试文件`);
      try {
        const evidencePath = resolveCatalogFile(root, evidence.path);
        if (!statSync(evidencePath).size) throw new Error('证据文件为空');
        if (['validation', 'test'].includes(evidence.kind)) verifiedEvidence = true;
      } catch (error) { errors.push(`${at}.evidence[${number}] 不可用：${error.message}`); }
    }
    if (item.maturity === 'verified' && !verifiedEvidence) errors.push(`${at} 标记 verified 必须有已存在的验证或测试证据`);
  }
  try {
    if (!readFileSync(resolveCatalogFile(root, 'CHANGELOG.md'), 'utf8').trim()) errors.push('CHANGELOG.md 不能为空');
  } catch { errors.push('需要包内 CHANGELOG.md 记录能力变更'); }
  return { valid: errors.length === 0, errors };
}

function markdown(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\|/g, '\\|').replace(/`/g, '\\`').replace(/[\r\n]+/g, ' ');
}

export function renderCapabilities(catalog) {
  const sorted = [...catalog.capabilities].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const canonical = JSON.stringify({ schemaVersion: catalog.schemaVersion, capabilities: sorted });
  const hash = createHash('sha256').update(canonical).digest('hex');
  const totals = [...maturities.keys()].map(key => `${maturities.get(key)} ${sorted.filter(item => item.maturity === key).length} 项`).join('；');
  const lines = [
    '# 前端开发能力清单', '',
    '本清单由 `catalog/capabilities.json` 生成，用于按项目真实技术栈选择小范围参考资料。技术名称是识别线索，不是全局版本白名单，也不代表安装后已经在某个业务项目使用。', '',
    `共 ${sorted.length} 项：${totals}。`, '',
    '- **接入指导（guided）**：已提供识别、实现边界和验证路线，未声称真实业务项目已按所有技术完成验收。',
    '- **已有验证（verified）**：仅对证据声明的实现与验证范围成立，不能推广到其它版本和项目。',
    '- **需研究（research）**：先查项目实际版本的官方资料和维护者仓库，再判断能否实现；关键依据不可确认时阻塞相关部分。', '',
    '执行 `node scripts/catalog.mjs search --query "React 表单" --limit 5` 小范围定位，再读取必要参考资料；`validate` 校验，`generate` 更新本文件，`check` 检查目录与文档一致。新增或修改能力需同步目录项、参考资料、对应测试或验证证据以及 `CHANGELOG.md`。研发 build 可按项目规则用于验证；部署与发布不属于本工作流。', '',
  ];
  for (const [category, label] of categories) {
    const entries = sorted.filter(item => item.category === category);
    if (!entries.length) continue;
    lines.push(`## ${label}`, '', '| 能力 | 适用情况 | 技术线索 | 路由与成熟度 |', '| --- | --- | --- | --- |');
    for (const item of entries) lines.push(`| ${markdown(item.title)} | ${item.whenToUse.map(markdown).join('；')} | ${item.technologies.map(markdown).join('、')} | [${markdown(item.id)}](../${item.route}) · ${maturities.get(item.maturity)} |`);
    lines.push('');
    for (const item of entries) {
      lines.push(`### ${markdown(item.title)}：检查与证据`, '', `检查：${item.checks.map(markdown).join('；')}。`, '');
      if (!item.evidence.length) lines.push('验证范围：未登记实际执行证据，按指导或研究路线使用。', '');
      else {
        for (const evidence of item.evidence) lines.push(`- [${markdown(evidence.kind)}：${markdown(evidence.claim)}](../${evidence.path})`);
        lines.push('');
      }
    }
  }
  lines.push(`<!-- catalog-sha256:${hash} -->`, '');
  return lines.join('\n');
}

const normalized = value => value.toLowerCase().replace(/[^a-z0-9]/g, '');
export const excludesMotion = task => /(?:不(?:要|需要|用)?|无需|禁用|关闭|避免)(?:再)?(?:做|增加|新增|添加|使用|加)?\s*(?:动画|动效|过渡效果)|no animations?|without animation/i.test(task);
function latinTokens(value) {
  return (value.match(/[a-z][a-z0-9.+/-]*(?:\s+[0-9]+)?/gi) ?? []).map(normalized);
}

/** Keyword location only: project evidence still determines the real route and version. */
export function searchCapabilities(catalog, query, { limit = 5 } = {}) {
  if (typeof query !== 'string' || !query.trim() || query.length > 400) throw new Error('query 需要 1 至 400 个字符');
  if (!Number.isInteger(limit) || limit < 1 || limit > 20) throw new Error('limit 必须是 1 至 20 的整数');
  const withoutUnits = query.replace(/\d+(?:\.\d+)?\s*(?:px|rem|em|vh|vw|ms|fr|pt|s|kb|mb)\b/gi, ' ').replace(/\+(?=[a-z])/gi, ' ');
  const latin = [...new Set(latinTokens(withoutUnits).flatMap(token => [token, token.replace(/[0-9]+$/, '')]).filter(Boolean))];
  const han = [...new Set((query.match(/[\p{Script=Han}]{2,}/gu) ?? []).flatMap(segment => [segment, ...Array.from({ length: segment.length - 1 }, (_, index) => segment.slice(index, index + 2))]))].slice(0, 60);
  const aiRequest = /语音|自定义|AI(?:页面|组件|配置)|页内AI|大模型.*(?:页面|组件)|customiz|speech/i.test(query);
  const platformRequest = /taro|uni[- ]?app|小程序|多端/i.test(query);
  const mcpRequest = /\bmcp\b|modelcontextprotocol/i.test(query);
  const native = /react[ -]?native|\bexpo\b|原生移动/i.test(query);
  const knownTokens = new Set();
  const priorities = new Map([
    ['components.table', /表格|列表|导出按钮|分页|行选择|数据表|\b(?:table|datagrid|pagination)\b/i],
    ['components.form', /表单|输入框|表单验证|校验规则|下拉框|选择器|登录页|\bform\b/i],
    ['visualization.charts', /趋势图|折线图|柱状图|饼图|散点图|雷达图|仪表盘/i],
    ['visualization.maps', /地图|地理信息|gis\b|mapbox|leaflet/i],
    ['components.visual-kit', /公共组件库|可视化组件|指标卡|公共物料|widgets-(?:vue|react)/i],
    ['layout.motion', /过渡动画|动效|动画|过渡效果|flip|gsap|animation/i],
    ['layout.handoff', /设计交接|设计稿|效果图|设计还原|UI交付|figma/i],
    ['styling.theme', /主题|换肤|暗色|深色模式|设计变量|design tokens?/i],
  ]);
  const ranked = catalog.capabilities.filter(item => item.id !== 'research.unknown')
    .filter(item => item.id !== 'framework.native' || native || query === item.id)
    .filter(item => item.id !== 'framework.micro' || /主应用|微前端|子应用|多包|monorepo|workspace|qiankun|federation|\bnx\b|framework\.micro/i.test(query))
    .filter(item => item.id !== 'quality.seo' || /seo|元数据|索引|搜索引擎|摘要|canonical|收录/i.test(query))
    .filter(item => item.id !== 'framework.vue2' || !/vue\s*3/i.test(query))
    .filter(item => item.id !== 'framework.vue3' || !/vue\s*2/i.test(query))
    .filter(item => item.id !== 'layout.motion' || (!excludesMotion(query) && (priorities.get(item.id).test(query) || /缩放|过渡|打断|中断|减少动态/.test(query))))
    .filter(item => item.id !== 'ai.runtime-sdk' || aiRequest || query.trim().toLowerCase() === item.id)
    .filter(item => !['ai.mcp-external', 'ai.mcp-frontend'].includes(item.id) || mcpRequest || query.trim().toLowerCase() === item.id)
    .filter(item => !['framework.taro', 'framework.uniapp'].includes(item.id) || platformRequest || query.trim().toLowerCase() === item.id)
    .map(item => {
    const primary = new Set([...latinTokens(item.title), ...item.id.split(/[.-]/g).map(normalized), normalized(item.id)]);
    const tokens = new Set([...item.technologies.flatMap(latinTokens), ...item.whenToUse.flatMap(latinTokens), ...primary]);
    for (const token of [...tokens]) if (/^vue[23]$/.test(token)) tokens.add('vue');
    for (const token of [...primary]) if (/^vue[23]$/.test(token)) primary.add('vue');
    for (const token of tokens) knownTokens.add(token);
    const latinHits = latin.filter(token => tokens.has(token)).length;
    const title = item.title.toLowerCase();
    const triggers = item.whenToUse.join(' ').toLowerCase();
    const technologies = item.technologies.join(' ').toLowerCase();
    const score = latinHits * 2 + latin.filter(token => primary.has(token)).length * 10
      + (item.category === 'framework' && latin.some(token => primary.has(token)) ? 12 : 0)
      + han.reduce((sum, token) => sum + (title.includes(token) ? 5 : 0) + (triggers.includes(token) ? 4 : 0) + (technologies.includes(token) ? 2 : 0), 0)
      + (priorities.get(item.id)?.test(query) ? 10 : 0)
      + (item.id === 'ai.runtime-sdk' && aiRequest ? 35 : 0)
      + (['framework.taro', 'framework.uniapp'].includes(item.id) && platformRequest ? 8 : 0);
    return { item, latinHits, score };
  }).sort((a, b) => b.score - a.score || (a.item.id < b.item.id ? -1 : 1));
  const strong = ranked.filter(entry => entry.score > 0);
  const unrecognized = latin.filter(token => !knownTokens.has(token) && !knownTokens.has(token.replace(/[0-9]+$/, '')));
  const explicitGap = /(?:未知|陌生|未覆盖|未登记)(?:技术|框架|库|能力|插件|组件)|不在目录/.test(query);
  const unknownOnly = latin.length > 0 && !ranked.some(entry => entry.latinHits > 0);
  const fallback = !strong.length || explicitGap || unknownOnly;
  const matches = strong.slice(0, limit).map(entry => entry.item);
  if (fallback || unrecognized.length) {
    const research = catalog.capabilities.find(item => item.id === 'research.unknown');
    if (research && fallback) matches.unshift(research);
    else if (research && limit > 1) matches.splice(Math.min(limit - 1, matches.length), 0, research);
  }
  matches.length = Math.min(limit, matches.length);
  return {
    matches: matches.map(item => ({ id: item.id, title: item.title, route: item.route, maturity: item.maturity, checks: item.checks.slice(0, 3) })),
    fallback,
    note: fallback ? '未定位到已登记技术路线，推荐先研究官方资料与维护者仓库；这不表示该技术已经支持。' : '关键词只用于定位参考资料；技术使用、版本与业务语义仍需项目证据确认。',
  };
}

function outputFile(root, create) {
  const base = realpathSync(root);
  const directory = resolve(base, 'docs');
  if (!existsSync(directory)) {
    if (!create) return resolve(directory, 'CAPABILITIES.md');
    mkdirSync(directory, { recursive: true });
  }
  if (!within(base, realpathSync(directory))) throw new Error('输出目录越过工作流包');
  const output = resolve(directory, 'CAPABILITIES.md');
  let entry;
  try { entry = lstatSync(output); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (entry && !within(base, realpathSync(output))) throw new Error('输出文件通过链接越过工作流包');
  return output;
}

export function runCatalogCommand(command, root, options = {}) {
  try {
    if (!['validate', 'generate', 'check', 'search'].includes(command)) return { ok: false, errors: ['用法：catalog.mjs validate|generate|check [--root <目录>] | search --query <关键词> [--limit 5] [--root <目录>]'] };
    const catalogPath = resolveCatalogFile(root, 'catalog/capabilities.json');
    if (statSync(catalogPath).size > 2 * 1024 * 1024) throw new Error('目录文件超过大小限制');
    const catalog = JSON.parse(readFileSync(catalogPath, 'utf8'));
    const checked = validateCatalog(catalog, root);
    if (!checked.valid) return { ok: false, errors: checked.errors };
    if (command === 'search') return { ok: true, errors: [], output: JSON.stringify(searchCapabilities(catalog, options.query, { limit: options.limit ?? 5 }), null, 2) };
    if (command === 'validate') return { ok: true, errors: [], output: `目录校验通过：${catalog.capabilities.length} 项` };
    const content = renderCapabilities(catalog);
    const target = outputFile(root, command === 'generate');
    if (command === 'generate') { writeFileSync(target, content, 'utf8'); return { ok: true, errors: [], output: '已生成 docs/CAPABILITIES.md' }; }
    if (!existsSync(target) || readFileSync(target, 'utf8') !== content) return { ok: false, errors: ['docs/CAPABILITIES.md 与目录不同步，请执行 generate 并审核变更'] };
    return { ok: true, errors: [], output: '能力目录与文档一致' };
  } catch (error) { return { ok: false, errors: [error.message] }; }
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  let result;
  try {
    const [command, ...args] = process.argv.slice(2);
    const options = {};
    for (let index = 0; index < args.length; index += 2) {
      const key = args[index];
      if (!['--root', '--query', '--limit'].includes(key) || options[key] !== undefined || !args[index + 1] || args[index + 1].startsWith('--')) throw new Error('参数需要明确的 --root/--query/--limit 值');
      options[key] = args[index + 1];
    }
    if (command !== 'search' && (options['--query'] !== undefined || options['--limit'] !== undefined)) throw new Error('query 与 limit 只用于 search');
    const root = options['--root'] ? resolve(options['--root']) : resolve(dirname(fileURLToPath(import.meta.url)), '..');
    result = runCatalogCommand(command, root, { query: options['--query'], limit: options['--limit'] === undefined ? undefined : Number(options['--limit']) });
  } catch (error) { result = { ok: false, errors: [error.message] }; }
  if (result.ok) console.log(result.output);
  else console.error(result.errors.slice(0, 30).join('\n'));
  process.exitCode = result.ok ? 0 : 1;
}
