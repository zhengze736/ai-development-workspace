# 前端开发能力清单

本清单由 `catalog/capabilities.json` 生成，用于按项目真实技术栈选择小范围参考资料。技术名称是识别线索，不是全局版本白名单，也不代表安装后已经在某个业务项目使用。

共 64 项：接入指导 55 项；已有验证 8 项；需研究 1 项。

- **接入指导（guided）**：已提供识别、实现边界和验证路线，未声称真实业务项目已按所有技术完成验收。
- **已有验证（verified）**：仅对证据声明的实现与验证范围成立，不能推广到其它版本和项目。
- **需研究（research）**：先查项目实际版本的官方资料和维护者仓库，再判断能否实现；关键依据不可确认时阻塞相关部分。

执行 `node scripts/catalog.mjs search --query "React 表单" --limit 5` 小范围定位，再读取必要参考资料；`validate` 校验，`generate` 更新本文件，`check` 检查目录与文档一致。新增或修改能力需同步目录项、参考资料、对应测试或验证证据以及 `CHANGELOG.md`。研发 build 可按项目规则用于验证；部署与发布不属于本工作流。

## 工作流运行与维护

| 能力 | 适用情况 | 技术线索 | 路由与成熟度 |
| --- | --- | --- | --- |
| AI 日常任务与复用选型 | 项目画像；自动选择组件；验收建议；技术检索 | assist.mjs、GitHub、本地项目组件 | [workflow.assist](../references/research.md) · 已有验证 |
| 需求澄清、计划、证据与结果回传 | 把需求变成可执行前端任务；判断是否达到完成门槛 | 验收映射、真实命令检查、本地结果文件 | [workflow.delivery-gates](../references/workflow-runtime.md) · 已有验证 |
| 安装更新与持续能力清单 | 分享、安装或更新工作流；新增或修改可复用能力 | 便携 Node CLI、校验和、能力目录生成 | [workflow.maintenance](../references/workflow-runtime.md) · 已有验证 |
| 实际工程、构建产物与运行目标核对 | 存在多个工程副本、SDK缓存或构建运行不一致；修改已完成但用户页面仍是旧行为 | 进程工作目录、实际加载资源、构建配置、运行配置、文件指纹 | [workflow.project-provenance](../references/agent-sdk-mcp.md) · 接入指导 |
| 本机前端Skills按需融合与使用记录 | 选择本机前端主流程与专项能力；确认Skill实际使用及缺失回退 | frontend-evolution-delivery、按需专项Skills、内容指纹与使用声明 | [workflow.skill-integration](../references/skill-routing.md) · 已有验证 |
| 任务接收、项目识别与续接 | 接收上游 AI 前端任务；重复任务、中断或续接 | 任务 JSON 契约、本地任务状态、项目 probe | [workflow.task-runtime](../references/workflow-runtime.md) · 已有验证 |

### AI 日常任务与复用选型：检查与证据

检查：核对工程和可复用组件；先查官方与已有实现；按原始需求独立复查。

- [test：本地任务分析、版本冲突、设计交接及当前结果复核](../tests/assist.test.mjs)

### 需求澄清、计划、证据与结果回传：检查与证据

检查：先补业务语义与范围缺口；验证实际检查与失败修复；结果文件保留 context 与 sourceRouting。

- [validation：声明范围内的计划、检查、证据与结果判定通过真实命令及失败/过期负例验证，不替代业务审查](../docs/VALIDATION.md)

### 安装更新与持续能力清单：检查与证据

检查：验证包与目标目录；保护未管理内容与本地修改；目录、参考、证据、测试和 CHANGELOG 同步。

- [validation：便携包、安装、幂等、版本更新备份、本地修改保护及目录同步已通过自动检查和实际解压校验](../docs/VALIDATION.md)

### 实际工程、构建产物与运行目标核对：检查与证据

检查：核对编辑、构建、运行、验收的实际对象；版本查询参数不代替文件版本；开发代理不等于生产代理；只检查已指定目标，不全盘扫描或擅自部署。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 本机前端Skills按需融合与使用记录：检查与证据

检查：候选、已选择与实际应用分开记录；普通页面不误触发动效或Figma；Skills融合表与版本同步；前端范围不扩展到后端开发。

