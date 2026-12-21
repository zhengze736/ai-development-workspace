import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { checkedProjectPath, exists, fail, hash, projectRoot, readJson, scopeExcludes } from './common.mjs';

export const knownFiles = ['package.json', 'package-lock.json', 'yarn.lock', 'pnpm-lock.yaml', 'bun.lock', 'bun.lockb', 'AGENTS.md', 'AGENTS.override.md', 'tsconfig.json', 'jsconfig.json', 'vite.config.ts', 'vite.config.js', 'vite.config.mjs', 'vue.config.js', 'craco.config.js', 'next.config.js', 'next.config.mjs', 'next.config.ts', 'nuxt.config.ts', 'svelte.config.js', 'astro.config.mjs', 'index.html', 'eslint.config.js', 'eslint.config.mjs'];
const lockManagers = { 'package-lock.json': 'npm', 'yarn.lock': 'yarn', 'pnpm-lock.yaml': 'pnpm', 'bun.lock': 'bun', 'bun.lockb': 'bun' };
export async function workflowVersion() {
  const path = fileURLToPath(new URL('../../workflow.json', import.meta.url));
  if (!(await exists(path))) return null;
  const value = await readJson(path);
  return typeof value.version === 'string' && value.version.length <= 64 ? value.version : null;
}

export function forbiddenAction(argv) {
  const executable = argv[0].replaceAll('\\', '/').split('/').at(-1).replace(/\.(cmd|exe|ps1|bat)$/i, '').toLowerCase();
  if (['cmd', 'powershell', 'pwsh', 'bash', 'sh', 'zsh'].includes(executable)) return 'Shell wrappers are not allowed; supply a reviewed executable and argv.';
  if (['vercel', 'netlify', 'firebase', 'wrangler', 'aws', 'az', 'gcloud', 'scp', 'sftp', 'rsync', 'curl', 'wget', 'ssh', 'ftp'].includes(executable)) return 'Upload and cloud/remote execution tools are outside this workflow.';
  if (argv.slice(1).some(arg => /^(vercel|netlify|firebase|wrangler|aws|az|gcloud|scp|sftp|rsync|curl|wget|ssh|ftp)$/i.test(arg))) return 'Nested upload and cloud/remote tools are outside this workflow.';
  if (argv.some(arg => /^(deploy|publish|upload|release)(?:[-_:].*)?$/i.test(arg))) return 'Deployment, publication and upload actions are disabled.';
  if ((executable === 'git' || argv.includes('git')) && argv.slice(1).includes('push')) return 'git push is outside this workflow.';
  if (argv.some(arg => /(?:^|[\s;&|])(?:npm\s+publish|git\s+push|(?:vercel|netlify|firebase|wrangler)\s+(?:deploy|publish)|(?:deploy|publish|upload))(?:[\s;&|]|$)/i.test(arg))) return 'Embedded deployment/publication actions are disabled.';
  return undefined;
}

// Select the specific app framework when its own base library is also declared.
// Keep independent candidates so mixed workspaces require an entry-point review.
const frameworkDeclarations = [
  ['next', 'react', ['next']],
  ['remix', 'react', ['@remix-run/react', '@remix-run/dev']],
  ['expo', 'react-native', ['expo']],
  ['react-native', 'react-native', ['react-native'], ['expo']],
  ['nuxt', 'vue', ['nuxt']],
  ['uniapp', 'vue', ['@dcloudio/uni-app', '@dcloudio/vite-plugin-uni']],
  ['taro', 'taro', ['@tarojs/taro', '@tarojs/cli']],
  ['sveltekit', 'svelte', ['@sveltejs/kit']],
  ['svelte', 'svelte', ['svelte'], ['sveltekit']],
  ['angular', 'angular', ['@angular/core']],
  ['astro', 'astro', ['astro']],
  ['solid', 'solid', ['solid-js', '@solidjs/start']],
  ['preact', 'preact', ['preact']],
  ['qwik', 'qwik', ['@builder.io/qwik', '@builder.io/qwik-city']],
  ['lit', 'lit', ['lit', 'lit-element']],
  ['react', 'react', ['react'], ['next', 'remix', 'expo', 'react-native']],
  ['vue', 'vue', ['vue'], ['nuxt', 'uniapp']],
];

function detectFrameworks(dependencies) {
  const candidates = [];
  for (const [name, family, packages, hosts = []] of frameworkDeclarations) {
    const key = packages.find(pkg => typeof dependencies[pkg] === 'string' && dependencies[pkg].trim());
    if (!key || candidates.some(item => hosts.includes(item.name))) continue;
    if (name === 'react' || name === 'vue') {
      const hasTaro = candidates.some(item => item.name === 'taro');
      const otherBase = name === 'react' ? 'vue' : 'react';
      if (hasTaro && !dependencies[otherBase]) continue;
    }
    candidates.push({ name, family, evidence: 'declared dependency ' + key, declaredVersion: dependencies[key] });
  }
  return candidates;
}

