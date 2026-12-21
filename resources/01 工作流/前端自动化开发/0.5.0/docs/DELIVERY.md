# 前端工作流交付入口

工作流负责接收前端任务、识别项目、分析需求、开发改造、测试修复和结果交付。后端开发、部署及上线不在当前范围内。它独立安装到本地AI，业务项目保留自己的代码、技术栈和工程结构。

## 同事如何使用

需要Node.js 22.12或更新版本，以及能够读写项目、执行命令和必要浏览器操作的本地AI。解压交付包后执行一次：

```powershell
node scripts/manage.mjs install
```

在本地Codex中打开实际项目，新建对话并发送：

```text
使用 $frontend-task-workflow。
这是收到的前端任务：【需求原文】
完成条件：【已有条件；没有则请先分析提出】
按当前项目规则完成分析、开发、测试和修复，输出结果。
本次不做后端开发、不部署上线。
```

同事不必选择框架、组件库和命令。技术问题由AI结合项目解决；无法确认的业务字段、权限和数据来源由任务负责人补充。公司系统的命令行对接见 [INTEGRATION.md](INTEGRATION.md)，不需要打开演示工作台。

## Skills 如何融合

- `frontend-task-workflow`承担任务契约、状态、证据和交付。
- `frontend-evolution-delivery`承担前端实施主流程，已有公共流程、UI/UX和页面设计规则沿用它的融合实现。
- GSAP、Figma、浏览器及代码简化专项按任务需要选用，不每次全部加载。
- 工作流检查本机允许的入口并记录来源。文件存在、被路由推荐和实际读用分别记录；计划中的实际使用声明随结果交付。
- 未安装外部Skill时使用包内参考或明确缺口。分享包不复制所有外部Skills、不附带插件账号权限；必要工具不可用的验收不得标为完成。

完整对应表见 [SKILLS.md](SKILLS.md)，功能和技术路线见 [CAPABILITIES.md](CAPABILITIES.md)。

## 如何判断完成

每个任务保留独立的计划、检查记录和result.json。必需验收有当前有效证据时才能completed；缺业务信息、环境阻塞和失败分别记录needs_input、blocked、failed。不能用模型的一句“已完成”代替检查结果。

当前版本实际验证及环境限制见 [VALIDATION-0.5.md](VALIDATION-0.5.md)。项目案例按对应的框架版本、浏览器和业务条件验收。

## 双向MCP如何使用

收到外部服务接入或前端工具暴露任务时，AI按 [双向MCP路线](../references/mcp-bidirectional.md) 整理真实服务、协议、权限、目标和完成回执，按 [接入清单](../templates/mcp-intake.md) 保存项目依据。任务仍由公司主AI派发，前端不重复建立调度系统。

工作流 ZIP 包含本 Skill、执行脚本、契约、测试、能力目录及 [公共组件 0.3.0](../assets/customizer-sdk/README.md)。独立组件包使用相同的附件和示例。语音和 MCP 页面服务另用完整源工程及 docs/mcp-integration.md。个人访问凭据由运行环境管理。

## 如何更新

新增能力或Skill路线时，同时修改能力数据、对应参考与测试，更新版本和CHANGELOG，再执行目录生成/检查、工作流测试和受影响的真实任务验收。完整步骤见 [MAINTENANCE.md](MAINTENANCE.md)。

安装器只维护自己的目录。升级会保留旧版本备份，有未登记内容或人工修改时保留原样并报告；不会覆盖其它Skills或安装全局hook。
