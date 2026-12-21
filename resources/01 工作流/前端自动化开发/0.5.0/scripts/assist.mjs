#!/usr/bin/env node
// Local, read-only entry for a coding agent. Only emit component paths and script names.
import { readdir, lstat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readJson, checkedProjectPath, exists, keys, strings, fail } from './lib/common.mjs';
import { probeProject } from './lib/project.mjs';
import { taskContract } from './lib/contracts.mjs';
import { excludesMotion, searchCapabilities } from './catalog.mjs';
import { routeSkills } from './skills.mjs';
import { compatibility } from '../assets/customizer-sdk/use.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const sdk = join(root, 'assets/customizer-sdk');
const shared = /^(?:@visual-customizer\/|@mui\/|@ant-design\/|@arco-design\/|@radix-ui\/|@headlessui\/|@tanstack\/|@chakra-ui\/|@angular\/material|@tarojs\/|@dcloudio\/|antd$|element-(?:plus|ui)$|ant-design-vue$|vant$|vuetify$|naive-ui$|quasar$|primevue$|primereact$|echarts$|highcharts$|chart\.js$|ag-grid|tailwindcss$|bootstrap$|sass$|gsap$|motion$|framer-motion$|three$|leaflet$|mapbox-gl$|d3$|pinia$|vuex$|recoil$|redux$|zustand$|axios$|playwright$|@playwright\/test$|vitest$|jest$)/;
const taskChecks = [
  [/搜索|筛选|查询|search|filter/i, '检查输入、清空、空结果和快速连续查询时旧响应不能覆盖最新结果'],
  [/分页|翻页|pagination/i, '检查页码、每页条数、最后一页，以及筛选变化后的页号'],
  [/导出|下载|export|download/i, '按权限和选定范围检查下载结果、文件字段和失败反馈'],
  [/布局|页面|视口|样式|表格|列表|表单|弹窗|展示|图表|大屏|看板|按钮|dashboard|form|table|chart/i, '在真实浏览器核对主要交互、窄屏或目标画布及键盘焦点'],
  [/接口|请求|api\b|fetch|axios/i, '验证真实字段映射、取消和错误恢复，注明使用的环境'],
  [/语音|录音|MCP|WebSocket|实时消息|智能体|\bUE\b/i, '核对连接、完成事件、取消迟到和重复操作，分开记录模拟、真实服务及实机结果'],
  [/路由|菜单|权限|登录|鉴权/i, '检查允许与拒绝路径、直达与刷新，业务权限以真实配置为准'],
];

function matchesTerm(name, term) {
  return /^[a-z]+$/i.test(term)
    ? name.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z]+/).includes(term)
    : name.includes(term);
}

// Search a few conventional component roots. Do not read file bodies, private caches or linked trees.
async function projectHints(project) {
  const source = '.frontend-workflow/project.json';
  if (!await exists(join(project, source))) return { componentDirs: [], designFiles: [], referenceFiles: [] };
  const file = await checkedProjectPath(project, source, {}, false);
  const hints = await readJson(file.path, 32768);
  const fields = ['componentDirs', 'designFiles', 'referenceFiles'];
  keys(hints, ['schemaVersion', ...fields], 'project profile');
  fail(hints.schemaVersion !== 1, 'PROFILE_VERSION', '项目说明需要 schemaVersion 1。');
  const result = { source };
  for (const field of fields) {
    result[field] = [];
    for (const item of strings(hints[field] ?? [], field, 12)) {
      const checked = await checkedProjectPath(project, item, {}, false);
      const hit = await lstat(checked.path).catch(() => null);
      fail(!hit || !(field === 'componentDirs' ? hit.isDirectory() : hit.isFile()), 'PROFILE_PATH', '请核对项目说明中的文件和目录。');
      result[field].push(checked.relative);
    }
  }
  return result;
}