export async function probeProject(path) {
  const root = await projectRoot(path);
  const found = [];
  for (const name of knownFiles) { await checkedProjectPath(root, name, {}, false); if (await exists(join(root, name))) found.push(name); }
  let pkg = {};
  const conflicts = [];
  if (found.includes('package.json')) try { pkg = await readJson(join(root, 'package.json')); } catch (error) { conflicts.push({ code: 'PACKAGE_JSON_INVALID', message: error.message }); }
  const dependencies = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const families = detectFrameworks(dependencies);
  if (!families.length && found.includes('index.html')) families.push({ name: 'vanilla', family: 'vanilla', evidence: 'known index.html exists; no supported UI framework declaration', declaredVersion: null });
  if (families.length > 1) conflicts.push({ code: 'MULTIPLE_FRAMEWORKS', message: 'Several declared UI framework families need a task-specific choice.' });
  const lockfiles = found.filter(name => lockManagers[name]);
  const managers = new Set(lockfiles.map(name => lockManagers[name]));
  const declaration = typeof pkg.packageManager === 'string' ? pkg.packageManager.split('@')[0] : undefined;
  if (declaration) managers.add(declaration);
  if (managers.size > 1) conflicts.push({ code: 'PACKAGE_MANAGER_CONFLICT', message: 'Package-manager declaration or lockfiles disagree.', candidates: [...managers] });
  const instructions = [];
  let current = root;
  for (let depth = 0; depth < 12; depth++) {
    for (const name of ['AGENTS.md', 'AGENTS.override.md']) if (await exists(join(current, name))) instructions.push(join(current, name));
    const parent = dirname(current); if (parent === current) break; current = parent;
  }
  const scripts = Object.entries(pkg.scripts || {}).slice(0, 100).filter(([, value]) => typeof value === 'string').map(([name, command]) => ({ name, commandPreview: command.slice(0, 500).replace(/(--(?:token|password|api-key)\s+)\S+/gi, '$1[REDACTED]'), requiresReview: true, blockedAction: forbiddenAction(['npm', 'run', name]) || forbiddenAction(['node', command]) || null }));
  return { projectRoot: root, framework: families.length === 1 ? families[0].name : families.length ? 'mixed' : 'unknown', frameworkCandidates: families, packageManager: managers.size === 1 ? [...managers][0] : null, packageManagerCandidates: [...managers], declaredPackageManager: pkg.packageManager || null, lockfiles, knownFilesFound: found, instructionPaths: instructions, scriptCandidates: scripts, conflicts, runtimeVerified: false, basis: 'Bounded file/dependency declarations; no runtime installation or application execution was inspected.' };
}

export async function fingerprintFile(path, label) {
  let info;
  try { info = await stat(path); } catch (error) { if (error.code === 'ENOENT') return { path: label, exists: false, sha256: null, bytes: 0 }; throw error; }
  fail(!info.isFile() || info.size > 8 * 1024 * 1024, 'BASELINE_LIMIT', 'Baseline paths must be individual files no larger than 8 MiB.');
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return { path: label, exists: true, sha256: digest.digest('hex'), bytes: info.size };
}

export async function baseline(task, plan, taskHash, planHash) {
  const paths = new Set(knownFiles);
  if (await exists(join(task.projectRoot, '.frontend-workflow/project.json'))) paths.add('.frontend-workflow/project.json');
  for (const path of [...(plan?.changedFiles || []), ...(plan?.baselineFiles || [])]) {
    const checked = await checkedProjectPath(task.projectRoot, path, task.scope, plan.changedFiles.includes(path));
    paths.add(checked.relative);
    let directory = dirname(checked.path);
    for (let depth = 0; depth < 12; depth++) {
      for (const name of ['AGENTS.md', 'AGENTS.override.md']) paths.add(relative(task.projectRoot, join(directory, name)).replaceAll('\\', '/'));
      if (directory === task.projectRoot) break; directory = dirname(directory);
    }
  }
  fail(paths.size > 256, 'BASELINE_LIMIT', 'Declare a smaller, focused baseline (maximum 256 files).');
  const files = [];
  let bytes = 0;
  for (const path of [...paths].sort()) {
    const checked = await checkedProjectPath(task.projectRoot, path, task.scope, false);
    const fingerprint = await fingerprintFile(checked.path, checked.relative); bytes += fingerprint.bytes;
    fail(bytes > 64 * 1024 * 1024, 'BASELINE_LIMIT', 'Baseline content exceeds 64 MiB.'); files.push(fingerprint);
  }
  const version = await workflowVersion();
  return { hash: hash({ taskHash, planHash, workflowVersion: version, files }), workflowVersion: version, files, scope: 'known root files, planned changedFiles/baselineFiles and their instruction paths; undeclared files are not covered' };
}
