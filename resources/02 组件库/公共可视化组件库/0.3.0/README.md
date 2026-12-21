# 公共可视化组件 0.3.0

把这个目录交给本地 AI，告诉它“按这份 README 检查我的项目，先找已有组件，再用合适的公共物料完成需求并验证”。也可以直接使用随包示例。前端项目已有页面、路由和业务请求可以继续复用。

## 在已有项目中接入

在本文件所在目录运行下列命令。按项目选择 react 或 vue，第二条的路径替换为实际应用根目录。

```powershell
node use.mjs inspect react
node use.mjs prepare react "D:\projects\my-web"
```

1. `inspect` 校验该框架所需的本地压缩包并列出依赖。`prepare` 核对项目框架版本，将所选附件复制到项目的 `vendor/visual-customizer/`，遇到同名且内容不同的包会停止。适合 Node 22.12 及以上环境。
2. 回到业务项目根目录。npm 项目可执行输出的 `npmExample`。其他包管理器使用输出的 `localDependencies` 配置本地包，按自身锁文件验证安装。Yarn 1 还要在 resolutions 指向相同的内部依赖文件。提交代码时一并保存依赖声明、锁文件和引用的 tgz。
3. 引入对应框架的样式一次。把示例和同目录的 overview.css 放进业务项目，用实际接口替换示例数组。在工作流中执行时，先将拟修改的依赖声明、锁文件、组件和本地包登记到计划。

| 入口 | 支持范围 | 示例 |
| --- | --- | --- |
| `@visual-customizer/widgets-react` | React 18.2+ 或 19，ECharts 6 | [Overview.tsx](examples/Overview.tsx) |
| `@visual-customizer/widgets-vue` | Vue 3.5+ 的 Vue 3 项目，ECharts 6 | [Overview.vue](examples/Overview.vue) |

React 组件样式入口为 `@visual-customizer/widgets-react/styles.css`。Vue 使用 `@visual-customizer/widgets-vue/styles.css`。两个示例均依赖对应项目的 TSX 或 Vue 单文件组件编译环境。本版八个内部包统一为 0.3.0。第三方依赖由业务项目的包管理器解析。

## 组件选择

| 导出名 | 项目提供 | 可直接复用的能力 |
| --- | --- | --- |
| WidgetFrame | 标题、内容、状态、重试回调 | 加载、空、错误、重试、正常显示 |
| MetricCard | value、unit、caption | 数字、已格式化的文本、单位 |
| TrendChart | points，每项为 label 和 value | 折线、柱状、空值、容器尺寸与主题更新 |
| DataTable | rows、columns 和稳定唯一的 rowKey | 本地筛选、选择、密度、列显隐、受控回调 |
| FilterForm | fields、columns、onSubmit | 文本、数字、下拉、必填、禁用、一列或两列 |
| TextBlock | text | 纯文本与换行 |

表格直接使用时默认取 id。使用业务主键也可传 `rowKey="deviceId"` 或取值函数。只有展示需求时可设 `selectable=false`。跨页选择、查询条件、服务端分页和导出由宿主负责。示例在切换区域后清空选中项。表单值为字符串字典，宿主负责数字转换和业务提交。仅传入启用的字段值。真实接口、权限和计算口径均由项目确定。

通用参数包括 `theme`（light、dark）、`status`（ready、loading、empty、error）、`message` 和 `onRetry`。在页面局部容器上设置 CSS 自定义属性即可更新配色和间距。

```css
.report-area {
  --vc-accent: #116259;
  --vc-chart-series: #08776c;
  --vc-radius: 12px;
  --vc-gap: 16px;
}
```

UI 同事可用带标注的设计稿或样式表提供这些值。宿主切换主题时同步检查图表、正文和交互态。

## 已经使用 Customizer 的项目

包导出 `renderers` 和 `createRenderers({ rowKey, onSelectionChange, onSubmit, theme })`，可接现有 Canvas。随包 presets 包提供示例数据与登记，可按场景另行引用。升级旧版画布时，请为同名记录指定稳定唯一键，并检查自动化脚本中的行选择标签。业务页面也可以直接导入上表组件并配合宿主状态使用。

需要语音调整时，另由宿主登记可调展示属性、数据源、操作权限和布局范围，接入通信及模型服务，在目标浏览器验证实际结果。完整运行服务、访问凭据与项目业务权限由集成环境提供。