- [validation：本机有限Skills发现、路由和负例已实测；React/Vue任务记录实际FEDS使用，专项功能不等于已全量验证](../docs/VALIDATION-0.2.md)

### 任务接收、项目识别与续接：检查与证据

检查：校验 ID 与输入内容；识别项目真实入口与规则；从当前状态继续而非重复覆盖。

- [validation：本地任务接收、项目探测、重复任务和中断续接通过真实脚本及代表性任务验证；CLI子进程限制按记录说明](../docs/VALIDATION.md)

## 框架与运行形态

| 能力 | 适用情况 | 技术线索 | 路由与成熟度 |
| --- | --- | --- | --- |
| Angular 项目 | Angular 组件、模板、表单或路由维护 | Angular、Angular CLI、RxJS | [framework.angular](../references/frameworks-angular-svelte-astro.md) · 接入指导 |
| Astro 项目 | 内容页、岛屿交互或混合框架组件需求 | Astro、Islands、Content | [framework.astro](../references/frameworks-angular-svelte-astro.md) · 接入指导 |
| 桌面应用和嵌入宿主 | 桌面前端；宿主桥接 | Electron、Tauri、WebView | [framework.desktop](../references/extended-platforms.md) · 接入指导 |
| Lit 组件 | Lit 自定义元素接入 | Lit、LitElement | [framework.lit](../references/extended-platforms.md) · 接入指导 |
| 微前端及多包工作区 | 微前端；子应用；多包仓库 | monorepo、workspace、qiankun、Module Federation、pnpm、Turbo、Nx | [framework.micro](../references/extended-platforms.md) · 接入指导 |
| React Native 与 Expo | 原生移动界面；Expo；React Native | React Native、Expo、Metro | [framework.native](../references/extended-platforms.md) · 接入指导 |
| Next.js 项目 | 已有 Next 路由、服务端渲染或客户端交互需求 | Next.js、App Router、Pages Router | [framework.next](../references/frameworks-react-next.md) · 接入指导 |
| Nuxt 项目 | Nuxt 页面、组合函数或服务端渲染需求 | Nuxt、Vue、SSR | [framework.nuxt](../references/frameworks-vue-nuxt.md) · 接入指导 |
| Preact 项目 | Preact 组件及兼容层 | Preact、preact/compat | [framework.preact](../references/extended-platforms.md) · 接入指导 |
| Qwik 项目 | Qwik City 路由和交互 | Qwik、Qwik City | [framework.qwik](../references/extended-platforms.md) · 接入指导 |
| React 业务项目 | 组件、Hooks、表单或现有 React 页面修改 | React、CRA、Vite、React DOM | [framework.react](../references/frameworks-react-next.md) · 接入指导 |
| Remix 与路由应用 | Remix 嵌套路由与数据边界 | Remix、React Router | [framework.remix](../references/extended-platforms.md) · 接入指导 |
| Solid 项目 | SolidJS；细粒度响应式 | SolidJS、Solid、SolidStart | [framework.solid](../references/extended-platforms.md) · 接入指导 |
| Svelte 项目 | Svelte 或 SvelteKit 页面交互需求 | Svelte、SvelteKit | [framework.svelte](../references/frameworks-angular-svelte-astro.md) · 接入指导 |
| Taro 项目 | 已有 Taro 小程序或多端组件需求 | Taro、React、Vue | [framework.taro](../references/frameworks-cross-platform.md) · 接入指导 |
| uni-app 项目 | H5、小程序或 App 多端页面修改 | uni-app、Vue、HBuilderX | [framework.uniapp](../references/frameworks-cross-platform.md) · 接入指导 |
| 普通 Web 页面 | 原生 HTML、CSS、JavaScript 页面或轻量交互 | HTML、CSS、JavaScript、TypeScript | [framework.vanilla](../references/frameworks-web-standards.md) · 接入指导 |
| Vue 2 项目 | 现有 Vue 2 页面、组件或 Vuex 维护 | Vue 2、Options API、Vuex | [framework.vue2](../references/frameworks-vue-nuxt.md) · 接入指导 |
| Vue 3 项目 | 现有 Vue 3 页面、组合函数或 Pinia 维护 | Vue 3、Composition API、Pinia | [framework.vue3](../references/frameworks-vue-nuxt.md) · 接入指导 |
| Web Components | 已有自定义元素或跨框架原生组件接入 | Custom Elements、Shadow DOM、Web Components | [framework.webcomponents](../references/frameworks-web-standards.md) · 接入指导 |