async function findLocalComponents(project, widgets, task, additional) {
  const folders = [...new Set([...additional, 'src/components', 'src/widgets', 'src/shared', 'components', 'app/components', 'src/ui', 'src/views', 'src/pages'])];
  const terms = [...new Set(widgets.flatMap(item => [...item.terms, item.name.toLowerCase()]))];
  const results = [];
  let visits = 0;
  for (const folder of folders) {
    if (visits >= 400 || results.length >= 16) break;
    const path = join(project, folder);
    const stat = await lstat(path).catch(() => null);
    if (!stat?.isDirectory() || stat.isSymbolicLink()) continue;
    await checkedProjectPath(project, folder, {}, false);
    const entries = await readdir(path, { withFileTypes: true });
    for (const entry of entries) {
      if (++visits > 400 || results.length >= 16) break;
      if (entry.name.startsWith('.') || entry.isSymbolicLink() || /^(node_modules|dist|coverage|secrets?|credentials?|logs?)$/i.test(entry.name)) continue;
      if (entry.isDirectory()) {
        const nested = folder + '/' + entry.name;
        if (folder.split('/').length < 4 && folders.length < 40 && !folders.includes(nested)) folders.push(nested);
        continue;
      }
      if (!entry.isFile() || !/\.(?:[cm]?[jt]sx?|vue|svelte|astro)$/i.test(entry.name)) continue;
      const file = folder + '/' + entry.name;
      const stem = entry.name.split('.')[0];
      if (terms.some(term => matchesTerm(file, term)) || (stem.length >= 3 && task.toLowerCase().includes(stem.toLowerCase()))) results.push(file);
    }
  }
  return results;
}

