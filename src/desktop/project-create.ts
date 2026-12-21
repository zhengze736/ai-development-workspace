import { initializeFiles, professionalFiles, defaultRole } from './initialize'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { starters, type NewProject } from '../shared/workspace'
import { field, validPart, safeChild, localFolder, digest, readSmall, within, redact, ensure } from './files'
import { findNpm, type Execute, execute } from './processes'
import type { Projects } from './projects'
import type { Store } from './store'
import type { Library } from './library'

const css =
  ':root{font:16px/1.6 system-ui,sans-serif;color:#1b2540;background:#f6f7fb}body{margin:0}main{max-width:1080px;margin:8vh auto;padding:28px}h1{font-size:clamp(24px,3.6vw,36px)}'
const html = (title: string, body: string, style = '') =>
  '<!doctype html>\n<html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>' +
  title +
  '</title>' +
  style +
  '</head><body>' +
  body +
  '</body></html>\n'
const json = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
export class ProjectFactory {
  constructor(
    private store: Store,
    private lib: Library,
    private projects: Projects,
  ) {}
  create(data: NewProject) {
    const parent = localFolder(data.parent),
      name = field(data.name, 64, '项目名')
    if (!validPart(name) || name.startsWith('.') || !Object.hasOwn(starters, data.type))
      throw Error('名称不可以包含路径字符，请选择有效模板。')
    const target = safeChild(parent, name)
    if (existsSync(target)) throw Error('此目录已存在，请改名或使用“添加项目”。')
    if (
      within(this.lib.home, target) ||
      within(this.lib.source, target) ||
      within(target, this.lib.home) ||
      target === homedir() ||
      target
        .split(/[\\/]/)
        .some((part) =>
          ['node_modules', '.git', '.svn', '.aws', '.codex', '.ssh'].includes(part.toLowerCase()),
        ) ||
      /^[a-z]:\\(?:windows|program files(?: \(x86\))?)(?:\\|$)/i.test(target)
    )
      throw Error('请在独立的业务目录下创建。')
    const title = name.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    const files: Record<string, string> = professionalFiles(data.type, name)
    const manifest = {
      name: 'adw-project-' + digest(name).slice(0, 6),
      private: true,
      type: 'module',
      version: '0.1.0',
    }
    if (data.type === 'html') {
      files['site/index.html'] = html(
        title,
        '<main><h1>' + title + '</h1></main>',
        '<link rel="stylesheet" href="./style.css">',
      )
      files['site/style.css'] = css
      files['package.json'] = json({ ...manifest, scripts: { test: 'node --test checks.mjs' } })
      files['checks.mjs'] =
        "import test from 'node:test'\nimport assert from 'node:assert/strict'\nimport {readFileSync} from 'node:fs'\ntest('首页具有可见标题',()=>assert.match(readFileSync('site/index.html','utf8'), /<h1[^>]*>[^<]+<\\/h1>/i))\n"
    }
    if (data.type === 'react' || data.type === 'vue') {
      const react = data.type === 'react'
      const plugin = react ? 'react' : 'vue'
      const script = react ? 'main.tsx' : 'main.ts'
      const checker = react ? 'tsc --noEmit' : 'vue-tsc --noEmit'
      files['package.json'] = json({
        ...manifest,
        scripts: { dev: 'vite --host 127.0.0.1', typecheck: checker, build: checker + ' && vite build' },
        dependencies: react ? { react: '19.3.1', 'react-dom': '19.3.1' } : { vue: '3.5.47' },
        devDependencies: {
          vite: '8.4.3',
          typescript: '5.9.3',
          ...(react
            ? { '@vitejs/plugin-react': '6.3.1', '@types/react': '19.3.4', '@types/react-dom': '19.3.0' }
            : { '@vitejs/plugin-vue': '6.1.1', 'vue-tsc': '3.4.1' }),
        },
      })
      files['vite.config.ts'] =
        "import {defineConfig} from 'vite'\nimport plugin from '@vitejs/plugin-" +
        plugin +
        "'\nexport default defineConfig({plugins:[plugin()],base:'./'})\n"
      files['tsconfig.json'] = json({
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'Bundler',
          strict: true,
          skipLibCheck: true,
          noEmit: true,
          jsx: react ? 'react-jsx' : 'preserve',
          types: ['vite/client'],
        },
        include: ['src'],
      })
      files['index.html'] = html(
        title,
        '<div id="app"></div><script type="module" src="/src/' + script + '"></script>',
      )
      files['src/style.css'] = css
      if (react) {
        files['src/main.tsx'] =
          "import {createRoot} from 'react-dom/client'\nimport './style.css'\nimport App from './App'\ncreateRoot(document.getElementById('app')!).render(<App/>)\n"
        files['src/App.tsx'] =
          'export default function App(){return <main><h1>{document.title}</h1></main>}\n'
      } else {
        files['src/main.ts'] =
          "import {createApp} from 'vue'\nimport './style.css'\nimport App from './App.vue'\ncreateApp(App).mount('#app')\n"
        files['src/App.vue'] =
          '<script setup lang="ts">\nconst name=document.title\n</script>\n<template><main><h1>{{name}}</h1></main></template>\n'
      }
    }
    mkdirSync(target)
    for (const [path, text] of Object.entries(files)) {
      const file = safeChild(target, path)
      ensure(dirname(file))
      writeFileSync(file, text, { flag: 'wx' })
    }
    const p = this.projects.add(target)
    if (data.type === 'react' || data.type === 'vue') {
      this.store.set('scaffold', p.id, digest(files['package.json']))
      p.installable = true
    }
    p.starter = data.type
    if (data.type === 'html') p.stack = 'HTML / JS'
    if (!['react', 'vue', 'html'].includes(data.type)) p.stack = starters[data.type]
    p.role = defaultRole(data.type)
    initializeFiles(this.store, p, p.role, true)
    this.store.set('project', p.id, p)
    return p
  }
  async install(id: string, node: string, run: Execute = execute) {
    const p = this.store.project(id)
    this.projects.verify(p)
    if (!node || !p.installable || !['react', 'vue'].includes(p.starter || ''))
      throw Error('仅支持安装刚创建的 React 或 Vue 工程依赖。')
    if (
      existsSync(join(p.path, '.npmrc')) ||
      existsSync(join(p.path, 'npm-shrinkwrap.json')) ||
      existsSync(join(p.path, 'package-lock.json')) ||
      digest(readSmall(safeChild(p.path, 'package.json'))) !== this.store.get<string>('scaffold', id)
    )
      throw Error('工程依赖配置已有改动，请核对后在工程终端手动安装。')
    const result = await run({
      file: node,
      args: [findNpm(node), 'install', '--ignore-scripts', '--no-audit', '--no-fund'],
      cwd: p.path,
      timeout: 300000,
    })
    if (result.code !== 0 || result.timeout)
      throw Error('依赖安装失败，请检查 npm 网络。' + redact(result.err).slice(-200))
    this.store.set('project', id, { ...p, installable: false })
    return '依赖已安装，可以选择构建检查。'
  }
}