### Angular 项目：检查与证据

检查：确认实际组件和模块结构；沿用项目 DI 与订阅方式；执行项目测试和模板检查。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### Astro 项目：检查与证据

检查：识别渲染模式与集成；只给必要组件增加交互；检查加载指令和构建。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 桌面应用和嵌入宿主：检查与证据

检查：前端与宿主权限；窗口重开；资源与事件清理。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### Lit 组件：检查与证据

检查：属性与特性；Shadow DOM 样式；事件传播。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 微前端及多包工作区：检查与证据

检查：定位实际子应用；依赖及样式隔离；重复挂载和销毁。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### React Native 与 Expo：检查与证据

检查：实际目标端；返回键与键盘遮挡；模拟和实机分开验证。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### Next.js 项目：检查与证据

检查：识别实际路由形态和版本；检查服务端与客户端边界；按项目脚本验证构建和路由。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### Nuxt 项目：检查与证据

检查：识别 Nuxt 与 Vue 实际版本；遵循路由和数据获取约定；检查 hydration 与目标路由。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### Preact 项目：检查与证据

检查：核对 JSX 运行时；确认现有组件兼容性；验证事件和卸载。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### Qwik 项目：检查与证据

检查：客户端恢复；序列化边界；路由刷新。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### React 业务项目：检查与证据

检查：确认真实入口与组件使用；沿用现有状态和样式；运行项目匹配的测试与浏览器检查。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### Remix 与路由应用：检查与证据

检查：动态路由直达；错误边界；客户端导航。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### Solid 项目：检查与证据

检查：确认响应式依赖；生命周期清理；首屏恢复。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### Svelte 项目：检查与证据

检查：确认版本与现有响应式写法；检查 SSR 和浏览器边界；执行已有检查和路由验证。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### Taro 项目：检查与证据

检查：识别 Taro 版本和真实运行端；核对平台 API 与组件支持；验证目标端而非只看 H5。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### uni-app 项目：检查与证据

检查：确认实际编译目标；识别页面配置和平台条件；按要求的平台分别验证。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 普通 Web 页面：检查与证据

检查：找到真实入口和事件绑定；保持可访问语义和资源路径；验证浏览器行为与清理。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### Vue 2 项目：检查与证据

检查：确认实际 Vue 主版本；复用项目响应式与生命周期方式；不顺带迁移框架。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### Vue 3 项目：检查与证据

检查：检查实际组件写法；校验响应式和清理逻辑；按项目命令与浏览器验证。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### Web Components：检查与证据

检查：确认属性、事件与插槽契约；核对样式和表单边界；验证宿主框架集成。

验证范围：未登记实际执行证据，按指导或研究路线使用。

## 组件体系

| 能力 | 适用情况 | 技术线索 | 路由与成熟度 |
| --- | --- | --- | --- |
| 编辑器与富文本 | 富文本；编辑器；Markdown；代码高亮 | Monaco、CodeMirror、Tiptap、ProseMirror、Markdown | [components.editor](../references/business-patterns.md) · 接入指导 |
| 现有 UI 与组件体系 | 复用或扩展现有组件库与设计系统；常规表单、列表、表格与 CRUD 展示组件 | Ant Design、Element Plus、Element UI、Vant、MUI、TDesign、Arco、自有组件 | [components.existing-system](../references/components-data-resources.md) · 接入指导 |
| 表单校验与提交 | 表单改列数；输入框；下拉框；字段联动 | FilterForm、form、React Hook Form、VeeValidate | [components.form](../references/business-patterns.md) · 接入指导 |
| 弹窗与抽屉交互 | 对话框；弹窗；抽屉；浮层；提示 | dialog、modal、drawer、popover、tooltip | [components.overlay](../references/business-patterns.md) · 接入指导 |
| 真实资源与数据展示契约 | 高保真页面、业务图标、标题标记或资料到 UI 的映射 | 图片、SVG、设计稿、项目资源 | [components.real-assets](../references/components-data-resources.md) · 接入指导 |
| 表格筛选与分页 | 设备列表；记录搜索；导出按钮；行选择；排序 | DataTable、table、datagrid、CRUD、pagination、Ant Design、Element Plus、TanStack Table | [components.table](../references/business-patterns.md) · 接入指导 |
| 文件上传下载与导出 | 上传；导出；预览；文件下载 | File、Blob、CSV、Excel、upload、download | [components.transfer](../references/business-patterns.md) · 接入指导 |
| 公共可视化组件库 | 共用物料；指标卡；统一业务图表；公共组件库 | MetricCard、DataTable、FilterForm、TrendChart、TextBlock、WidgetFrame、widgets-react、widgets-vue | [components.visual-kit](../references/business-patterns.md) · 已有验证 |

