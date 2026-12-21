# Vue 2 / Vue 3 / Nuxt 按需路线

依赖与锁文件确定版本；组件、入口、路由和 store 的真实调用确定使用方式。Options API 不能单独证明是 Vue 2，Composition API 的存在也不能替代版本检查。本路线为 guided。

## Vue 2

沿用当前组件选项、响应式写法、Vuex、路由和构建配置。修改对象、列表和生命周期时核对当前版本支持的行为，不照搬 Vue 3 的组合函数或 API。普通需求不包含 Vue 2 到 Vue 3 的迁移。

选择现有脚本执行模板/单测/构建检查，并验证页面、表单、列表状态与销毁后的订阅。现有 UI 库按真实导入和页面用法复用。

## Vue 3

识别实际 SFC 写法、script setup/普通 setup、composable、Pinia/Vuex 与样式体系。保持响应式引用和组件契约，避免解构后失去必要的响应更新。异步请求和外部实例在对应作用域清理。

验证类型/模板检查、组件交互、路由进入和状态保持。不要仅凭安装 Pinia 就假设页面使用 Pinia。

## Nuxt

先确认 Nuxt 与 Vue 的实际版本、目录和渲染模式，再使用对应官方资料。沿用当前页面、布局、插件、中间件和数据获取约定；检查浏览器专属代码、服务端数据及 hydration 边界。

受影响目标需要验证导航、刷新、数据状态与 SSR/客户端差异。新旧 Nuxt API 不能用同一模板盲目替换。

普通页内 AI 自定义 SDK 的 Vue peer 要求以随包 Manifest 为准；当前 headless 适配面向 Vue 3，不能直接用于 Vue 2。详见 [SDK 路线](ai-customization.md)。
