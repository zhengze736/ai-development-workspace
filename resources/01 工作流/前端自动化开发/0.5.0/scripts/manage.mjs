#!/usr/bin/env node
import {existsSync,readFileSync,writeFileSync,readdirSync,lstatSync,realpathSync,mkdirSync,copyFileSync,renameSync} from 'node:fs';
import {resolve,relative,dirname,join,isAbsolute,sep} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {homedir} from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';

export const ROOT=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const NAME='frontend-task-workflow';
const MARKER='.workflow-install.json';
const TOP=new Set(['SKILL.md','START.md','install.cmd','workflow.json','CHANGELOG.md','agents','scripts','schemas','catalog','references','docs','templates','assets','tests','checksums.json']);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const json=path=>JSON.parse(readFileSync(path,'utf8'));
function inside(base,target){const rel=relative(base,target);return rel===''||(!rel.startsWith(`..${sep}`)&&rel!=='..'&&!isAbsolute(rel));}
function fail(message){throw new Error(message);}
function noLinks(root,target){if(!inside(root,target))fail('目标路径越界。');let current=root;for(const part of relative(root,target).split(sep).filter(Boolean)){current=join(current,part);if(existsSync(current)&&lstatSync(current).isSymbolicLink())fail('安装路径不能包含符号链接或目录联接。');}}