### 编辑器与富文本：检查与证据

检查：粘贴与撤销；安全渲染；只读与销毁。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 现有 UI 与组件体系：检查与证据

检查：以源码导入和实际页面为证据；复用项目组件和主题；验证受影响状态与交互。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 表单校验与提交：检查与证据

检查：初始值与必填校验；失败保留和防重复提交；键盘焦点和只读。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 弹窗与抽屉交互：检查与证据

检查：打开关闭和焦点归还；键盘退出；滚动与遮挡。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 真实资源与数据展示契约：检查与证据

检查：定位已验证资源；记录展示项与字段口径；关键资源缺失时暂停对应实现。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 表格筛选与分页：检查与证据

检查：筛选清空与分页边界；同名行单独勾选；空数据、失败重试及请求乱序。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 文件上传下载与导出：检查与证据

检查：类型大小与权限；失败重试与取消；文件内容和范围。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 公共可视化组件库：检查与证据

检查：选择匹配宿主的压缩包；用同名记录和宿主回调验收；亮暗主题、尺寸、空数据与重试。

- [validation：React 18 和 Vue 3 的打包组件已在独立项目构建并用 Chrome 验证交互](../docs/VALIDATION-0.5.md)

## 样式

| 能力 | 适用情况 | 技术线索 | 路由与成熟度 |
| --- | --- | --- | --- |
| CSS-in-JS 项目 | 现有组件样式或主题对象调整 | styled-components、Emotion、CSS-in-JS | [styling.css-in-js](../references/styling-state.md) · 接入指导 |
| CSS 与预处理样式 | 现有样式、响应式或页面局部布局调整 | CSS、CSS Modules、Less、Sass | [styling.css-modules](../references/styling-state.md) · 接入指导 |
| Tailwind 样式项目 | 现有 utility 类和设计令牌维护 | Tailwind CSS、Utility CSS | [styling.tailwind](../references/styling-state.md) · 接入指导 |
| 组件主题与换肤 | 深浅色；设计变量；暗色主题；换肤 | CSS Variables、Design Tokens、ECharts | [styling.theme](../references/business-patterns.md) · 接入指导 |

### CSS-in-JS 项目：检查与证据

检查：沿用现有主题和样式方式；核对 SSR 及样式注入；验证作用域与产物。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### CSS 与预处理样式：检查与证据

检查：确认样式作用域；避免无关全局覆盖；检查不同视口与交互状态。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### Tailwind 样式项目：检查与证据

检查：识别实际版本和配置；核对类提取与主题规则；运行宿主构建与页面检查。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 组件主题与换肤：检查与证据

检查：CSS 与图表共享主题；前景背景对比；多实例样式隔离。

验证范围：未登记实际执行证据，按指导或研究路线使用。

## 状态

| 能力 | 适用情况 | 技术线索 | 路由与成熟度 |
| --- | --- | --- | --- |
| 页面与共享状态 | 状态管理、缓存或组件间同步需求 | Recoil、Redux Toolkit、Zustand、Context、Pinia、Vuex、NgRx、Svelte stores | [state.existing-store](../references/styling-state.md) · 接入指导 |

### 页面与共享状态：检查与证据

检查：确认真实读写链；区分服务端、页面和业务状态；验证生命周期与状态保持。

验证范围：未登记实际执行证据，按指导或研究路线使用。

## 接口与数据

