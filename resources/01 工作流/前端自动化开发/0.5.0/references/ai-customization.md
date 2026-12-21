# 正常业务组件的页内 AI 自定义

本路线对应公共 Customizer SDK 0.3；已有验证只对 [验证记录](../docs/VALIDATION.md) 所述范围成立。它增强正常页面中的业务组件，不替代公司任务分发系统，不要求通用画布或编辑工作台。

## 定位与接入

SDK 位置优先采用任务或项目明确配置的位置；未指定时检查工作流包内 `assets/customizer-sdk` 的实际文件与说明。由安装包提供 tarball，不依赖任何用户机器的固定绝对路径。先确认实际包清单、版本和 peer，再按宿主包管理器接入，不顺带换框架或升级无关依赖。

React 使用 `CustomizationProvider/useCustomization/useCustomizable`；Vue 使用 `provideCustomization/useCustomization/useCustomizable`。宿主保留既有 JSX/SFC、组件、数据获取与状态。`CustomizerCanvas` 是可选旧适配 API，不是接入前提。

组件以稳定 ID 绑定 Manifest 与受控配置。Manifest 可声明 `allowedOperations/mutableProps/mutableStyle/movableTo`，核心业务区可不开放修改；AI 返回的计划同样要经过这些规则，不能因 Schema 接受字段就绕过能力边界。

## 布局与状态

可选 `computeStableGridLayout` 仅提供平级区域的样式计算，宿主可以用自己的布局策略。需要跨左右区域保留局部 state 和原 DOM 时，在同一个 DOM 父级下保持组件和 key，只改变 Grid 位置；隐藏用 `display:none`，不按 visible 过滤后卸载。

已有业务 state 继续由组件/项目 store 管理。SDK 运行时状态桥接也可用稳定节点 ID，但页面配置文件不包含表单输入和真实记录。保存配置不重建 engine，不应导致业务 DOM 或本地输入重置。

## 文字、语音和模型

小型助手调用网关生成结构化命令，执行前检查基础 revision、权限与最终页面。模糊对象先澄清；不允许任意源码、HTML、样式 URL 或业务网络动作。

模型可见的当前配置只来自可信作者声明的 `contextProps` 白名单；敏感值、自由业务内容与运行时记录不默认开放。浏览器语音依赖环境和麦克风；服务端转写与模型依赖实际提供方配置，密钥留在服务端。demo 规则不等于真实模型。

验证取消/关闭/卸载、晚返回计划、晚到麦克风授权、录音/转写清理、保存版本冲突、身份隔离与多标签执行者边界。当前是个人配置和同身份单执行标签页，不是真正多人协同。

接客户智能体SDK或MCP时，再按 [SDK与工具路线](agent-sdk-mcp.md) 核对唯一执行者和业务参数契约；涉及播音、持续会话或UE时读取 [语音与宿主路线](speech-ue.md)。ASR只产生输入，模型计划与已登记组件执行继续分离。结果播报应依据真实执行结果，不能在页面应用前提前宣称修改完成。

为相关验收配置 [集成证据门禁](integration-evidence.md)。Mock音频/模拟WS、真实模型响应、DOM提交与UE实机播放分别记录；运行时新增登记组件不等于任意新源码自动生成。公共流程不为接MCP而自行暴露本地端口或开发后端鉴权。

运行时 `add` 只增加已登记组件实例。需要全新组件源码时，交给公司已有研发流程产生、测试和审核源码，再在浏览器与网关显式登记组件版本；不在浏览器执行 AI 新代码。
