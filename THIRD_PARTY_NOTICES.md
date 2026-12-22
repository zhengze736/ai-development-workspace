# 第三方许可与来源

[MIT 许可](LICENSE)适用于本仓库作者有权授权的原创代码、工作流、岗位模板、文档、示例以及图标。第三方作品保留各自版权和许可。产品名称用来说明兼容性，未表示相关厂商背书。

## 随源码提供

| 项目 | 内容 | 许可与位置 |
| --- | --- | --- |
| Anthropic Skills | frontend-design、webapp-testing、mcp-builder | 每个目录含原始 LICENSE.txt 与 UPSTREAM.md，固定来源见[随包技能来源](docs/授权/随包技能来源.md) |
| Archify | P2 交互图使用的内嵌查看器 | [MIT 许可及版权声明](docs/授权/Archify-LICENSE.txt)。图源和提案文字由本项目提供 |
| CodeGraph | 索引工具的许可文本 | [MIT](docs/授权/CodeGraph-LICENSE.txt)，程序由构建步骤单独取得 |
| Node.js | 随 CodeGraph 提供的运行时许可文本 | [Node.js 及其所含依赖](docs/授权/Node-runtime-LICENSE.txt) |

## 构建时获取

工作台依赖 Electron、React、Lucide、Babel、Vue 编译器等。组件库使用 React、Vue、ECharts 和 Ajv 等依赖。版本与内容校验值见[工作台锁文件](package-lock.json)和 [SDK 锁文件](sdk/package-lock.json)。`scripts/notices.mjs` 根据安装后的依赖生成第三方声明，随 Windows 程序一起分发。Electron 的运行时和 Chromium 的许可保留在发行目录。

`npm run tools:prepare` 从 [CodeGraph 官方发行版](https://github.com/colbymchenry/codegraph/releases/tag/v1.6.7) 获取指定的 Windows x64 运行时，校验后用于本地索引。Obsidian、Orca、Codex、DeepSeek Harness、Antigravity 及外部模型没有作为本项目的原创软件分发，需另行取得并遵守对应产品的使用条件。

## 再分发

分发 SDK 时保留包内 LICENSE。分发其他依赖、上游技能或生成的查看器时同时保留对应的许可文本。导入、训练、生成或同步的个人资料、客户数据及商业素材不因使用本程序而自动获得开源许可。

## 本机记忆服务

使用 [Enquire MCP](https://github.com/oomkapwn/enquire-mcp) 3.11.6（MIT）。构建时通过单独锁文件获取，关闭可选依赖与安装脚本。随安装包提供的程序位于 `resources/obsidian-3.11.6/runtime`，同目录的 `THIRD-PARTY-NOTICES.txt` 包含构建实际使用的第三方许可。仓库不含笔记库、令牌或用户配置。