| 能力 | 适用情况 | 技术线索 | 路由与成熟度 |
| --- | --- | --- | --- |
| 接口契约与字段映射 | 接口联调、列表表单、指标转换或真实数据接入；CRUD、列表查询、表单提交与字段映射 | fetch、Axios、GraphQL、REST、tRPC | [data.api-contract](../references/api-routing.md) · 接入指导 |
| 多语言与本地化 | 国际化；时区；单位；金额；翻译 | i18n、Intl、i18next、vue-i18n | [data.i18n](../references/business-patterns.md) · 接入指导 |
| 实时消息与缓存 | WebSocket、SSE、轮询或请求缓存维护 | WebSocket、SSE、轮询、TanStack Query、SWR | [data.realtime](../references/api-routing.md) · 接入指导 |

### 接口契约与字段映射：检查与证据

检查：展示项到 API 方法到后端路径；确认字段、单位和空值；验证加载、异常和权限。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 多语言与本地化：检查与证据

检查：语言切换和缺失键；长文本与窄屏；数值精度与时区。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 实时消息与缓存：检查与证据

检查：核对消息和失效契约；清理重连、定时器和订阅；验证重复、乱序与中断。

验证范围：未登记实际执行证据，按指导或研究路线使用。

## 路由与权限

| 能力 | 适用情况 | 技术线索 | 路由与成熟度 |
| --- | --- | --- | --- |
| 路由与权限 | 导航入口、路由守卫、菜单或按钮权限修改 | React Router、Vue Router、Next Router、Nuxt Router、Angular Router | [routing.permissions](../references/api-routing.md) · 接入指导 |

### 路由与权限：检查与证据

检查：读取项目真实权限语义；核对页面与动作边界；验证允许和拒绝场景。

验证范围：未登记实际执行证据，按指导或研究路线使用。

## 图表、地图与三维

| 能力 | 适用情况 | 技术线索 | 路由与成熟度 |
| --- | --- | --- | --- |
| 三维与外部场景联动 | 已有三维场景、渲染器或 UE 消息联动 | Three.js、Babylon.js、WebGL、UE 联动 | [visualization.3d](../references/charts-maps-3d.md) · 接入指导 |
| 图表组件 | 趋势、对比、分布或已有图表维护 | ECharts、D3、Chart.js、AntV | [visualization.charts](../references/charts-maps-3d.md) · 接入指导 |
| 地图组件 | 已有地图、图层、标注或空间数据需求 | MapLibre、Mapbox、OpenLayers、Leaflet、AMap | [visualization.maps](../references/charts-maps-3d.md) · 接入指导 |

### 三维与外部场景联动：检查与证据

检查：读取模型资源与消息契约；控制加载和渲染生命周期；验证交互与性能。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 图表组件：检查与证据

检查：确认字段与图表语义；核对单位、空值和 tooltip；验证 resize 与实例清理。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 地图组件：检查与证据

检查：确认坐标系与业务区域；核对授权和图层资源；验证缩放、交互与清理。

验证范围：未登记实际执行证据，按指导或研究路线使用。

## 验证与质量

| 能力 | 适用情况 | 技术线索 | 路由与成熟度 |
| --- | --- | --- | --- |
| 可访问性检查 | 表单、弹窗、键盘、焦点或语音入口开发 | 语义 HTML、ARIA、axe、键盘与屏幕阅读器 | [quality.a11y](../references/quality-layout.md) · 接入指导 |
| 真实浏览器检查 | 可见 UI、交互、响应式或浏览器故障验证 | Playwright、浏览器工具、Chrome、WebKit | [quality.browser](../references/quality-layout.md) · 接入指导 |
| 独立复核与结果收取 | 复核任务；完成判定；补需求；中断续接 | result.json、receipt.json、status、resume | [quality.delivery-review](../references/workflow-runtime.md) · 接入指导 |
| 集成契约、环境证据与完成门禁 | 防止模拟通过冒充真实服务或UE实机通过；对实时SDK、工具或语音建立结构化验收与结果 | integrationRequirement、integrationContracts、integrationEvidence、事件关联、证据指纹、simulated/service/device | [quality.integration-contracts](../references/integration-evidence.md) · 已有验证 |
| 离线应用和弱网恢复 | 断网；离线缓存；Service Worker | PWA、Service Worker、Cache Storage、IndexedDB | [quality.offline](../references/extended-platforms.md) · 接入指导 |
| 前端性能 | 渲染、加载、图表、长列表或资源性能问题 | Performance API、Lighthouse、浏览器 Performance、虚拟列表 | [quality.performance](../references/quality-layout.md) · 接入指导 |
| 研发验证与回归 | 功能修复、公共组件或逻辑改动 | 项目 lint、TypeScript、Vitest、Jest、研发 build | [quality.regression](../references/quality-layout.md) · 接入指导 |
| 搜索引擎与元数据 | 服务端首屏；页面标题和分享摘要 | SEO、SSR、canonical、Open Graph | [quality.seo](../references/extended-platforms.md) · 接入指导 |

