# 公司任务系统与本地AI对接

0.5.0 支持日常对话和自动派发共用同一分析入口。已有任务 JSON 时运行 `node scripts/assist.mjs --file TASK_JSON`，分析过程仅读取项目资料和本地候选。业务项目可按需采用 [组件库](../assets/customizer-sdk/README.md)。任务原文和真实验收仍是交付依据。

准备、执行和回收须使用相同任务目录。重复 prepare 会保留同一版本的终态回执。启动或运行错误记为 executor_failed，执行尝试带有 attemptId。状态查询可以显示 executorLock 和 activeCheck。锁的持有者和已知子进程确认退出后才尝试恢复，归属存疑时保留待核对。被打断的检查需要重新执行。

同一检查沿用 check ID，验收引用最近一次的 evidence.id。要求至少一条必需验收。公司系统读取 `result.json` 时，同时运行 `node scripts/review.mjs --run RUN_DIRECTORY`，要求 completed、resultFresh 和 readyForHandoff 均符合交付条件。未归属的失败将提示 needs_review。核对可选项提示后，结果按实际状态交接。命令行复查只覆盖计划声明的文件，还需核对真实改动和浏览器行为。

公司系统负责分发和调度，本地工作流负责前端任务执行。本版本采用任务文件、可生成的执行提示及结果文件作为稳定边界，不假定公司已有HTTP、WebSocket或消息队列的具体接口。

## 两种入口

桌面使用：公司系统把需求文字或任务JSON交给同事/本地对话，本地AI调用 `$frontend-task-workflow`。

命令行对接：先准备符合schemas/task.schema.json的任务，再执行：

```text
node scripts/bridge.mjs prepare --task TASK_JSON --run RUN_DIRECTORY
```

prepare只接收任务并生成prompt.md与receipt.json，不会自行开发代码。具备本地Codex CLI、登录和项目权限的机器可以进一步执行：

```text
node scripts/bridge.mjs dispatch --task TASK_JSON --run RUN_DIRECTORY --timeout-ms 900000
```

dispatch调用本机已配置的Codex，沿用其模型与规则，使用workspace-write沙箱；不添加绕过审批或沙箱的参数。环境无法执行时返回明确失败/未完成回执，不把进程退出0当作前端任务完成。使用其他本地AI时，读取prepare生成的prompt.md并按同一工作流执行，再收取result.json即可。

本机Windows CLI实测可以读取任务、修复代码并写入结果，但验证子进程遇到过 `spawn EPERM`。这类环境的结果会保留blocked；使用具备必要执行权限的本地AI续接同一run目录完成检查，不关闭沙箱或修改全局权限来伪造成功。首次接入每台机器时，需要用一个小任务验证其实际文件、子进程和浏览器能力。

## 任务内容

必需字段：schemaVersion、id、projectRoot、request、deployment:false。acceptanceCriteria为可验证完成条件；scope列允许和排除的项目相对路径，references携带资料引用。context与sourceRouting可记录公司任务关联标识，不能承载密钥。

0.4.0继续兼容原schemaVersion 1。需要SDK/MCP/语音/宿主运行时验收时，在对应acceptanceCriteria中增加integrationRequirement，计划写integrationContracts；检查或外部证据附integrationEvidence。详见 [集成验收契约](INTEGRATION_ACCEPTANCE.md)。分发系统可声明必须实机验收，执行者不得以模拟结果替换；降低环境或删除完成语义需走明确任务修订。

派发任务与运行时MCP工具是两个边界：前者要求本地AI修改、测试并交付项目，后者在已登记能力范围内操作在线页面。不能把一次页面工具调用当作源码研发任务的completed结果。外部MCP和前端工具接入按 [双向MCP路线](../references/mcp-bidirectional.md) 执行；公司主AI的实际导入格式、网络与身份依据需由目标环境提供。

scope采用文件或目录前缀，例如 `{"include":["src"],"exclude":["src/generated"]}`，不支持glob。检查依赖可以作为只读baseline登记，即使它们不在允许修改的范围内。

自然语言接入由本地AI整理契约。技术字段、项目判断和验证命令不应转嫁给非前端同事。缺少业务事实时，本地AI回传明确问题。

相同id相同输入可继续/查询；相同id不同输入不得覆盖原任务，需显式amend并记录原因。部署字段必须为false；本版本无法通过任务文本启用上线。

## 结果收取

run目录的result.json包含taskId、status、summary、changedFiles、逐项acceptance、checks、remaining和sourceRouting。completed需要必需验收有通过证据且当前声明基线一致；failed、blocked、needs_input都不能当作完成。

0.2.0增加可选的plan.skillUsage，结果保存到context.skillUsage：记录实际读取和应用的Skill名称、路径、SHA256与理由，或必要Skill不可用的事实。它是执行者声明，不是自动证明。没有该字段的旧任务仍可读取；工作流升级会改变验证基线，继续旧任务时需要重新核验并执行受影响检查，不能直接复用旧completed结果。

调用方应同时检查工作流结果及新鲜度。自动检查与人工/浏览器证据保留不同类型；人工证据是明确的执行者报告，不是脚本自动证明。

receipt.json是启动器回执，记录执行器是否启动、退出、超时以及最终结果位置。它与任务结果不是同一概念。进程失败或result.json缺失时，不得仅凭final-message.md中的自然语言宣称任务通过。

本包不主动把结果发送到任务中的未知URL。公司系统可以读文件、收集stdout回执，或在自己的可信适配层实现回调。部署与上线只保留未来版本扩展点。

## 环境与权限

桌面Agent需要文件、终端和必要的浏览器/网络工具。命令行dispatch需要已登录的Codex CLI；本工作流不读取或复制登录凭据。没有这些工具的纯聊天环境只能解释方案。

每个任务使用独立run目录；并行任务使用各自隔离工作区或明确不同文件范围。现有Git/SVN选择遵循项目规则。所有检查脚本在执行前由Agent审查，runtime防误操作检查并不构成安全沙箱。

官方接入依据：[本地Skills](https://learn.chatgpt.com/docs/build-skills)、[非交互执行](https://learn.chatgpt.com/docs/non-interactive-mode)。具体CLI能力以本机help与版本核对。
