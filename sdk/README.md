# 可视化组件 SDK

版本 0.3.0，包含八个可独立构建的包。源码、测试和开发依赖在本目录内维护。应用携带的安装归档放在 [组件库](../resources/02%20组件库/公共可视化组件库/0.3.0/) 以及 [前端工作流附件](../resources/01%20工作流/前端自动化开发/0.5.0/assets/customizer-sdk/) 中，派发工作流时可以离线携带。

| 包目录 | 职责 |
| --- | --- |
| [core](packages/core/src) | 页面结构、组件注册、布局和操作校验 |
| [client](packages/client/src) | 自定义命令和网关通信客户端 |
| [presets](packages/presets/src) | 预设、数据源配置和演示数据 |
| [react](packages/react/src) | React 宿主、画布和助手接入 |
| [vue](packages/vue/src) | Vue 宿主与画布 |
| [widgets-shared](packages/widgets-shared/src) | 表格、表单、状态及图表的公共逻辑 |
| [widgets-react](packages/widgets-react/src) | React 可视化组件 |
| [widgets-vue](packages/widgets-vue/src) | Vue 可视化组件 |

## 从源码重建

在仓库根目录运行以下命令，建议使用 Node.js 24 和 npm 11。

```powershell
npm ci
npm run sdk:install
npm run sdk:verify
npm --prefix sdk run test:consumer
```

`sdk:verify` 会进行类型检查、组件单元测试、打包，并将八个归档内的文件与工作台内置版本逐一对照。不同 npm 版本可能产生不同的压缩封装，因此同时检查解包后的内容。消费者测试将八个包安装到全新的临时项目，执行 React 和 Vue 的服务端渲染检查。它会安装外部依赖，需要 npm 访问权限。

## 在项目中使用

[组件库接入说明](../resources/02%20组件库/公共可视化组件库/0.3.0/README.md) 包含安装命令、数据绑定责任和样式入口。参照 [React 示例](../resources/02%20组件库/公共可视化组件库/0.3.0/examples/Overview.tsx) 或 [Vue 示例](../resources/02%20组件库/公共可视化组件库/0.3.0/examples/Overview.vue) 选择本项目需要的组件。示例数据需换成真实业务接口。语音、ASR、TTS 和外部模型服务由宿主根据实际环境配置。

## 维护发行附件

1. 在 `sdk/packages` 修改实现并补充测试。真正改变 API 或发布新组件版本时，先同步版本目录、工作流元数据、消费者依赖及引用的包版本。
2. 在仓库根目录执行 `npm --prefix sdk test`、`npm --prefix sdk run build` 和 `npm --prefix sdk run pack`。
3. 确认生成物和许可证正确，再运行 `npm run resources:refresh`。它将当前版本的八份归档写入两处内置资源，重新生成清单和工作台资源摘要。请先保留工作区修改并检查差异。
4. 执行 `npm run compare:resources`、`npm run sdk:verify` 和 `npm run workflow:test`。若修改了其他内置资源，需要单独审核对应清单。

本 SDK 覆盖工作台实际内置的八个库。组成其他应用的独立模型网关、运营系统、业务后端和 UE 工程不属于此 SDK。