### 可访问性检查：检查与证据

检查：检查标签和键盘路径；验证焦点与关闭恢复；保留可用文字或手动入口。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 真实浏览器检查：检查与证据

检查：验证实际目标页面；检查 console 和 network；记录视口、操作和未覆盖项。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 独立复核与结果收取：检查与证据

检查：复核原始验收条件；最新检查和全部修改文件；结果新鲜度与回执一致性。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 集成契约、环境证据与完成门禁：检查与证据

检查：环境和完成语义严格匹配；SDK版本/能力未知不报完成；正常、取消迟到、重复、会话隔离、重连五场景；finish/status/resume核验一致；减少验收要求需要明确修订依据；声明式证据不等于物理行为的独立证明。

- [validation：门禁程序、CLI正反例和普通任务兼容性已验证；不代表真实客户SDK、语音服务或UE实机通过](../docs/VALIDATION-0.3.md)

### 离线应用和弱网恢复：检查与证据

检查：离线与恢复；缓存更新；账号数据隔离。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 前端性能：检查与证据

检查：先测实际瓶颈；控制请求、渲染和资源成本；比较改动前后证据。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 研发验证与回归：检查与证据

检查：执行范围匹配的现有检查；区分基线失败和新增问题；不执行部署与发布。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 搜索引擎与元数据：检查与证据

检查：首屏 HTML；标题和链接；客户端导航后的更新。

验证范围：未登记实际执行证据，按指导或研究路线使用。

## 页面布局

| 能力 | 适用情况 | 技术线索 | 路由与成熟度 |
| --- | --- | --- | --- |
| 普通业务页布局 | 常规列表、表单、详情页和页面区块调整 | Flex、Grid、业务组件、响应式 | [layout.business](../references/quality-layout.md) · 接入指导 |
| 固定大屏布局 | 有明确舞台尺寸与真实素材的大屏需求 | 固定画布、图表、真实 SVG 与背景、Flex、Grid | [layout.dashboard](../references/quality-layout.md) · 接入指导 |
| UI 设计交接与还原 | 设计稿；设计交接；切图；UI交付；效果图；标注 | Figma、SVG、PNG、design tokens | [layout.handoff](../references/business-patterns.md) · 接入指导 |
| 过渡动画与状态保持 | 新增；删除；移动；动效；过渡动画；中断 | Web Animations API、FLIP、GSAP、CSS transition、animation | [layout.motion](../references/business-patterns.md) · 接入指导 |

### 普通业务页布局：检查与证据

检查：保留正常页面结构；优先结构化布局；验证内容变化与窄屏。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 固定大屏布局：检查与证据

检查：确认设计基准和缩放策略；业务内容与装饰层分别布局；验证真实资源和目标尺寸。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### UI 设计交接与还原：检查与证据

检查：定稿与目标视口；专用素材与状态；窄屏及隐藏后补位。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 过渡动画与状态保持：检查与证据

检查：中间帧与最终布局；快速撤销与焦点；减少动态效果及卸载清理。

验证范围：未登记实际执行证据，按指导或研究路线使用。

## 页内 AI 自定义

