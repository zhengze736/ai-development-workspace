# 工作流运行与维护

本路线描述任务执行与维护的指导。CLI 的当前命令以 [接入说明](../docs/INTEGRATION.md) 为准；哪些路径真实运行过以 [验证记录](../docs/VALIDATION.md) 为准，不把入口存在当成业务任务已经完成。

## 接收、识别与续接

输入遵循 `schemas/task.schema.json`：有稳定任务 ID、项目根目录、需求与 `deployment:false`，可带验收条件、范围、资料和上游上下文。没有关键字段或业务资料时先输出具体缺口。

项目 probe 读取明确项目的规则、入口、配置、锁文件和目标源码。包名证明技术可能存在，真实导入和页面调用才证明实际使用；不扫描历史会话、日志库、索引库或无关重目录。

技术路由先运行 `node scripts/catalog.mjs search --query "React 表单" --limit 5` 获取小范围 ID、参考入口与检查项，再结合 probe 的实际项目证据选择 reference。未知技术返回 research 建议，关键词命中不构成实现或版本支持证明。

同一任务 ID 的重复输入要核对内容与已保留状态，不重复覆盖其它任务。中断续接从紧凑状态恢复目标、范围、已修改文件、检查结果与下一步，不能仅凭旧摘要宣布完成。

## 计划、执行、证据与结果

按 `schemas/plan.schema.json` 建立需求与验收映射、文件范围和检查计划。业务口径、权限、资源或目标不明时只暂停依赖部分，不盲目填补。

检查从项目真实命令选取，实际运行才成为证据。失败记录需区分基线和本次变更；修复后只重跑相关检查。可见页面需浏览器证据，无法运行的必需项不能标 passed。

完成门槛由验收、范围和检查共同决定；`schemas/result.schema.json` 的结果明确 `completed/needs_input/blocked/failed`、检查、剩余项和来源上下文。回传以本地结果文件为产物，不自动向外部系统发送消息，也不把研发 build 变成上线。

## 安装、更新与能力同步

`scripts/manage.mjs` 提供 verify/install/pack。分享包核对元数据、文件清单和校验和；安装目录按当前用户解析，不包含固定用户路径。安装器保护既有未受管理内容和本地修改，更新前仍需审查对应变更。

能力改变必须同步目录项、小范围 reference、对应测试或验证证据以及 `CHANGELOG.md`，再执行 `catalog.mjs validate/generate/check`。只新增依赖或资料不能把 guided 升级为 verified。

公共组件包从配置位置或随包 `assets/customizer-sdk` 定位，读取实际清单；不要自动安装到业务仓库、替换其它 Skills 或添加全局 hook。部署、生产上线与发布保持排除。
