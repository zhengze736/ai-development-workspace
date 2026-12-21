import './notices.mjs'
import { createRequire } from 'node:module'
import { build } from 'esbuild'
import { mkdirSync, copyFileSync } from 'node:fs'
createRequire(import.meta.url)('electron')
mkdirSync('out/icons', { recursive: true })
copyFileSync('src/brand/AI-Development-Workspace-Icon.ico', 'out/icons/app.ico')
await build({
  entryPoints: ['src/desktop/main.ts', 'src/desktop/preload.ts', 'src/desktop/client-tools.ts'],
  bundle: true,
  platform: 'node',
  format: 'cjs',
  target: 'node24',
  external: ['electron'],
  outdir: 'out/desktop',
  outExtension: { '.js': '.cjs' },
  legalComments: 'eof',
})
