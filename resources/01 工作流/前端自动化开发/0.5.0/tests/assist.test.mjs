import test from 'node:test';
import assert from 'node:assert/strict';
import { basename, dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { assist } from '../scripts/assist.mjs';
import { inspectKit, prepareKit } from '../assets/customizer-sdk/use.mjs';
import { execute } from '../scripts/runtime.mjs';
import { review } from '../scripts/review.mjs';
import { dispatch } from '../scripts/bridge.mjs';

function sample(t, dependencies) {
  const parent = realpathSync(tmpdir());
  const base = mkdtempSync(join(parent, 'frontend-assist-'));
  t.after(() => {
    assert.ok(dirname(realpathSync(base)) === parent && basename(base).startsWith('frontend-assist-'));
    rmSync(base, { recursive: true, force: true });
  });
  const project = join(base, '普通应用');
  const home = join(base, 'user');
  mkdirSync(home);
  mkdirSync(join(project, 'src/components'), { recursive: true });
  writeFileSync(join(project, 'package.json'), JSON.stringify({ dependencies,
    scripts: { build:'vite build', test:'node --test', deploy:'echo forbidden' } }));
  const put = (file, body) => {
    const path = join(base, file);
    writeFileSync(path, JSON.stringify(body));
    return path;
  };
  const run = join(base, 'run');
  return { project, home, put, run, ask: task => assist({ project, home, task }) };
}

test('business sentence finds host components, kit, host-only gaps and actual verification scenarios', async t => {
  const {project,ask} = sample(t,{react:'^18.2.0',antd:'^5.0.0'});
  writeFileSync(join(project,'src/components/InventoryTable.tsx'),'// name candidate');
  const before = readdirSync(project);
  const info = await ask('给设备列表增加搜索、分页和导出按钮');
  assert.equal(info.taskKind,'frontend');
  assert.deepEqual(info.reuse.projectComponents,['src/components/InventoryTable.tsx']);
  assert.deepEqual(info.reuse.libraries,['antd']);
  assert.ok(info.reuse.candidates.some(item=>item.name==='DataTable'));
  assert.ok(info.reuse.missing.some(text=>text.includes('导出')));
  assert.ok(info.acceptance.suggestions.some(text=>text.includes('页码')));
  assert.ok(!info.project.verificationScripts.includes('deploy'));
  assert.ok(existsSync(info.reuse.example));
  assert.deepEqual(readdirSync(project),before);
});

test('Vue versions, units, design handoff and negative motion instructions stay task-specific', async t => {
  const {ask}=sample(t,{vue:'~3.5.0'});
  const info=await ask('Vue 表单根据设计稿改成2列，字号24px，不要增加动画');
  assert.equal(info.reuse.library,'@visual-customizer/widgets-vue');
  assert.ok(existsSync(info.reuse.handoff));
  assert.ok(info.routes.some(r=>r.id==='components.form'));
  assert.ok(!info.routes.some(r=>['framework.vue2','layout.motion','research.unknown'].includes(r.id)));
  assert.ok(!info.acceptance.suggestions.some(s=>/实机|中间帧/.test(s)));
  assert.ok((await ask('表单改成2列，字号改为24px')).routes.some(r=>r.id==='components.form'));
});

test('mixed requests, GSAP exclusions, known UI states and external research stay distinct', async t => {
  const {home,ask}=sample(t,{react:'19.0.0'});
  for (const name of ['gsap-core','gsap-react']) {
    const path=join(home,'.agents/skills',name);
    mkdirSync(path,{recursive:true});
    writeFileSync(join(path,'SKILL.md'),'---\nname: '+name+'\ndescription: Test only\n---\nFixture');
  }
  assert.equal((await ask('只改后端数据库查询，不涉及前端')).taskKind,'backend-only');
  assert.equal((await ask('修改前端样式，仅后端接口暂时沿用原有版本')).taskKind,'frontend');
  assert.equal((await ask('给 React 页面增加动画，不要用 GSAP')).skills.length,0);
  assert.ok((await ask('给 React 页面增加动画')).skills.some(s=>s.name==='gsap-react'));
  const known=await ask('给 React 表单补齐未知状态和加载提示');
  assert.ok(known.routes.some(r=>r.id==='framework.react'));
  assert.ok(!known.routes.some(r=>r.id==='research.unknown'));
  const mixed=await ask('React 表单接入 UnlistedPickerXYZ');
  assert.ok(mixed.routes.some(r=>r.id==='framework.react'));
  assert.ok(mixed.research.suggested);
});

test('large task file keeps mandatory acceptance and resolves its relative project',async t=>{
  const {put,home,project}=sample(t,{vue:'3.5.43'});
  const file=put('input.json',{schemaVersion:1,id:'entry',projectRoot:basename(project),deployment:false,
    request:'表格'.repeat(250),acceptanceCriteria:[{id:'core',text:'必要项'},{id:'later',text:'可选项',required:false}]});
  const info=await assist({file,home});
  assert.equal(info.project.path,project);
  assert.deepEqual(info.acceptance.requiredIds,['core']);
  assert.ok(info.reuse.candidates.some(c=>c.name==='DataTable'));
});

test('common requests without framework names still locate a frontend route',async t=>{
  const {ask}=sample(t,{vue:'3.5.43'});
  for (const [task,id] of [['做一个折线趋势图','visualization.charts'],['做一个饼图','visualization.charts'],
    ['在地图上显示位置','visualization.maps'],['给我做一个日期范围选择器','components.form'],['做一个登录页','components.form']]) {
    const info=await ask(task);
    assert.equal(info.taskKind,'frontend',task);
    assert.ok(info.routes.some(r=>r.id===id),task);
  }
});

test('receiver may explicitly exclude dependency folders without allowing them as plan targets',async t=>{
  const {project,put,run}=sample(t,{vue:'3.5.43'});
  const task={schemaVersion:1,id:'exclusions',projectRoot:project,request:'更新列表',deployment:false,
    acceptanceCriteria:[{id:'view',text:'列表可操作'}],scope:{exclude:['node_modules','dist','.git']}};
  await execute(['intake','--task',put('input.json',task),'--run',run]);
  for(const path of ['node_modules/x/index.js','dist/test.js','.git/config']) {
    const plan=put('plan.json',{schemaVersion:1,summary:'测试范围',steps:['检查'],changedFiles:[path]});
    await assert.rejects(execute(['plan','--run',run,'--file',plan]), e=>['PROTECTED_PATH','PATH_OUTSIDE_SCOPE'].includes(e.code));
  }
  const invalid={...task,scope:{exclude:['../outside']}};
  await assert.rejects(assist({file:put('outside.json',invalid)}),e=>e.code==='PATH_OUTSIDE_SCOPE');
});

test('project-specific component roots and references are reusable and bounded',async t=>{
  const {project,ask}=sample(t,{react:'18.2.0'});
  mkdirSync(join(project,'.frontend-workflow'));
  mkdirSync(join(project,'lib'));
  writeFileSync(join(project,'lib/SharedTable.tsx'),'// candidate');
  writeFileSync(join(project,'theme.css'),'/* project theme */');
  const profile=join(project,'.frontend-workflow/project.json');
  writeFileSync(profile,JSON.stringify({schemaVersion:1,componentDirs:['lib'],designFiles:['theme.css']}));
  const report=await ask('给库存表格换主题');
  assert.deepEqual(report.reuse.hints.designFiles,['theme.css']);
  assert.deepEqual(report.reuse.projectComponents,['lib/SharedTable.tsx']);
  writeFileSync(profile,JSON.stringify({schemaVersion:1,referenceFiles:['../outside']}));
  await assert.rejects(ask('更新表格'),e=>e.code==='PATH_OUTSIDE_SCOPE');
});

test('legacy frameworks, incompatible chart versions and ambiguous projects get no automatic package advice', async t=>{
  for (const deps of [{vue:'2.7.16'},{react:'17.0.2'},{react:'18.3.1',echarts:'5.4.0'},{vue:'3.5.0',react:'19.0.0'},{preact:'10.1.0'}]) {
    const {project,ask}=sample(t,deps);
    const info=await ask('表格新增筛选');
    assert.equal(info.reuse.library,null);
    if (info.project.framework!=='mixed' && !deps.preact) {
      assert.throws(()=>prepareKit(deps.react?'react':'vue',project),/不匹配/);
      assert.ok(!existsSync(join(project,'vendor')));
    }
  }
});

test('kit preparation checks hashes, scopes peers, supports reruns and preserves local modifications',t=>{
  const {project}=sample(t,{vue:'3.5.43'});
  assert.equal(inspectKit('react').packages.length,5);
  const result=prepareKit('vue',project);
  assert.equal(result.packages.length,4);
  assert.ok(!result.npmExample.includes('react'));
  assert.deepEqual(prepareKit('vue',project).localDependencies,result.localDependencies);
  const first=join(project,'vendor/visual-customizer',result.packages[0].file);
  writeFileSync(first,'local edit');
  assert.throws(()=>prepareKit('vue',project),/已保留/);
  assert.equal(readFileSync(first,'utf8'),'local edit');
  assert.throws(()=>inspectKit('../outside'));
});

test('final review separates optional failures, unassigned failures and modified source',async t=>{
  const {project,put,run}=sample(t,{react:'18.3.1'});
  const task=put('task.json',{schemaVersion:1,id:'review',projectRoot:project,request:'检查页面',deployment:false,
    acceptanceCriteria:[{id:'ready',text:'基本功能'},{id:'opt',text:'可选增强',required:false}]});
  const cli=(cmd,...args)=>execute([cmd,'--run',run,...args]);
  await cli('intake','--task',task);
  await cli('plan','--file',put('plan.json',{schemaVersion:1,summary:'验证',steps:['检查'],changedFiles:['page.js']}));
  writeFileSync(join(project,'page.js'),'export const ok = true;');
  const runCheck=async(id,code)=>(await cli('check','--id',id,'--argv-file',put(id+'.json',{argv:['node','-e','process.exitCode='+code],reviewed:true}))).evidence;
  const ok=await runCheck('business',0), failed=await runCheck('enhancement',1);
  const draft=put('draft.json',{summary:'对照验收',changedFiles:['page.js'],acceptance:[
    {id:'ready',evidenceIds:[ok.id]},{id:'opt',evidenceIds:[failed.id]}]});
  await cli('finish','--file',draft);
  const report=await review(run);
  assert.equal(report.readyForHandoff,true);
  assert.deepEqual(report.optionalWarnings,[failed.id]);
  assert.deepEqual(report.touched,['page.js']);
  await runCheck('unassigned',1);
  await cli('finish','--file',draft);
  assert.equal((await review(run)).readyForHandoff,false);
  assert.equal((await dispatch({task,run,codexCli:join(project,'no-executor.mjs')})).status,'needs_review');
  writeFileSync(join(project,'page.js'),'export const ok = false;');
  assert.equal((await review(run)).resultFresh,false);
});
