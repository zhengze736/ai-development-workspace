import { createHash } from 'node:crypto';
import { createReadStream, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { excludesMotion, resolveCatalogFile } from './catalog.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const signals = new Set(['frontend', 'visible-ui', 'new-page', 'animation', 'animation-react', 'animation-framework', 'timeline', 'scroll', 'gsap-plugin', 'animation-performance', 'gsap-utils', 'figma-read', 'figma-write', 'figma-create', 'figma-motion', 'browser-check', 'refactor']);
const skillName = /^[a-z][a-z0-9-]{0,70}$/;
const text = value => typeof value === 'string' && value.trim() && value.length <= 1200;
const digest = value => createHash('sha256').update(value).digest('hex');
const within = (root, path) => { const item = relative(root, path); return item === '' || (!isAbsolute(item) && item !== '..' && !item.startsWith(`..${sep}`)); };
const protectedPath = path => path.split(/[\\/]/).some(part => /^(sessions|history(?:\.jsonl)?|secrets?|credentials?(?:\.json)?|auth\.json|logs?|node_modules|\.git|\.codegraph|memories|\.env(?:\..*)?)$/i.test(part));

function jsonFile(path) {
  if (protectedPath(path) || !statSync(path).isFile() || statSync(path).size > 128 * 1024) throw new Error('JSON 输入必须是明确的小型任务或声明文件，不能读取敏感目录');
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function validateSkillManifest(manifest) {
  const errors = [];
  if (!manifest || manifest.schemaVersion !== 1 || !Array.isArray(manifest.integrations) || !manifest.integrations.length || manifest.integrations.length > 50) return { valid: false, errors: ['需要 schemaVersion:1 和有界 integrations'] };
  const names = new Set(); const ids = new Set();
  for (const item of manifest.integrations) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) { errors.push('Skill 条目必须是对象'); continue; }
    if (typeof item.name !== 'string' || typeof item.id !== 'string' || !skillName.test(item.name) || !skillName.test(item.id) || ids.has(item.id) || names.has(item.name)) errors.push('Skill 名称/ID 无效或重复');
    ids.add(item?.id); names.add(item?.name);
    if (!['primary', 'fallback', 'specialist'].includes(item?.role) || !text(item?.reason) || !Array.isArray(item?.signals) || !item.signals.length || item.signals.some(signal => !signals.has(signal))) errors.push(`${item?.name}: 角色、原因或触发条件无效`);
    if (item?.mergedInto !== undefined && item.mergedInto !== manifest.primary) errors.push('旧流程只能指向已声明主流程');
    if (item?.mandatory !== undefined && typeof item.mandatory !== 'boolean') errors.push('mandatory 需要 boolean');
  }
  if (!names.has(manifest.primary) || manifest.integrations.find(item => item?.name === manifest.primary)?.role !== 'primary' || manifest.integrations.filter(item => item?.role === 'primary').length !== 1) errors.push('需要一个实际登记的主流程');
  for (const item of manifest.integrations) if (item?.fallbackFor && !names.has(item.fallbackFor)) errors.push(`回退目标未登记：${item.fallbackFor}`);
  for (const kind of ['project', 'user']) if (!Array.isArray(manifest.defaultRoots?.[kind]) || manifest.defaultRoots[kind].some(path => !['.agents/skills', '.codex/skills', '.codex/Skills'].includes(path))) errors.push('默认发现根只允许项目/用户标准 skills 目录');
  if (manifest.policy?.backendOnly !== 'skip-frontend' || manifest.policy?.unknownProjectSkills !== 'manual-review' || manifest.policy?.existenceMeansApplied !== false || !text(manifest.policy?.projectRules)) errors.push('必须保留后端排除、未知入口复核和存在不等于已用的策略');
  if (!Array.isArray(manifest.sourceNotes) || !manifest.sourceNotes.every(text)) errors.push('sourceNotes 无效');
  return { valid: errors.length === 0, errors };
}

function loadManifest(root) {
  const manifest = jsonFile(resolveCatalogFile(root, 'catalog/skill-integrations.json'));
  const checked = validateSkillManifest(manifest);
  if (!checked.valid) throw new Error(checked.errors.join('; '));
  return manifest;
}

