# 参与开发

建议先阅读 [README](README.md) 和 [P2 设计提案](docs/P2.md)。提交问题时说明复现条件、预期结果、实际表现及应用版本。请使用可公开分享的最小示例。

## 常用入口

| 变更范围 | 实现位置 | 本机验证 |
| --- | --- | --- |
| 桌面端 | `src/renderer`、`src/desktop`、`src/shared` | `npm run verify` |
| React / Vue 组件 | `sdk/packages` | `npm run sdk:install`、`npm --prefix sdk test`、`npm --prefix sdk run build` |
| 前端工作流 | `resources/01 工作流/前端自动化开发/0.5.0` | `npm run workflow:verify`、`npm run workflow:test` |
| 版本与打包 | `scripts`、`electron-builder.yml` | `npm run package:win`、`npm run test:packaged` |
| 操作说明 | `docs` | `npm run manual`、`npm run test:manual` |

## 提交前

- 在自己的分支修改，保留已有未提交的工作。说明解决的问题、验证方法和已知限制。界面变更附脱敏前后对比图。
- 新能力同步更新 README、使用手册和相应测试。使用模拟服务的测试应标出模拟边界。真实模型测试需要作者自行核对权限和费用。
- 更新组件与工作流时请读 [SDK 说明](sdk/README.md)。工作台在运行前校验随包资源。只能在核实源码、版本、授权和内容后刷新清单。不要为了通过校验而跳过摘要检查。
- 不提交业务工程、个人笔记、登录信息、依赖目录、用户配置、安装程序和自动测试目录。随包的八个可安装组件归档属于版本化的内置资源，改动时同时提交可重建的源码与清单。
- 新发行版本应保留程序、资源和数据库的兼容性。对新增外部工具，注明访问范围、失败处理、撤销方式以及隔离测试。
- 仅提交有权按本项目许可贡献的内容。发现权限或隐私问题时请按 [SECURITY.md](SECURITY.md) 处理。

## 同步功能清单

更改用户可见的功能、路径或约束时，请同时维护[功能清单和本版记录](docs/功能清单维护.md)。构建安装包会校验登记信息、表格内容及工作台操作入口。