export async function assist({ project = '.', task, file, home } = {}) {
  fail(Boolean(file) === Boolean(task), 'INVALID_ARGUMENT', '选择一份任务 JSON 或一段需求文字。');
  let contract;
  if (file) {
    const absolute = resolve(file);
    contract = await taskContract(await readJson(absolute), dirname(absolute));
    project = contract.projectRoot;
    task = contract.request;
  }
  fail(typeof task !== 'string' || !task.trim() || task.length > 16000, 'INVALID_TASK', '请提供简短的需求或有效任务文件。');
  const profile = await probeProject(project);
  const projectPath = profile.projectRoot;
  const routes = await routeSkills({ task, projectRoot: projectPath, framework: profile.framework, home });
  const info = { taskKind: routes.taskKind, project: {
    path: projectPath, framework: profile.framework, candidates: profile.frameworkCandidates,
    manager: profile.packageManager, lockfiles: profile.lockfiles, conflicts: profile.conflicts,
    rules: profile.instructionPaths, verificationScripts: profile.scriptCandidates
      .filter(item => !item.blockedAction && /^(typecheck|test|lint|build|e2e|check)(:|$)/i.test(item.name))
      .map(item => item.name).slice(0, 12),
  }};
  if (routes.taskKind !== 'frontend') return { ...info, next: routes.taskKind === 'backend-only' ? '交给后端负责人' : '核对用户要改变的页面行为与任务范围' };
  const pkg = profile.knownFilesFound.includes('package.json') && !profile.conflicts.some(c => c.code === 'PACKAGE_JSON_INVALID')
    ? await readJson(join(projectPath, 'package.json')) : {};
  const deps = { ...pkg.peerDependencies, ...pkg.devDependencies, ...pkg.dependencies };
  const libraries = Object.keys(deps).filter(key => shared.test(key)).sort().slice(0, 32);
  const { components } = await readJson(join(sdk, 'components.json'));
  const widgets = components.filter(item => item.terms.some(t => matchesTerm(task, t)) || task.includes(item.name));
  const hints = await projectHints(projectPath);
  const projectComponents = await findLocalComponents(projectPath, widgets, task, hints.componentDirs);
  const framework = { react: 'react', next: 'react', remix: 'react', vue: 'vue', nuxt: 'vue' }[profile.framework];
  const version = framework && deps[framework];
  const conflict = framework ? compatibility(framework, version, deps.echarts) : null;
  const library = widgets.length && framework && !conflict ? '@visual-customizer/widgets-' + framework : null;
  const query = task.trim().slice(0, 400);
  const catalog = await readJson(join(root, 'catalog/capabilities.json'), 2 * 1024 * 1024);
  const capabilities = searchCapabilities(catalog, query);
  const vueMajor = framework === 'vue' && typeof version === 'string' && version.match(/^[~^]?([23])\./)?.[1];
  if (vueMajor) capabilities.matches = capabilities.matches.filter(entry =>
    !/^framework\.vue[23]$/.test(entry.id) || entry.id === 'framework.vue' + vueMajor);
  const routeIds = new Set(capabilities.matches.map(entry => entry.id));
  const checks = taskChecks.filter(([pattern]) => pattern.test(task)).map(([, check]) => check);
  if (!excludesMotion(task) && /动画|动效|过渡|animation/i.test(task)) checks.push('检查动画中间帧、撤销打断、减少动态和卸载清理');
  const missing = [];
  if (/分页|翻页|pagination/i.test(task)) missing.push('分页与总数由项目表格或数据层提供');
  if (/导出|下载|export|download/i.test(task)) missing.push('导出范围、接口、文件格式与权限由项目确认');
  if (/饼图|散点图|地图|三维|雷达图|仪表盘/i.test(task)) missing.push('优先项目图表实现或现有图表库支持的系列');
  if (widgets.length && !library) missing.push(conflict || '先核实目标应用框架和版本，按宿主组件契约适配');
  const hasDesign = /设计稿|设计交接|效果图|高保真|figma/i.test(task);
  const suggestions = [...new Set([...checks, ...widgets.flatMap(w => w.checks),
    ...capabilities.matches.slice(0, 2).flatMap(c => c.checks)])].slice(0, 12);
  const mandatory = contract?.acceptanceCriteria.filter(c => c.required).map(c => c.id);
  return {
    ...info, skills: routes.selected, unavailable: routes.fallbacks,
    reuse: {
      projectComponents, libraries, library, missing, hints,
      handoff: hasDesign ? join(root, 'templates/ui-handoff.md') : null,
      example: library ? join(sdk, 'examples', framework === 'react' ? 'Overview.tsx' : 'Overview.vue') : null,
      candidates: library ? widgets.map(({ name, supports, host }) => ({ name, supports, host })) : [],
      reason: library ? '按声明版本推荐。先看项目内的实际组件和依赖，再核实框架及 ECharts 版本。'
        : '优先宿主已有组件。混合项目请在实际子应用目录分析，其他框架或不确定版本先核对兼容性。',
      guide: join(sdk, 'README.md'),
    },
    routes: capabilities.matches.map(({ id, route, maturity }) => ({ id, route, maturity })),
    research: {
      suggested: capabilities.fallback || routeIds.has('research.unknown') || profile.framework === 'unknown' || missing.length > 0,
      route: 'references/research.md',
      steps: ['定位真实版本和已有项目实现', '核对公共组件及宿主缺口', '有缺口时由 AI 联网查官方文档及维护者 GitHub，核对许可、发布版本和测试', '优先适配已有实现，确需自研时记录原因'],
    },
    acceptance: { requiredIds: mandatory, suggestions, review: '对照原需求逐项登记证据和最新检查。目标视口、设备、服务及数据以真实验收条件为准。' },
    next: '核对项目源码和命中参考，整理任务及验收条件后执行 intake 或续接原 run。建议不代表已经验证。',
  };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const args = process.argv.slice(2);
    const options = {};
    for (let i = 0; i < args.length; i += 2) {
      const key = args[i].slice(2);
      if (!['--file','--project','--task'].includes(args[i]) || !args[i + 1] || Object.hasOwn(options, key)) throw new Error('参数错误');
      options[key] = args[i + 1];
    }
    if (options.project && options.file) throw new Error('任务文件已包含工程路径。');
    console.log(JSON.stringify(await assist(options), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ ok: false, code: error.code || 'INVALID_ARGUMENT', usage: 'node scripts/assist.mjs --project . --task "需求" 或 --file task.json' }));
    process.exitCode = 1;
  }
}
