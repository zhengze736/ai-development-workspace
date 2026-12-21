# 0.4.0双向MCP路线与配套运行时验证

工作流继续负责前端任务的分析、开发、测试、修复和交付。新增规则覆盖多MCP服务接入以及前端能力提供给主AI；后端开发、部署和上线没有成为默认工作范围。本次配套运行时开发属于单独明确授权的本地集成任务。

## 工作流包

SKILL、派发提示、接入清单、能力目录、按需路由、维护说明与版本同步为0.4.0。新增两条路线保持guided：有完整接入指导和配套工程的限定验证，不代表任意项目、协议或外部服务均已接入。普通React/Vue任务不自动启用MCP路线，原schemaVersion 1与集成验收字段保持兼容。

包内Customizer SDK附件仍为0.2.0，逐文件hash沿用附件manifest。MCP连接器、stdio桥、运行时服务和浏览器页面在完整源工程中，未包含在工作流ZIP；本地服务登记、令牌、模型与客户端账户也不随Skill分发。

工作流源码自动回归111/111通过；5项独立CLI门禁演练符合预期。新增路由检查能定位外部MCP和前端工具方向，普通布局/表单任务不启用MCP专项。目录生成/一致性、Skill入口结构和附件指纹通过本包manage verify校验。证据位于配套工程artifacts/mcp-validation-20261103/workflow，独立解压包与安装记录随交付保留在该目录。

## 配套运行时已验证范围

| 验证层 | 结果与证据 | 证明边界 |
| --- | --- | --- |
| 主工程自动回归 | 12个测试文件、204项通过 | 内核与既有运行时、持久工作区、HTTP/WS/MCP、身份/目标、外部连接器与桥接的已覆盖行为 |
| 官方开源MCP | 本机filesystem真实部署、9项通过 | 固定提交、隔离文件目录、两个明确协议版本；不等于客户MCP通过 |
| 浏览器完整协议链 | stdio桥→HTTP MCP→WS→Chrome、12项通过 | 无HTTP/WS mock，实际页面执行/回执、多标签隔离、预检/幂等/撤销重做/刷新与本地ASR草稿 |
| 页面诊断与可访问性 | 上述浏览器报告包括诊断页、1600/390视口与axe检查 | 当前Chrome和React示例页面；不扩展到所有框架、浏览器或读屏软件 |

配套工程证据目录为artifacts/mcp-validation-20261103。官方服务记录为external/official-filesystem-report.json，浏览器最终记录为browser-final/report.json。源码测试位于tests/runtime/workspace*.test.ts、tests/mcp-client/registry.test.ts、tests/mcp-bridge/bridge.test.ts；完整自动回归使用工程根目录的npm test，独立ZIP不具备这些主工程测试的依赖。

官方仓库为https://github.com/modelcontextprotocol/servers，固定提交194cc86e3ae6400958555bd4116849d822d69263，对应release v2.2.0中的filesystem包2.1.0。隔离Node 24.22.2运行该服务；主项目没有被整体迁移到该版本。连接器/桥接采用官方SDK2.4.0，HTTP适配包2.1.2；实际协议分别核对2026-07-28及2025-11-25，SDK版本不能代替协议观测。

服务只读取任务自有fixture目录。工具发现、批准指纹、允许工具与目录边界都真实验证；本机访问令牌与隔离profile用于验证可信身份边界，不能据此宣称已接入公司OAuth/SSO。

## 验收边界

页面rendered表示对应配置已提交给浏览器，不证明自然语言语义必然正确、UE执行或TTS播完。本轮MCP浏览器检查没有调用文字大模型、UE或物理麦克风；ASR读取实际录音文件并调用本地识别服务，不等同于现场采音。文字模型、公司主AI客户端、UE原生语音与客户服务应按目标工程的证据分别验收。

原有React/Vue任务演练记录仍属于0.3.0轮次，不冒充0.4新跑的完整研发任务。历史临时目录遵循用户保留决定及既有策略拒绝，不重复删除。

## 维护验证入口

在解压后的frontend-task-workflow目录中执行：

```text
node scripts/catalog.mjs check
node scripts/skills.mjs check
node scripts/manage.mjs verify
node scripts/test.mjs
node scripts/integration-smoke.mjs --out NEW_DIRECTORY
```

NEW_DIRECTORY须不存在。门禁演练使用明确标注的固定模拟轨迹，验证模拟完成、实机缺证据、SDK未交付、受理冒充渲染与轨迹篡改；它不是实际MCP/模型/设备联调。工作流证据范围是声明文件和检查记录，仍需实际源码审查、目标页面和外部系统的独立证据。