export function files(root){
  const result=[];let bytes=0;
  function walk(folder){for(const entry of readdirSync(folder,{withFileTypes:true})){const abs=join(folder,entry.name);const rel=relative(root,abs).split(sep).join('/');if(rel===MARKER)continue;if(entry.isSymbolicLink())fail(`不打包符号链接：${rel}`);if(['node_modules','.git','.data','test-results','runs'].includes(entry.name))continue;if(entry.isDirectory())walk(abs);else if(entry.isFile()){const size=lstatSync(abs).size;bytes+=size;if(size>8*1024*1024||bytes>32*1024*1024||result.length>=2000)fail('工作流包超过文件/容量上限。');result.push(rel);}}}
  for(const name of readdirSync(root)){if(!TOP.has(name))continue;const abs=join(root,name);if(lstatSync(abs).isSymbolicLink())fail('包根不能包含符号链接。');if(lstatSync(abs).isDirectory())walk(abs);else{bytes+=lstatSync(abs).size;result.push(name);}}
  return result.sort();
}
export function hashes(root){return Object.fromEntries(files(root).map(path=>[path,digest(readFileSync(join(root,path)))]));}
export function verify(root=ROOT){
  const metadata=json(join(root,'workflow.json'));if(metadata.name!==NAME||!/^\d+\.\d+\.\d+$/.test(metadata.version))fail('工作流名称或版本无效。');
  const skill=readFileSync(join(root,'SKILL.md'),'utf8');if(!/^---\r?\nname: frontend-task-workflow\r?\ndescription: .+\r?\n---/m.test(skill))fail('SKILL.md frontmatter无效。');
  const yaml=readFileSync(join(root,'agents/openai.yaml'),'utf8');if(!yaml.includes('$frontend-task-workflow')||!yaml.includes('allow_implicit_invocation:'))fail('入口元数据缺失。');
  if(!readFileSync(join(root,'CHANGELOG.md'),'utf8').includes(`## ${metadata.version}`))fail('CHANGELOG未记录当前版本。');
  for(const required of ['scripts/runtime.mjs','scripts/catalog.mjs','schemas/task.schema.json','schemas/result.schema.json','docs/USER_GUIDE.md','docs/INTEGRATION.md','docs/CAPABILITIES.md','docs/MAINTENANCE.md','docs/VALIDATION.md'])if(!existsSync(join(root,required)))fail(`缺少交付文件：${required}`);
  const sdkRoot=join(root,'assets/customizer-sdk');const sdk=json(join(sdkRoot,'manifest.json'));
  for(const path of ['START.md','install.cmd','scripts/assist.mjs','scripts/review.mjs','templates/ui-handoff.md','templates/reuse.md','assets/customizer-sdk/use.mjs','assets/customizer-sdk/examples/Overview.tsx','assets/customizer-sdk/examples/Overview.vue','assets/customizer-sdk/examples/overview.css']) {
    if(!existsSync(join(root,path)))fail('缺少工作流接入文件：'+path);
  }
  const widgets=json(join(sdkRoot,'components.json'));
  if(!metadata.widgetVersion||sdk.widgetVersion!==metadata.widgetVersion||widgets.version!==metadata.widgetVersion)fail('可视化组件版本记录不一致。');
  for(const name of ['core','client','presets','react','vue','widgets-react','widgets-vue','widgets-shared']){
    const version=name.startsWith('widgets-')?metadata.widgetVersion:metadata.customizerSdkVersion;
    if(sdk.files?.filter(item=>item.file==='visual-customizer-'+name+'-'+version+'.tgz').length!==1)fail('缺少或重复的组件包：'+name);
  }
  if(sdk.version!==metadata.customizerSdkVersion||!Array.isArray(sdk.files)||sdk.files.length===0)fail('SDK附件版本或清单无效。');
  for(const item of sdk.files){if(typeof item.file!=='string'||!/^[-a-z0-9.]+\.tgz$/.test(item.file)||digest(readFileSync(join(sdkRoot,item.file)))!==item.sha256)fail('SDK附件校验和不匹配。');}
  const checked=spawnSync(process.execPath,[join(root,'scripts/catalog.mjs'),'check'],{encoding:'utf8',windowsHide:true,maxBuffer:1024*1024});if(checked.status!==0)fail(`能力目录检查失败：${(checked.stderr||checked.stdout).slice(0,2000)}`);
  for(const required of ['scripts/skills.mjs','catalog/skill-integrations.json','docs/SKILLS.md','references/skill-routing.md'])if(!existsSync(join(root,required)))fail(`缺少Skills融合文件：${required}`);
  const skillCheck=spawnSync(process.execPath,[join(root,'scripts/skills.mjs'),'check'],{encoding:'utf8',windowsHide:true,maxBuffer:1024*1024});if(skillCheck.status!==0)fail(`Skills融合文档检查失败：${(skillCheck.stderr||skillCheck.stdout).slice(0,2000)}`);
  const current=hashes(root);if(existsSync(join(root,'checksums.json'))){const expected=json(join(root,'checksums.json'));const actual={...current};delete actual['checksums.json'];if(JSON.stringify(actual)!==JSON.stringify(expected.files))fail('分享包校验和不匹配；请重新生成包，不要覆盖安装。');}
  return{ok:true,name:NAME,version:metadata.version,fileCount:Object.keys(current).length};
}
export function install({source=ROOT,home=homedir()}={}){
  const checked=verify(source);mkdirSync(home,{recursive:true});home=realpathSync(home);
  const target=resolve(home,'.agents','skills',NAME);const stagingRoot=resolve(home,'.agents','workflow-staging');const backupRoot=resolve(home,'.agents','skill-backups',NAME);
  for(const path of [target,stagingRoot,backupRoot])noLinks(home,path);
  let previous;let backup;
  if(existsSync(target)){
    if(!existsSync(join(target,MARKER)))fail('目标目录已有未受本安装器管理的内容，保留原样。');
    previous=json(join(target,MARKER));if(previous.name!==NAME)fail('安装标记名称不匹配。');
    if(readdirSync(target).some(name=>name!==MARKER&&!TOP.has(name)))fail('已安装目录包含本地新增文件，保留原样。');
    const current=hashes(target);if(JSON.stringify(current)!==JSON.stringify(previous.files))fail('已安装工作流有本地修改，保留原样；先审查差异。');
    const comparable=value=>{const next={...value};delete next['checksums.json'];return JSON.stringify(next);};
    if(comparable(current)===comparable(hashes(source)))return{...checked,status:'unchanged',target};
    if(previous.version===checked.version)fail('同版本内容发生变化，请更新版本及CHANGELOG后再安装。');
    const versionParts=value=>value.split('.').map(Number);const before=versionParts(previous.version);const after=versionParts(checked.version);for(let i=0;i<3;i++){if(after[i]>before[i])break;if(after[i]<before[i])fail('拒绝静默降级安装。');}
  }
  mkdirSync(stagingRoot,{recursive:true});const stage=join(stagingRoot,`${NAME}-${randomUUID()}`);noLinks(home,stage);mkdirSync(stage);
  for(const path of files(source)){const destination=join(stage,path);if(!inside(stage,destination))fail('包路径越界。');mkdirSync(dirname(destination),{recursive:true});copyFileSync(join(source,path),destination);}
  verify(stage);const manifest={name:NAME,version:checked.version,files:hashes(stage)};writeFileSync(join(stage,MARKER),JSON.stringify(manifest,null,2)+'\n');
  mkdirSync(dirname(target),{recursive:true});
  if(previous){mkdirSync(backupRoot,{recursive:true});backup=join(backupRoot,`${previous.version}-${Date.now()}-${randomUUID().slice(0,8)}`);noLinks(home,backup);renameSync(target,backup);}
  try{renameSync(stage,target);}catch(error){if(backup&&!existsSync(target))renameSync(backup,target);throw error;}
  return{...checked,status:previous?'updated':'installed',target,...(backup?{backup}:{})};
}

