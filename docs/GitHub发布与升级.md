# 从源码到 Windows 安装包

## 建议的发布顺序

1. 在独立 Git 分支核对版本号、公开文件范围与第三方许可。更新应用版本使用 `npm run version:prepare -- 0.8.1`，示例版本号请换成本次目标。工作流和组件库版本独立管理。
2. 用仓库根目录的锁文件执行 `npm ci`，再运行 `npm run tools:prepare` 和 `npm run sdk:install`。可用 `ADW_CODEGRAPH_ARCHIVE` 指定与构建脚本摘要一致的官方 CodeGraph ZIP。
3. 执行 `npm run verify:all`、`npm run manual` 和 `npm run test:manual`。浏览器和桌面测试要求可用的 Windows 桌面环境和 Edge。真实账号测试单独选择，避免使用用户资料和客户工程。
4. 运行 `npm run package:win`、`npm run test:packaged` 和 `npm run share`。结果在 `delivery/版本号`。只有源代码应进入 Git 历史，安装包和校验文件放在 Release 附件中。
5. 需要轻量版时运行 `npm run package:github` 和 `npm run test:github`。轻量版只打入五项内置资料。不要用生成的轻量版介绍覆盖仓库首页。
6. 在目标仓库核对分支与提交后创建 Release 草稿。上传需要分发的安装程序与对应 `.sha256`，按发布策略审核后再发布。代码推送、发布安装包和更改仓库可见性各自独立。

## 发行版隔离

| 类型 | 安装文件名 | 文档和本机应用数据目录名 |
| --- | --- | --- |
| 开源完整版 | `AI-Development-Workspace-Open-Setup-版本号.exe` | `AI Development Workspace Open` |
| 轻量版 | `AI-Development-Workspace-Community-Setup-版本号.exe` | `AI Development Workspace Community` |

完整版本默认使用本项目的 GitHub 仓库作为可选更新源。未选择启动检查时不会自动获取更新。检查更新使用公开的 GitHub Releases API。私密仓库请登录 GitHub 后取得文件，在工作台选择本机更新包。安装程序和同名校验文件放在同一目录。确认产品名、版本、发布方和摘要再安装。

## 本机维护工具

公开源码的 npm 命令不会读取维护者的本机更新策略，也不默认覆盖安装。`scripts/Apply-LocalRelease.ps1`、`scripts/Prune-Releases.ps1` 和 `scripts/profile-integrity.mjs` 保留了可选的本机安装维护逻辑，限制在开源完整版及指定 Windows 用户。只有本机显式配置且用户主动执行维护脚本时才会生效。脚本依赖未修改的旧版解包目录。升级前应独立备份文档资料、工作台用户数据和工程目录。备份与覆盖程序文件不能代替工程版本控制。

## 发布前检查

- 新 Git 克隆能安装、验证、启动和构建，资源检查无需任何机器特有的绝对路径。
- 仓库中没有真实任务、账号、内部网地址、同步目录、开发者私有配置或机器上的授权信息。
- SDK、随包技能和第三方许可完整，截图使用隔离材料。文档区分已有功能和待实现方案。
- 核验 Release 文件名、校验值、产品名称和版本。未签名包明确注明未签名。