function classify(task, kind, framework) {
  if (!['auto', 'frontend', 'backend-only'].includes(kind)) throw new Error('kind 需要 auto/frontend/backend-only');
  const excludesFrontend = /不(?:做|开发|修改|处理|调整)前端|不涉及前端|无前端改动|no frontend|without frontend/i.test(task);
  const backendOnly = /backend[- ]only|纯后端|仅(?:开发|实现|维护)?后端(?!接口.{0,6}(?:沿用|不变|保持))|只(?:改|做|处理|开发|实现|编写|维护)后端|仅数据库|纯数据库/i.test(task);
  if (kind === 'backend-only' || excludesFrontend || backendOnly) return { kind: 'backend-only', signals: new Set() };
  const pageOrControl = /页面|网页|首页|登录页|详情页|落地页|工作台|看板|仪表盘|可视化|大屏|列表|表格|分页|表单|组件|按钮|弹窗|弹框|抽屉|对话框|导航栏|侧边栏|菜单栏|选项卡|标签页|输入框|下拉框|选择器|筛选器|文件上传|编辑器|播放器|轮播图|卡片|表头|树形控件/;
  const appearance = /样式|布局|交互稿|设计稿|主题|动效|动画|响应式|可访问性|前端界面|图表|趋势图|折线图|柱状图|饼图|散点图|指标卡|地图|热力图|雷达图|三维场景/;
  const visibleUI = pageOrControl.test(task) || appearance.test(task) || /UI\b|css|dashboard|\b(?:table|form|dialog|modal|button|pagination|chart|dropdown|sidebar|datepicker|echarts|mapbox|leaflet|three\.js|tailwind|landing page)\b/i.test(task);
  const frontend = kind === 'frontend' || visibleUI || /前端|浏览器|react|vue|svelte|angular|astro|next\.js|nuxt|html|figma|gsap|playwright|webapp-testing|小程序|uni-app|\b(?:solidjs|preact|qwik|taro|remix|lit|expo|web components|frontend)\b/i.test(task);
  if (!frontend) return { kind: 'undetermined', signals: new Set() };
  const active = new Set(['frontend']);
  if (visibleUI) active.add('visible-ui');
  if (/新建页面|新页面|搭建页面|视觉重构|落地页|landing|new page|redesign/i.test(task)) active.add('new-page');
  const noGsap = /(?:不(?:要|允许)?|禁止|无需|避免|别)(?:再)?(?:使用|引入|新增|采用|用|装)?\s*gsap|(?:no|without|avoid|do not use|don't use)\s+gsap/i.test(task);
  const noMotion = excludesMotion(task);
  const existingGsap = /(?:现有|已有|维护|清理|移除|去掉).{0,16}gsap|gsap.{0,16}(?:维护|清理|移除)/i.test(task);
  const animation = /动画|动效|animate|animation|gsap|tween|scrolltrigger|视差|parallax/i.test(task) && !noGsap && !(noMotion && !existingGsap) && !/framer[- ]motion|lottie|anime\.js|纯\s*css\s*动画|仅\s*css\s*动画/i.test(task);
  if (animation) {
    active.add('animation');
    const platform = framework || (/\b(?:react|next)\b/i.test(task) ? 'react' : /vue|nuxt/i.test(task) ? 'vue' : /svelte/i.test(task) ? 'svelte' : '');
    if (/^(react|next|remix)$/i.test(platform)) active.add('animation-react');
    else if (/vue|nuxt|svelte/i.test(platform)) active.add('animation-framework');
    if (/时间线|顺序动画|动画编排|timeline/i.test(task)) active.add('timeline');
    if (/滚动驱动|滚动动画|视差|parallax|scrolltrigger|scroll[- ]linked/i.test(task)) active.add('scroll');
    if (/gsap.*插件|ScrollSmoother|ScrollToPlugin|SplitText|Draggable|DrawSVG|\bFlip\b/i.test(task)) active.add('gsap-plugin');
    if (/动画性能|卡顿|帧率|jank|\bfps\b/i.test(task)) active.add('animation-performance');
  }
  if (!noGsap && /gsap\.utils|gsap utils/i.test(task)) active.add('gsap-utils');
  if (/figma/i.test(task)) {
    const writing = /写入|推送|更新.*figma|在.*figma.*创建|create.*figma|push.*figma|write.*figma/i.test(task);
    active.add(writing ? 'figma-write' : 'figma-read');
    if (/新.*(?:figma|figjam|slides).*文件|(?:figma|figjam|slides).*新.*文件|create.*(?:file|deck)|新建文件/i.test(task)) active.add('figma-create');
    if (!noMotion && /动画|动效|motion|animation/i.test(task)) active.add('figma-motion');
  }
  if (/浏览器(?:验证|测试|检查|验收)|页面验证|浏览器截图|playwright|webapp-testing|browser[- ]qa|console.*network/i.test(task)) active.add('browser-check');
  if (/简化|提高可读性|重构|refactor|simplify|clean up code/i.test(task) && !/不(?:要)?(?:做)?(?:无关)?重构|不简化|无需重构|no refactor|without refactor/i.test(task)) active.add('refactor');
  return { kind: 'frontend', signals: active };
}

function discoveryRoots(manifest, { home, projectRoot, skillRoots }) {
  const owners = [projectRoot && { base: realpathSync(projectRoot), source: 'project' }, { base: realpathSync(home), source: 'user' }].filter(Boolean);
  const candidates = owners.flatMap(owner => manifest.defaultRoots[owner.source].map(path => ({ ...owner, path: resolve(owner.base, path) })));
  for (const path of skillRoots) {
    const absolute = resolve(path);
    const owner = owners.find(owner => within(owner.base, absolute));
    if (!owner || protectedPath(absolute)) throw new Error('配置的 Skills 根必须在明确项目或用户目录内，且不能进入敏感目录');
    candidates.push({ ...owner, path: absolute });
  }
  const roots = []; const seen = new Set();
  for (const candidate of candidates.sort((a, b) => (a.source === 'project' ? 0 : 1) - (b.source === 'project' ? 0 : 1))) {
    if (!existsSync(candidate.path)) continue;
    const actual = realpathSync(candidate.path);
    const problem = !within(candidate.base, actual) || protectedPath(actual) ? 'SKILL_ROOT_ESCAPE' : !statSync(actual).isDirectory() ? 'SKILL_ROOT_NOT_DIRECTORY' : null;
    const key = process.platform === 'win32' ? actual.toLowerCase() : actual;
    if (seen.has(key)) continue;
    seen.add(key); roots.push({ ...candidate, path: actual, problem });
  }
  return roots;
}

async function fingerprintSkill(path, expectedName) {
  const info = statSync(path);
  if (!info.isFile() || info.size > 512 * 1024) throw new Error('SKILL_FILE_INVALID');
  const hash = createHash('sha256'); let header = Buffer.alloc(0);
  for await (const chunk of createReadStream(path)) { hash.update(chunk); if (header.length < 8192) header = Buffer.concat([header, chunk.subarray(0, 8192 - header.length)]); }
  const after = statSync(path);
  if (info.size !== after.size || info.mtimeMs !== after.mtimeMs) throw new Error('SKILL_CHANGED_DURING_READ');
  const frontmatter = header.toString('utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const name = frontmatter?.[1].match(/^name:\s*["']?([a-z][a-z0-9-]*)["']?\s*$/m)?.[1];
  if (name !== expectedName) throw new Error('SKILL_NAME_MISMATCH');
  return hash.digest('hex');
}

async function discover(name, roots) {
  const problems = [];
  for (const root of roots) {
    if (root.problem) { problems.push({ code: root.problem, path: root.path }); continue; }
    const candidate = resolve(root.path, name, 'SKILL.md');
    let entry;
    try { entry = lstatSync(candidate); } catch (error) { if (error.code === 'ENOENT') continue; problems.push({ code: 'SKILL_UNREADABLE', path: candidate }); continue; }
    try {
      const path = resolveCatalogFile(root.path, `${name}/SKILL.md`);
      if (protectedPath(path)) throw new Error('SKILL_PROTECTED_PATH');
      const sha256 = await fingerprintSkill(path, name);
      return { name, status: 'available', path, sha256, source: root.source, problems };
    } catch (error) { problems.push({ code: entry.isSymbolicLink() ? 'SKILL_LINK_ESCAPE_OR_INVALID' : error.message, path: candidate }); }
  }
  return { name, status: 'missing', path: null, sha256: null, source: null, problems };
}

function attest(selected, attestations) {
  if (!Array.isArray(attestations) || attestations.length > 30) throw new Error('attestations 必须是有界数组');
  const seen = new Set();
  return attestations.map(item => {
    const selection = selected.find(entry => entry.name === item?.name);
    if (!selection || seen.has(item.name) || resolve(item.path || '') !== selection.path || item.sha256 !== selection.sha256 || !text(item.summary) || (item.evidenceIds !== undefined && (!Array.isArray(item.evidenceIds) || item.evidenceIds.length > 20 || item.evidenceIds.some(id => !text(id))))) throw new Error('使用声明必须对应当前已选择的路径/hash，并记录真实应用说明');
    seen.add(item.name);
    return { name: item.name, path: selection.path, sha256: selection.sha256, status: 'agent-attested', automaticExecution: false, summary: item.summary, evidenceIds: item.evidenceIds || [] };
  });
}

export async function routeSkills({ task, kind = 'auto', projectRoot, home = homedir(), framework = '', skillRoots = [], requestedSkills = [], attestations = [], workflowRoot = ROOT } = {}) {
  if (typeof task !== 'string' || !task.trim() || task.length > 16000 || typeof framework !== 'string' || framework.length > 80 || !Array.isArray(skillRoots) || skillRoots.length > 12 || !Array.isArray(requestedSkills) || requestedSkills.length > 30) throw new Error('任务与路由参数无效');
  const manifest = loadManifest(workflowRoot);
  const requested = [...new Set([...requestedSkills, ...(task.match(/\$[a-z][a-z0-9:-]*/gi) || []).map(name => name.slice(1))].map(name => String(name).replace(/^figma:/, '').toLowerCase()))];
  const allowed = new Map(manifest.integrations.map(item => [item.name, item]));
  const unknownRequested = requested.filter(name => !allowed.has(name));
  const classification = classify(task, kind, framework);
  const output = { schemaVersion: 1, manifestHash: digest(JSON.stringify(manifest)), taskKind: classification.kind, discovered: [], selected: [], applied: [], fallbacks: [], unknownRequested, projectRules: [], notes: ['仅检查明确允许名称的 SKILL.md，不扫描 Skills 全目录，不读取历史、密钥或缓存全集。', 'discovered 是文件发现，selected 是路由建议；applied 仅为执行者声明，不是自动执行证明。', manifest.policy.projectRules] };
  if (classification.kind !== 'frontend') { output.notes.push(classification.kind === 'backend-only' ? '纯后端任务不触发前端 Skills。' : '没有明确前端信号；需先确认项目范围，不预加载前端 Skills。'); return output; }
  const roots = discoveryRoots(manifest, { home: resolve(home), projectRoot: projectRoot ? resolve(projectRoot) : undefined, skillRoots });
  if (projectRoot) {
    const root = realpathSync(projectRoot);
    for (const name of ['AGENTS.md', 'AGENTS.override.md']) if (existsSync(resolve(root, name))) {
      try { const path = resolveCatalogFile(root, name); if (statSync(path).size > 256 * 1024) throw new Error('RULE_SIZE_LIMIT'); output.projectRules.push({ path, sha256: digest(readFileSync(path)) }); }
      catch { output.notes.push(`项目 ${name} 无法安全读取，执行前需确认规则来源。`); }
    }
  }
  const found = new Map();
  const lookup = async name => { if (!found.has(name)) { const item = await discover(name, roots); found.set(name, item); output.discovered.push(item); } return found.get(name); };
  const select = async (entry, fallback = false, explicit = false) => {
    const discovered = await lookup(entry.name);
    if (discovered.status !== 'available') { output.fallbacks.push({ name: entry.name, reason: '明确根目录中未发现有效入口；不代表整台机器没有此 Skill。', route: entry.mandatory ? 'references/research.md' : 'references/skill-routing.md', mandatory: Boolean(entry.mandatory) }); return false; }
    if (!output.selected.some(item => item.name === entry.name)) output.selected.push({ name: entry.name, path: discovered.path, sha256: discovered.sha256, source: discovered.source, role: entry.role, reason: explicit ? `用户或调用方明确点名：${entry.reason}` : entry.reason, fallback });
    return true;
  };
  const main = allowed.get(manifest.primary);
  const primaryAvailable = await select(main);
  if (!primaryAvailable) {
    for (const entry of manifest.integrations.filter(item => item.role === 'fallback' && item.signals.some(signal => classification.signals.has(signal)))) await select(entry, true);
    if (found.get('front-public-skills')?.status !== 'available') output.notes.push('主流程和旧基础入口均缺失，使用本包按需参考；不能声称已经应用缺失 Skill。');
  }
  for (const entry of manifest.integrations.filter(item => item.role === 'specialist' && item.signals.some(signal => classification.signals.has(signal)))) {
    if (entry.fallbackFor && (await lookup(entry.fallbackFor)).status === 'available' && !requested.includes(entry.name)) continue;
    await select(entry, Boolean(entry.fallbackFor));
  }
  for (const name of requested.filter(name => allowed.has(name))) await select(allowed.get(name), !primaryAvailable, true);
  if (unknownRequested.length) output.notes.push('未登记的项目自定义 Skill 不被探测或执行；项目规则/用户授权后由 Agent 单独核对，不根据文件存在盲目运行。');
  if (primaryAvailable) output.notes.push('FEDS 已融合旧三流程；除明确点名外不重复选择旧三入口。');
  output.applied = attest(output.selected, attestations);
  return output;
}

const escape = value => String(value).replace(/\|/g, '\\|').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/[\r\n]+/g, ' ');
export function renderSkillDocument(manifest) {
  const hash = digest(JSON.stringify(manifest));
  return [
    '# 前端 Skills 融合与按需路由', '',
    '此文档由 `catalog/skill-integrations.json` 生成。它列出路由允许的入口与条件，不是本机安装列表，也不表示这些 Skills 已经在某个任务实际使用。', '',
    ...manifest.sourceNotes.map(note => `- ${escape(note)}`), '',
    '## 路由规则', '',
    '- FEDS 是前端主流程。旧三技能作为缺失时的回退或用户明确专项点名使用，不自动重复加载。',
    '- GSAP、Figma、单一浏览器专项和代码简化仅在相应任务信号出现时选用。普通 CSS 不增加 GSAP，纯后端不触发前端流程。',
    '- 项目与用户 Skills 根可配置。插件根由调用环境明确提供，不遍历插件版本 cache、不扫描未知项目 Skills。',
    '- 当前用户指令及适用项目规则优先；生成的选择结果不构成执行授权。', '',
    '| 入口 | 角色 | 信号 | 选择理由 |', '| --- | --- | --- | --- |',
    ...manifest.integrations.map(item => `| ${escape(item.name)} | ${escape(item.role)} | ${item.signals.map(escape).join('、')} | ${escape(item.reason)} |`), '',
    '## 状态与接入', '',
    '`discovered` 记录 available/missing、路径、文件 hash 与来源；`selected` 记录推荐入口和原因；`applied` 默认空，只能在执行者真实读取并应用后作 agent-attested 声明。文件存在、已选中、已安装均不等于已使用。', '',
    'CLI：`node scripts/skills.mjs route --task "React 普通表单" --project PROJECT_ROOT`。`generate/check` 维护本文与 manifest 一致。具体参数、插件根与任务结果接入见 [路由说明](../references/skill-routing.md)。', '',
    `<!-- skill-integrations-sha256:${hash} -->`, '',
  ].join('\n');
}

export function runSkillDocument(command, workflowRoot = ROOT) {
  if (!['generate', 'check'].includes(command)) throw new Error('文档命令需要 generate/check');
  const root = realpathSync(workflowRoot); const manifest = loadManifest(root); const content = renderSkillDocument(manifest);
  const directory = resolve(root, 'docs');
  if (!existsSync(directory)) { if (command === 'check') return { ok: false, message: 'SKILLS.md 尚未生成' }; mkdirSync(directory); }
  if (!within(root, realpathSync(directory))) throw new Error('生成目录越过工作流包');
  const path = resolve(directory, 'SKILLS.md');
  let entry; try { entry = lstatSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (entry) resolveCatalogFile(root, 'docs/SKILLS.md');
  if (command === 'generate') { writeFileSync(path, content, 'utf8'); return { ok: true, message: '已生成 docs/SKILLS.md' }; }
  return { ok: Boolean(entry && readFileSync(path, 'utf8') === content), message: entry && readFileSync(path, 'utf8') === content ? 'Skills manifest 与文档一致' : 'SKILLS.md 与 manifest 不同步，请 generate 并审核' };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [command, ...argv] = process.argv.slice(2); const options = {}; const repeated = { '--skills-root': [], '--requested': [] };
    const keys = ['--task', '--kind', '--project', '--home', '--framework', '--attest-file', '--root', ...Object.keys(repeated)];
    for (let index = 0; index < argv.length; index += 2) {
      const key = argv[index]; const value = argv[index + 1];
      if (!keys.includes(key) || !value || value.startsWith('--') || (options[key] !== undefined && !Object.hasOwn(repeated, key))) throw new Error('参数需要明确的已登记选项和值');
      if (Object.hasOwn(repeated, key)) repeated[key].push(value); else options[key] = value;
    }
    const workflowRoot = options['--root'] ? resolve(options['--root']) : ROOT;
    if (command === 'route') console.log(JSON.stringify(await routeSkills({ task: options['--task'], kind: options['--kind'] || 'auto', projectRoot: options['--project'], home: options['--home'] || homedir(), framework: options['--framework'] || '', skillRoots: repeated['--skills-root'], requestedSkills: repeated['--requested'], attestations: options['--attest-file'] ? jsonFile(resolve(options['--attest-file'])) : [], workflowRoot }), null, 2));
    else { const result = runSkillDocument(command, workflowRoot); console.log(JSON.stringify(result)); process.exitCode = result.ok ? 0 : 1; }
  } catch (error) { console.error(JSON.stringify({ ok: false, error: error.message })); process.exitCode = 1; }
}
