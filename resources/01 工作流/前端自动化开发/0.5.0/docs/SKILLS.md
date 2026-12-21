# 前端 Skills 融合与按需路由

此文档由 `catalog/skill-integrations.json` 生成。它列出路由允许的入口与条件，不是本机安装列表，也不表示这些 Skills 已经在某个任务实际使用。

- 已读取真实 FEDS 入口：其文本明确将 front-public-skills、ui-ux-pro-max-codex、frontend-design 三链融为单一前端主流程。
- 旧三技能及专项入口已核对对应描述；路由描述与发现不证明执行者已经实际应用。

## 路由规则

- FEDS 是前端主流程。旧三技能作为缺失时的回退或用户明确专项点名使用，不自动重复加载。
- GSAP、Figma、单一浏览器专项和代码简化仅在相应任务信号出现时选用。普通 CSS 不增加 GSAP，纯后端不触发前端流程。
- 项目与用户 Skills 根可配置。插件根由调用环境明确提供，不遍历插件版本 cache、不扫描未知项目 Skills。
- 当前用户指令及适用项目规则优先；生成的选择结果不构成执行授权。

| 入口 | 角色 | 信号 | 选择理由 |
| --- | --- | --- | --- |
| frontend-evolution-delivery | primary | frontend | 前端实施主流程；复用项目事实、UI/UX、验证与受控复盘。 |
| front-public-skills | fallback | frontend | 仅当 FEDS 缺失时作为基础前端流程，不与主流程自动重复加载。 |
| ui-ux-pro-max-codex | fallback | visible-ui | FEDS 已融合一般 UI/UX 路线；仅主流程缺失或用户专项点名时采用。 |
| frontend-design | fallback | new-page | FEDS 已融合设计路线；仅主流程缺失的新页面/视觉重构或明确点名时采用。 |
| gsap-core | specialist | animation | 明确动效、GSAP 或维护现有 GSAP 时使用，不给普通静态 CSS 加动效依赖。 |
| gsap-react | specialist | animation-react | React/Next 的明确动画任务补充框架生命周期与清理。 |
| gsap-frameworks | specialist | animation-framework | Vue/Nuxt/Svelte 等非 React 动画任务补充生命周期与清理。 |
| gsap-timeline | specialist | timeline | 仅时间线、顺序动画或动画编排任务。 |
| gsap-scrolltrigger | specialist | scroll | 仅滚动驱动、视差、ScrollTrigger 等，不因滚动条或横向表格滚动触发。 |
| gsap-plugins | specialist | gsap-plugin | 明确维护 GSAP 插件能力时补充，不泛化为任何插件。 |
| gsap-performance | specialist | animation-performance | 有明确动画/GSAP 语境的卡顿、帧率或动画性能问题。 |
| gsap-utils | specialist | gsap-utils | 仅明确使用 gsap.utils，不因通用 clamp 数学函数而加载。 |
| figma-design-to-code | specialist | figma-read | 实现 Figma 设计前的专属入口，先读 Skill 再调用设计上下文工具。 |
| figma-use | specialist | figma-write | Figma 写入或需要 JavaScript 文件上下文读取的专属入口。 |
| figma-generate-design | specialist | figma-write | 把页面或组合视图写入 Figma 时补充物料发现与组合流程。 |
| figma-create-new-file | specialist | figma-create | 创建新的 Figma/FigJam/Slides 文件前必读。 |
| figma-implement-motion | specialist | figma-motion | 实现 Figma 中的动画数据时补充，不因静态设计而触发。 |
| playwright | specialist | browser-check | 需要终端驱动真实浏览器时采用；现有浏览器 connector 可按宿主工具能力选择。 |
| webapp-testing | specialist | browser-check | Playwright 入口未发现时的本地应用浏览器验证指导，不同时自动加载两套相近流程。 |
| code-simplifier | specialist | refactor | 仅简化、可读性或已明确重构需求，限制在本次相关代码范围。 |

## 状态与接入

`discovered` 记录 available/missing、路径、文件 hash 与来源；`selected` 记录推荐入口和原因；`applied` 默认空，只能在执行者真实读取并应用后作 agent-attested 声明。文件存在、已选中、已安装均不等于已使用。

CLI：`node scripts/skills.mjs route --task "React 普通表单" --project PROJECT_ROOT`。`generate/check` 维护本文与 manifest 一致。具体参数、插件根与任务结果接入见 [路由说明](../references/skill-routing.md)。

<!-- skill-integrations-sha256:fe71a70e63f2d51611b6e553278383cd51845b4bb908d4606d076660970cd1ac -->
