#!/usr/bin/env node
// Portable kit helper. Writes local tarballs only when the caller chooses "prepare".
import { createHash } from 'node:crypto';
import { copyFileSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const base = dirname(fileURLToPath(import.meta.url));
const read = name => JSON.parse(readFileSync(join(base, name), 'utf8'));
const digest = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const groups = {
  react: ['core', 'client', 'react', 'widgets-shared', 'widgets-react'],
  vue: ['core', 'vue', 'widgets-shared', 'widgets-vue'],
};

// For complex version ranges prefer the version installed by the host's package manager.
export function compatibility(framework, hostVersion, chartVersion) {
  const versions = { [framework]: hostVersion, ...(chartVersion === undefined ? {} : { echarts: chartVersion }) };
  for (const [name, version] of Object.entries(versions)) {
    const match = typeof version === 'string' && version.match(/^[~^]?(\d+)\.(\d+)(?:\.\d+)?$/);
    if (!match) return '请先核对 ' + name + ' 的实际安装版本和工作区配置。';
    const major = Number(match[1]), minor = Number(match[2]);
    const valid = name === 'echarts' ? major === 6 :
      name === 'react' ? (major === 18 && minor >= 2) || major === 19 : major === 3 && minor >= 5;
    if (!valid) return name + ' ' + version + ' 与本组件包的版本范围不匹配，请使用宿主适配方案。';
  }
  return null;
}

export function inspectKit(framework) {
  if (!Object.hasOwn(groups, framework)) throw new Error('请选择 react 或 vue。');
  const manifest = read('manifest.json');
  const catalog = read('components.json');
  if (manifest.widgetVersion !== catalog.version) throw new Error('组件目录与附件版本不同步。');
  const packages = groups[framework].map(name => {
    const version = name.startsWith('widgets-') ? manifest.widgetVersion : manifest.version;
    if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('附件版本无效。');
    const file = 'visual-customizer-' + name + '-' + version + '.tgz';
    const expected = manifest.files.find(entry => entry.file === file);
    if (!expected || !lstatSync(join(base, file)).isFile() || digest(join(base, file)) !== expected.sha256) {
      throw new Error('组件附件缺失或校验失败 ' + file);
    }
    return { name: '@visual-customizer/' + name, file, version, sha256: expected.sha256 };
  });
  return {
    framework, packages, version: catalog.version, components: catalog.components.map(item => item.name),
    peers: framework === 'vue' ? { vue: '^3.5.0', echarts: '^6.0.0' } : { react: '^18.2.0 || ^19.0.0', echarts: '^6.0.0' },
    example: 'examples/' + (framework === 'vue' ? 'Overview.vue' : 'Overview.tsx'),
  };
}

export function prepareKit(framework, directory) {
  const kit = inspectKit(framework);
  const project = realpathSync(resolve(directory));
  const pkg = join(project, 'package.json');
  if (!lstatSync(pkg).isFile()) throw new Error('请指定有 package.json 的业务项目根目录。');
  const manifest = JSON.parse(readFileSync(pkg, 'utf8'));
  const declared = { ...manifest.peerDependencies, ...manifest.devDependencies, ...manifest.dependencies };
  if (!declared[framework]) throw new Error('目标项目未声明所选框架，请核对实际应用目录。');
  const getVersion = name => {
    const file = join(project, 'node_modules', name, 'package.json');
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).version : declared[name];
  };
  const conflict = compatibility(framework, getVersion(framework), getVersion('echarts'));
  if (conflict) throw new Error(conflict);
  const vendor = join(project, 'vendor');
  const out = join(vendor, 'visual-customizer');
  for (const folder of [vendor, out]) {
    if (existsSync(folder) && !lstatSync(folder).isDirectory()) throw new Error('组件目录包含链接或非目录项。');
  }
  for (const item of kit.packages) {
    const file = join(out, item.file);
    if (existsSync(file) && (!lstatSync(file).isFile() || digest(file) !== item.sha256)) {
      throw new Error('目标存在不同内容，已保留 ' + item.file);
    }
  }
  mkdirSync(out, { recursive: true });
  const paths = [];
  for (const item of kit.packages) {
    const file = join(out, item.file);
    if (!existsSync(file)) copyFileSync(join(base, item.file), file, constants.COPYFILE_EXCL);
    if (digest(file) !== item.sha256) throw new Error('目标包校验失败 ' + item.file);
    paths.push('./vendor/visual-customizer/' + item.file);
  }
  return { ...kit, project, localDependencies: Object.fromEntries(kit.packages.map((entry, i) => [entry.name, 'file:' + paths[i]])),
    npmExample: 'npm install ' + paths.join(' ') + (declared.echarts ? '' : ' echarts@6'),
    next: '按项目锁文件核对框架与 ECharts，使用项目包管理器安装以上本地依赖。' };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    const [command, framework, project, ...extra] = process.argv.slice(2);
    if (extra.length || !((command === 'inspect' && !project) || (command === 'prepare' && project))) {
      throw new Error('用法 node use.mjs inspect react 或 node use.mjs prepare vue 项目目录');
    }
    console.log(JSON.stringify(command === 'prepare' ? prepareKit(framework, project) : inspectKit(framework), null, 2));
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
