import { mkdtempSync, writeFileSync, readFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
const root = process.cwd();
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error("Run npm run test:consumer.");
mkdirSync(resolve("artifacts"), { recursive: true });
const dir = mkdtempSync(resolve("artifacts/consumer-smoke-"));
writeFileSync(
  join(dir, "package.json"),
  JSON.stringify({
    name: "customizer-package-consumer",
    private: true,
    type: "module",
  }),
);
const pkg = JSON.parse(readFileSync(resolve("package.json"), "utf8"));
const packages = [
  "core",
  "client",
  "presets",
  "react",
  "vue",
  "widgets-react",
  "widgets-shared",
  "widgets-vue",
].map((name) => {
  const { version } = JSON.parse(readFileSync(resolve("packages", name, "package.json"), "utf8"));
  return resolve(`artifacts/packages/visual-customizer-${name}-${version}.tgz`);
});
const install = spawnSync(
  process.execPath,
  [
    npmCli,
    "install",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "--package-lock=false",
    ...packages,
    `react@${pkg.dependencies.react}`,
    `react-dom@${pkg.dependencies["react-dom"]}`,
    `vue@${pkg.dependencies.vue}`,
    `echarts@${pkg.dependencies.echarts}`,
  ],
  { cwd: dir, stdio: "inherit" },
);
if (install.status !== 0) process.exit(install.status ?? 1);
writeFileSync(
  join(dir, "smoke.mjs"),
  `
import assert from 'node:assert/strict';
import React from 'react';
import {renderToString} from 'react-dom/server';
import {createSSRApp,h} from 'vue';
import {renderToString as renderVue} from 'vue/server-renderer';
import {CustomizationEngine,computeStableGridLayout} from '@visual-customizer/core';
import {createRegistry,createDemoPage,demoSources} from '@visual-customizer/presets';
import {CustomizerCanvas as ReactCanvas,CustomizationProvider,useCustomizable,PageAssistant} from '@visual-customizer/react';
import {CustomizerCanvas as VueCanvas} from '@visual-customizer/vue';
import {makeCommand,GatewayClient} from '@visual-customizer/client';
import {renderers as builtins} from '@visual-customizer/widgets-react';
import {renderers as vueBuiltins} from '@visual-customizer/widgets-vue';
const engine=new CustomizationEngine(createDemoPage(),createRegistry(),{dataSources:demoSources});
assert.equal(engine.execute(makeCommand(engine.getSnapshot(),[{type:'move',id:'trend-main',regionId:'right'}])).ok,true);
const react=renderToString(React.createElement(ReactCanvas,{engine,renderers:builtins}));
assert.match(react,/data-node-id="trend-main"/);
const vue=await renderVue(createSSRApp({render:()=>h(VueCanvas,{engine,renderers:vueBuiltins})}));
assert.match(vue,/data-node-id="trend-main"/);
assert.equal(engine.getSnapshot().nodes.find(node=>node.id==='trend-main').regionId,'right');
const NormalBusiness=()=>{const view=useCustomizable('trend-main');return React.createElement('section',{'data-normal-business':true,style:computeStableGridLayout(engine.getSnapshot()).nodes['trend-main']},React.createElement('h2',{},view.node.title),React.createElement('input',{defaultValue:'host state'}));};
const normal=renderToString(React.createElement(CustomizationProvider,{engine},React.createElement(NormalBusiness)));
assert.match(normal,/data-normal-business/);assert.doesNotMatch(normal,/vc-canvas/);
const assistant=renderToString(React.createElement(PageAssistant,{engine,client:new GatewayClient({components:[]}),defaultPage:createDemoPage()}));
assert.match(assistant,/语音调整/);
console.log('Published tarball smoke: core + client + presets + React/Vue + headless business + PageAssistant SSR passed');
`,
);
const run = spawnSync(process.execPath, ["smoke.mjs"], {
  cwd: dir,
  stdio: "inherit",
});
if (run.status !== 0) process.exit(run.status ?? 1);
console.log(`Isolated consumer: ${dir}`);