const crcTable=Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function crc32(buffer){let c=0xffffffff;for(const byte of buffer)c=crcTable[(c^byte)&255]^(c>>>8);return(c^0xffffffff)>>>0;}
export function makeZip(entries){const local=[];const central=[];let offset=0;for(const[name,content]of entries){if(name.includes('..')||name.startsWith('/')||name.includes('\\'))fail('非法ZIP路径');const filename=Buffer.from(name);const data=Buffer.isBuffer(content)?content:Buffer.from(content);const crc=crc32(data);const header=Buffer.alloc(30);header.writeUInt32LE(0x04034b50,0);header.writeUInt16LE(20,4);header.writeUInt16LE(0x800,6);header.writeUInt16LE(33,12);header.writeUInt32LE(crc,14);header.writeUInt32LE(data.length,18);header.writeUInt32LE(data.length,22);header.writeUInt16LE(filename.length,26);local.push(header,filename,data);const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50,0);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(0x800,8);c.writeUInt16LE(33,14);c.writeUInt32LE(crc,16);c.writeUInt32LE(data.length,20);c.writeUInt32LE(data.length,24);c.writeUInt16LE(filename.length,28);c.writeUInt32LE(offset,42);central.push(c,filename);offset+=header.length+filename.length+data.length;}
  const tail=Buffer.alloc(22);tail.writeUInt32LE(0x06054b50,0);tail.writeUInt16LE(entries.length,8);tail.writeUInt16LE(entries.length,10);tail.writeUInt32LE(central.reduce((sum,b)=>sum+b.length,0),12);tail.writeUInt32LE(offset,16);return Buffer.concat([...local,...central,tail]);
}
export function pack({source=ROOT,out=resolve(ROOT,'..','artifacts','workflow')}={}){const checked=verify(source);mkdirSync(out,{recursive:true});const sourceHashes=hashes(source);delete sourceHashes['checksums.json'];const entries=Object.keys(sourceHashes).map(path=>[`${NAME}/${path}`,readFileSync(join(source,path))]);entries.push([`${NAME}/checksums.json`,JSON.stringify({version:checked.version,files:sourceHashes},null,2)+'\n']);const archive=join(out,`${NAME}-${checked.version}.zip`);const content=makeZip(entries);writeFileSync(archive,content);writeFileSync(`${archive}.sha256`,`${digest(content)}  ${NAME}-${checked.version}.zip\n`);return{...checked,archive,sha256:digest(content),bytes:content.length};}

function argumentsMap(args){const out={};for(let i=0;i<args.length;i+=2){if(!args[i]?.startsWith('--')||!args[i+1]||args[i+1].startsWith('--'))fail('参数应为 --name value。');out[args[i].slice(2)]=args[i+1];}return out;}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){try{const command=process.argv[2];const opts=argumentsMap(process.argv.slice(3));if(Object.keys(opts).some(key=>!['home','out','source'].includes(key)))fail('未知参数');let result;if(command==='verify')result=verify(opts.source?resolve(opts.source):ROOT);else if(command==='install')result=install({source:opts.source?resolve(opts.source):ROOT,home:opts.home?resolve(opts.home):homedir()});else if(command==='pack')result=pack({source:opts.source?resolve(opts.source):ROOT,out:opts.out?resolve(opts.out):undefined});else fail('用法: node scripts/manage.mjs verify | install [--home PATH] | pack [--out DIR]');console.log(JSON.stringify(result,null,2));}catch(error){console.error(JSON.stringify({ok:false,error:error.message}));process.exitCode=1;}}
