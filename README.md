# AI Development Workspace

[客户端重连、失败重发、个人记忆和 Orca 协作](docs/客户端重连与记忆.md) · [工作台功能清单](docs/工作台功能清单.xlsx)

从首页「连接检查」开始。选好项目后，可用「岗位接力」组织产品、设计与验收建议，审核后转入开发。更多入口在左侧「更多功能」。已有项目和任务请在「AI 与设置 → 文件位置」核对并备份。

让团队的工作流、组件和经验进入下一次开发，并用真实文件与验收记录检查交付结果。

AI Development Workspace 是 Windows 本地桌面应用。你可以在工作台内发起任务，也可以留在 Codex、DeepSeek Harness、Antigravity 或 Orca 开发，回到工作台核对改动。自己的项目、工作台数据和模型账号分别管理。

[快速上手](docs/AI%20收录与团队使用.md) · [完整使用手册](docs/使用手册.md) · [开发与测试](docs/维护与验收.md) · [P2 设计提案](docs/P2.md) · [GitHub Releases](https://github.com/zhengze736/ai-development-workspace/releases) · [MIT](LICENSE)

![工作台从隔离示例工程中提取可复用组件与调用位置](docs/操作图/91-components.png)

**多岗位协作**　先在前端项目详情关联后端，再回工作台点 **跨工程协作**。用现有项目先选 **仅联调现有工程**。需要征求不同意见时用 **多人讨论**。外部工具在 **本机工具** 中按需连接，缺少时先自行安装，再点 **一键连接**。详见[协作与本机工具](docs/P2.2-协作与本机工具.md)。

## 用一条需求开始开发

选择项目、前端岗位和 Codex，输入需求，点击 **从需求开始**。核对计划后，工作台调用本机 Codex 开发，执行已确认的构建命令和网页操作，检查失败时最多自动修复两次。最后打开实际页面，逐项确认效果。也可以使用「仅检查现有工程」，无需模型账号。

[从需求到预览验收](docs/P2.1-从需求到验收.md) · [下载工作台功能清单](docs/工作台功能清单.xlsx) · [更新清单](docs/功能清单维护.md)

## 第一次使用

1. **安装或从源码启动。** Windows x64 安装文件见 [Releases](https://github.com/zhengze736/ai-development-workspace/releases)。找不到所需版本时可以直接使用下方的源码构建方法。安装前核对发布者、版本和 SHA-256。目前提供的本地构建未做代码签名。
2. **添加项目。** 选择一个自己有权限的工程。已有项目可保留原有规则和目录。也支持从本机 Orca 关联 Git 工作树。
3. **收录一份经验。** 打开「研发资产库 → AI 收录」，粘贴经验或选择文件。核对发送内容，选择已配置的模型。也能手动编写或导入。
4. **在真实需求中复用。** 点击「保存并使用」，核对任务中的资料版本和验收条件。希望直接在另一个 AI 客户端查询时，先在「客户端接入」中授权，并在客户端调用 `adw_list` 检查。
5. **复核结果。** 外部客户端开发前先记录基线。开发后检查文件变化、指定组件的引用和实际测试结果。验收后可以按项目开启经验整理，确认后再复用。

试试在「AI 收录」粘贴这段示例规则。

> 设备表格跨页保留选择，用业务编号识别行。重新排序后保持选择，切换作业区时清空。请生成可操作的验收条件。

![核对资料名称、岗位、实际用法和验收要点](docs/操作图/101-result.png)

## 从源码启动

建议 Windows 10/11 x64、Node.js 24、npm 和 Git。使用仓库根目录打开 WebStorm。首次安装需要访问 npm、Electron 和 CodeGraph 的下载源。

```powershell
git clone https://github.com/zhengze736/ai-development-workspace.git
cd ai-development-workspace
npm ci
npm run tools:prepare
npm run dev
```

`tools:prepare` 下载并校验指定版本的 Windows CodeGraph 运行时。已有对应官方压缩包时可将 `ADW_CODEGRAPH_ARCHIVE` 指向该文件。只浏览资产或使用本地组件时无需购买模型服务。模型操作需要自行配置客户端或本机兼容接口，外部模型可能联网并计费。

### 选择发行版

| 发行版 | 内置资料 | Windows 数据目录名 |
| --- | --- | --- |
| Open · 开源完整版 | 17 项，包含完整前端工作流、公共组件库、岗位模板、技能与本机工具 | `AI Development Workspace Open` |
| Community · 轻量版 | 5 项，包含三份上游技能、项目体检、工作台资料服务 | `AI Development Workspace Community` |

两种发行版均从本仓库构建，使用各自的安装标识、资料和数据库。旧版 `AI Development Workspace` 的资料不会被自动导入。跨环境复用请通过「导出组合 / 导入组合」或指定的同步目录。接收方需自行核对内容和重新授权。

## 源码地图

| 想了解的能力 | 从这里开始 |
| --- | --- |
| 桌面界面、资料库、任务、设置 | [src/renderer](src/renderer) |
| Electron 本机服务、SQLite、执行器、验收 | [src/desktop](src/desktop) |
| 任务、岗位、资料和进程间接口 | [src/shared](src/shared) |
| 可安装的前端工作流 0.5.0 | [使用入口](resources/01%20工作流/前端自动化开发/0.5.0/START.md) · [执行脚本](resources/01%20工作流/前端自动化开发/0.5.0/scripts) |
| React 与 Vue 组件、布局内核、数据协议 | [8 个 SDK 包的源码与测试](sdk/README.md) · [接入示例](resources/02%20组件库/公共可视化组件库/0.3.0/examples) |
| 其他岗位工作流、样式、Skills、插件、MCP | [resources](resources) · [资源接入规范](docs/资源接入规范.md) |
| 模型整理、历史提炼和团队目录同步 | [整理服务](src/desktop/organizer.ts) · [提炼服务](src/desktop/experience.ts) · [同步服务](src/desktop/team-sync.ts) |
| Orca、工作台的只读 MCP、DeepSeek 桌面扩展 | [Orca](src/desktop/orca.ts) · [MCP](src/desktop/client-tools.ts) · [DeepSeek](integrations/deepseek) |
| 原始图标、说明及回归测试 | [品牌文件](src/brand) · [文档](docs) · [测试](tests) |

完整前端工作流之外的岗位流程含起步模板。复杂 UE 工程、真实硬件、企业 API、模型服务、代码签名和生产环境需要使用方自行接入。仓库不包含业务项目、账号、用户记忆、任务数据库和本机升级偏好。

## 校验与构建

```powershell
npm run compare:resources
npm run sdk:install
npm run verify:all
npm run package:win
npm run test:packaged
npm run share
```

- `npm run verify` 运行工作台的静态检查、单元和隔离桌面测试。`verify:all` 额外运行前端工作流和 SDK 测试、重建八个包并比对内容。
- `npm run package:win` 生成开源完整版安装程序。`npm run share` 生成 Windows 交付包、源码包和校验文件。输出在 `delivery/版本号/`。
- `npm run package:github` 和 `npm run test:github` 单独构建、检查 Community。命令本身不会向仓库发布文件。
- 常规回归使用隔离的示例数据与模拟模型。名称含 `live` 的专项测试可能访问真实服务。请先阅读相应测试文件和[安全说明](SECURITY.md)。

## 研发方向

**v0.12.0** 已支持单工程和前后端跨工程协作、多人讨论、独立复核及本机预览。客户端重连、原轮次重发与 Obsidian MCP 入口见[连接指南](docs/客户端重连与记忆.md)。客户环境发布和生产审批仍属后续范围。

[![P2 设计提案](docs/design/p2.png)](docs/P2.md)

## 贡献与许可

请阅读 [贡献说明](CONTRIBUTING.md)、[安全与隐私](SECURITY.md) 和 [版本发布说明](docs/GitHub发布与升级.md)。原创代码与文档采用 [MIT](LICENSE)。第三方组件、技能与运行时按[各自的许可](THIRD_PARTY_NOTICES.md)分发。
