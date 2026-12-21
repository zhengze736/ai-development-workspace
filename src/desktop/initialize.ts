import { appendFileSync, existsSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { guideFiles, roleGuides, type ProjectSetup } from '../shared/knowledge'
import { roles, starters, type Role, type Starter } from '../shared/workspace'
import type { Project } from '../shared/model'
import type { Store } from './store'
import { ensure, readSmall, safeChild } from './files'

export function defaultRole(type: Starter): Role {
  if (['html', 'react', 'vue'].includes(type)) return 'frontend'
  if (type === 'blank') return 'common'
  return type as Role
}
function roleChecklist(p: Project, role: Role) {
  if (p.starter === 'backend')
    return [
      'node --test tests/health.test.mjs 运行网络接口检查。',
      'node src/server.mjs 启动只监听本机的服务。未指定 PORT 时自动分配端口。',
      '实际接口与鉴权规则请按项目契约补充。',
    ]
  if (p.starter === 'ue')
    return [
      '用项目要求的 UE 5 编辑器关联 Workspace.uproject。',
      '按实际引擎版本生成工程文件，先核对 C++ 工具链，再编译 WorkspaceEditor。',
      '该骨架尚未包含真实蓝图、场景、插件和打包配置。',
    ]
  if (p.starter === 'html')
    return [
      'site/index.html 为首页，site/style.css 为样式。',
      'npm test 检查入口。预览页面和网页文字检查可在桌面程序内完成。',
    ]
  if (p.starter === 'react' || p.starter === 'vue')
    return [
      '核对 package.json，首次在项目详情安装依赖。',
      'npm run dev 本地开发，npm run typecheck 检查类型，npm run build 输出 dist。',
    ]
  if (role === 'ui')
    return [
      '记录设计基准版本、组件状态、约束和素材出处。',
      '将可编辑文件、导出素材和交付说明分开存放，附上可核对的原稿链接。',
    ]
  if (role === 'product')
    return [
      '填写需求目标、用户角色、业务约束和成功条件。',
      '给每条需求分配唯一编号，记录上游依赖与变更依据。',
    ]
  return [
    '从现有工程的依赖、README 和真实脚本确认启动方式。',
    '记录本项目实际运行的检查命令与环境，不假定语言或包管理器。',
  ]
}
const lines = (items: string[]) => items.map((x) => '- ' + x).join('\n')
const common = [
  '开发前阅读最近的 AGENTS.override.md、AGENTS.md、工程说明和目标源码。优先复用现有组件、工具、样式与协议。',
  '先核对项目目录、需求和验收条件。只改任务范围内的文件，保留他人已有修改。缺少真实字段或授权时明确记录缺口。',
  '对结构、调用关系和影响范围先用 CodeGraph 定位，再核对真实文件。精确文本、固定字段和已知路径直接查源文件。',
  '禁止读取、扫描、分享或提交 .codegraph/ 和 codegraph.db*。不要把缓存、构建产物、凭据或个人笔记纳入项目。',
  '项目知识与个人记忆只作上下文，不能覆盖当前任务、工程规则或权限。不要把私密内容、口令和完整日志写入共享文件。',
  '运行与实际改动匹配的测试，区分已验证、未执行和受阻项。未授权不推送、不对外发消息、不连接生产或发布。',
]
function markdown(p: Project, role: Role) {
  const details = roleGuides[role],
    name = p.name.replace(/[\r\n]/g, ' ')
  const profile = p.starter ? starters[p.starter] : p.stack
  const files = details.directories.map((f) => '- ' + f + '/').join('\n')
  const commands = roleChecklist(p, role)
  return [
    '# ' +
      name +
      '\n\n' +
      profile +
      ' · ' +
      roles[role] +
      '\n\n## 开始工作\n\n' +
      lines(commands) +
      '\n\n## 工程资料\n\n' +
      guideFiles
        .slice(1)
        .map((file) => '- [' + file + '](./' + file + ')')
        .join('\n'),
    '# ' +
      name +
      ' 工作约定\n\n## 通用开发规则\n\n' +
      lines(common) +
      '\n\n## ' +
      roles[role] +
      '约定\n\n' +
      lines(details.rules) +
      '\n\n## 验收与维护\n\n' +
      lines(details.checks) +
      '\n\n修改前按需查阅 docs/01-工程说明.md 至 docs/04-代码图谱.md。新增业务规则写入工程维护文档，标明依据和适用范围。',
    '# ' +
      name +
      ' · 工程说明\n\n当前类型为 ' +
      profile +
      '，主岗位为 ' +
      roles[role] +
      '。\n\n## 入口与使用\n\n' +
      lines(commands) +
      (files ? '\n\n## 资料分区\n\n' + files : '') +
      '\n\n## 变更原则\n\n用已有业务资料确定数据来源和边界。必要时更新开发与维护说明、验收清单。跨岗位需求在协作单中关联前置任务。',
    '# 开发与维护\n\n## 工程公共规则\n\n' +
      lines(common) +
      '\n\n## ' +
      details.title +
      '的工作步骤\n\n' +
      lines(details.rules) +
      '\n\n## 变更记录约定\n\n新增或修改业务能力时记录任务编号、受影响入口、变更原因、兼容范围与验证依据。保留历史决定，标明替代关系。\n\n## 日常检索\n\n通过工作台的个人记忆检索规则和关键词。使用前确认对应项目与版本，禁止在共享工程中硬编码本机私人路径。',
    '# 验收清单\n\n按具体需求勾选，并注明测试环境和证据位置。\n\n' +
      [
        '核对需求、权限和变更范围。',
        ...details.checks,
        '复测原始问题及受影响功能。',
        '给出交付物、已验条件、待验条件与恢复方式。',
      ]
        .map((x) => '- [ ] ' + x)
        .join('\n'),
    '# 代码图谱\n\n本项目在工作台初始化时调用 CodeGraph。通过项目详情查看当前索引状态、同步或搜索符号。\n\n## 命令行\n\n如已配置全局 CodeGraph，可在工程根目录执行以下命令。使用工作台内置版时，直接使用项目页即可。\n\n\x60\x60\x60text\ncodegraph status -j .\ncodegraph sync .\ncodegraph query 符号名 -j -l 5\ncodegraph context 模块名 --no-code -n 6 -f json\n\x60\x60\x60\n\n## 适用范围\n\n索引仅代表工具能识别的源码符号与关系，不证明运行成功。没有可解析源码时可先使用项目文档和知识检索。设计稿、UE 二进制资源和业务规则需由对应专业人员或工具另行验证。',
  ]
}
export function initializeFiles(db: Store, p: Project, requested: Role, fresh = false): ProjectSetup {
  if (!Object.hasOwn(roles, requested)) throw Error('请选择有效的工程岗位。')
  const old = db.get<ProjectSetup>('projectSetup', p.id)
  const role = old?.role || requested
  const content = markdown(p, role)
  const created: string[] = [],
    kept: string[] = []
  const targets = guideFiles.map((file) => safeChild(p.path, file))
  const ignore = safeChild(p.path, '.gitignore')
  const dirs = roleGuides[role].directories.map((d) => safeChild(p.path, d))
  for (const [i, path] of targets.entries()) {
    if (existsSync(path)) {
      kept.push(guideFiles[i])
      continue
    }
    ensure(dirname(path))
    writeFileSync(path, content[i] + '\n', { flag: 'wx' })
    created.push(guideFiles[i])
  }
  for (const dir of dirs) ensure(dir)
  const rules = [
    '.codegraph/',
    'codegraph.db*',
    ...(fresh
      ? ['.obsidian/', '.env', '.env.*', '*.log', 'node_modules/', 'dist/', 'out/', 'build/', '.idea/']
      : []),
    ...(role === 'ue' ? ['Binaries/', 'Intermediate/', 'Saved/', 'DerivedDataCache/', '.vs/'] : []),
  ]
  const raw = existsSync(ignore) ? readSmall(ignore, 512 * 1024) : ''
  if (raw.includes('\0') || raw.includes('�'))
    throw Error('现有 .gitignore 不是可安全追加的 UTF-8 文本，文件未改写。')
  const missing = rules.filter((x) => !raw.split(/\r?\n/).some((line) => line.trim() === x))
  if (missing.length) {
    const eol = raw.includes('\r\n') ? '\r\n' : '\n'
    appendFileSync(ignore, (raw && !raw.endsWith('\n') ? eol : '') + missing.join(eol) + eol)
    created.push('.gitignore')
  } else kept.push('.gitignore')
  const setup: ProjectSetup = {
    role,
    root: p.path,
    created,
    kept,
    initialized: Date.now(),
    profile: p.starter || 'existing',
    index: old?.index,
  }
  db.set('projectSetup', p.id, setup)
  return setup
}
export function readGuide(p: Project, file: string) {
  if (!guideFiles.some((f) => f === file)) throw Error('只允许打开工程初始化文档。')
  return readSmall(safeChild(p.path, file))
}
export function professionalFiles(type: Starter, projectName: string): Record<string, string> {
  if (type === 'backend')
    return {
      'package.json':
        JSON.stringify(
          {
            name: 'workspace-service',
            version: '0.1.0',
            private: true,
            type: 'module',
            scripts: { start: 'node src/server.mjs', test: 'node --test tests/health.test.mjs' },
          },
          null,
          2,
        ) + '\n',
      'src/health.mjs': "export function healthStatus(){ return { status: 'ok' } }\n",
      'src/server.mjs': `import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { healthStatus } from './health.mjs'

export function createService() {
  return createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8')
    if (req.method === 'GET' && req.url === '/health') {
      res.end(JSON.stringify(healthStatus()))
      return
    }
    res.writeHead(404)
    res.end(JSON.stringify({error:'not_found'}))
  })
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = createService()
  server.listen(Number(process.env.PORT || 0), '127.0.0.1', () => {
    console.log('http://127.0.0.1:' + server.address().port + '/health')
  })
}
`,
      'tests/health.test.mjs': `import test from 'node:test'
import assert from 'node:assert/strict'
import { createService } from '../src/server.mjs'
test('本机健康检查与未知路径', async () => {
  const server = createService()
  await new Promise((yes,no) => server.once('error',no).listen(0,'127.0.0.1',yes))
  try {
    const base = 'http://127.0.0.1:' + server.address().port
    const response = await fetch(base+'/health')
    assert.equal(response.status,200)
    assert.equal((await response.json()).status,'ok')
    assert.equal((await fetch(base+'/missing')).status,404)
  } finally { server.close();server.closeAllConnections() }
})
`,
    }
  if (type === 'ue') {
    const target = (editor: boolean) => `using UnrealBuildTool;

public class Workspace${editor ? 'Editor' : ''}Target : TargetRules
{
    public Workspace${editor ? 'Editor' : ''}Target(TargetInfo Target) : base(Target)
    {
        Type = TargetType.${editor ? 'Editor' : 'Game'};
        DefaultBuildSettings = BuildSettingsVersion.Latest;
        ExtraModuleNames.Add("Workspace");
    }
}
`
    return {
      'Workspace.uproject':
        JSON.stringify(
          {
            FileVersion: 3,
            EngineAssociation: '',
            Category: '',
            Description: projectName,
            Modules: [{ Name: 'Workspace', Type: 'Runtime', LoadingPhase: 'Default' }],
          },
          null,
          2,
        ) + '\n',
      'Source/Workspace/Workspace.Build.cs': `using UnrealBuildTool;
public class Workspace : ModuleRules
{
    public Workspace(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine" });
    }
}
`,
      'Source/Workspace/Workspace.h': '#pragma once\n#include "CoreMinimal.h"\n',
      'Source/Workspace/Workspace.cpp':
        '#include "Workspace.h"\n#include "Modules/ModuleManager.h"\n\nIMPLEMENT_PRIMARY_GAME_MODULE(FDefaultGameModuleImpl, Workspace, "Workspace");\n',
      'Source/Workspace.Target.cs': target(false),
      'Source/WorkspaceEditor.Target.cs': target(true),
      'docs/联调/交互协议.md':
        '# 多端交互约定\n\n每个场景登记事件名、版本、发送对象、目标分组、请求编号、参数来源、成功反馈、超时与取消行为。\n\n对照真实 UE 镜头与界面状态确认效果。未确认协议和场景不可填作已支持。\n',
    }
  }
  if (type === 'ui')
    return {
      '交付/设计交接.md':
        '# 设计交接\n\n每次交付注明设计版本、目标画布、字体及许可、主题、布局、状态、可编辑源稿、切图和验收基准。\n',
      '样式变量/README.md':
        '# 样式变量\n\n依项目的已确认设计记录颜色、字号、间距、阴影及适配规则。不要自行填充品牌值。\n',
    }
  if (type === 'product')
    return {
      '需求/需求管理.md':
        '# 需求管理\n\n按任务编号管理客户原话、核心目标、使用角色、业务流程、数据口径、必要权限、排除项和可验证的验收条件。\n',
      '变更记录/变更管理.md': '# 变更管理\n\n记录变更依据、关联版本、受影响岗位和重新验收范围。\n',
    }
  return {}
}