| 能力 | 适用情况 | 技术线索 | 路由与成熟度 |
| --- | --- | --- | --- |
| 客户端智能体SDK与MCP工具集成 | 接入客户智能体SDK、MCP或工具事件；替换模型提供方并保留业务执行边界 | Agent SDK、MCP、工具Schema、会话事件、SDK交付版本与指纹 | [ai.agent-sdk-mcp](../references/agent-sdk-mcp.md) · 接入指导 |
| 多MCP服务登记、契约核查与受控调用 | 接入或调试外部MCP服务；多个MCP的工具同名、协议升级或Schema变化 | MCP、stdio、Streamable HTTP、服务指纹、工具允许列表、输入输出Schema | [ai.mcp-external](../references/mcp-bidirectional.md) · 接入指导 |
| 向主AI提供前端MCP工具与可恢复页面操作 | 把前端能力作为MCP工具交给主AI；多页面目标隔离、幂等操作、回执和重启恢复 | MCP、targetId、operationId、baseRevision、WebSocket、持久状态、stdio桥 | [ai.mcp-frontend](../references/mcp-bidirectional.md) · 接入指导 |
| 普通业务组件的页内 AI 自定义 | 给正常 React 或 Vue 业务组件增加文字或语音修改能力 | Customizer SDK 0.3、React headless、Vue headless、可信 Manifest、语音网关 | [ai.runtime-sdk](../references/ai-customization.md) · 已有验证 |
| 语音输入输出与UE嵌入宿主 | ASR/TTS/RTC语音、数字人、唤醒与连续对话；UE或内嵌浏览器的采音、播放、打断及讲解队列 | ASR、TTS、RTC、UE、麦克风与播放器、媒体事件 | [ai.speech-host](../references/speech-ue.md) · 接入指导 |

### 客户端智能体SDK与MCP工具集成：检查与证据

检查：核对SDK实物版本和运行工程；确认唯一副作用执行者与真实参数映射；区分工具受理、执行、渲染和未知状态；校验取消、重复、旧会话与重连不重放。

验证范围：未登记实际执行证据，按指导或研究路线使用。

### 多MCP服务登记、契约核查与受控调用：检查与证据

检查：固定serviceId与命令/地址及凭据引用，不接受模型传任意目标；明确协议版本并核对服务/Schema指纹与资源权限；保留isError，写超时未知不自动重放；实际服务与模拟连接器分别留证。

- [validation：配套工程已验证官方本地filesystem与受控连接器；通用Skill提供接入规则，不包含该服务或保证任意外部MCP兼容](../docs/VALIDATION-0.4.md)

### 向主AI提供前端MCP工具与可恢复页面操作：检查与证据

检查：身份来自可信会话，多标签/身份/项目目标隔离；预检不修改；执行、查询、取消和撤销语义独立；原子持久化、当前连接版本ACK、重启不重放；页面rendered不能证明UE执行或实际播放结束。

- [validation：配套React运行时与真实Chrome/协议链已验证；其他业务框架、公司主AI配置及UE需目标环境验收](../docs/VALIDATION-0.4.md)

### 普通业务组件的页内 AI 自定义：检查与证据

检查：不强制通用画布或编辑工作台；检查组件能力白名单与状态保持；验证语音取消、版本冲突和模型配置。

- [validation：SDK 0.2 的 React/Vue 普通业务接入、布局与语音生命周期验证以该记录为准](../docs/VALIDATION.md)

### 语音输入输出与UE嵌入宿主：检查与证据

检查：确认唯一采音/播音归属与真实宿主能力；区分云端完成和终端实际播完；验证固定长稿、分段、续问、回声和打断；区分客户端来源、服务出口与RTC媒体网络；缺设备或新SDK保留未验证条件。

验证范围：未登记实际执行证据，按指导或研究路线使用。

## 未知技术研究

| 能力 | 适用情况 | 技术线索 | 路由与成熟度 |
| --- | --- | --- | --- |
| 未覆盖技术的研究路线 | 现有路由未覆盖技术或 API、兼容性、许可无法确认 | 官方文档、维护者 GitHub 仓库、实际版本与许可证 | [research.unknown](../references/research.md) · 需研究 |

### 未覆盖技术的研究路线：检查与证据

检查：定位项目实际用法与版本；审核资料和代码再决定依赖；关键事实不明时标记 blocked。

验证范围：未登记实际执行证据，按指导或研究路线使用。

<!-- catalog-sha256:b556a2fe04fb43dc82637d34ad553268051ac0faabb7e42b976e617c202717f4 -->
