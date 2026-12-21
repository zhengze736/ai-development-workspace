# Skills 发现、选择与实际使用

主流程是 `frontend-evolution-delivery`（FEDS）。已核对其真实入口：它明确将旧的 `front-public-skills`、`ui-ux-pro-max-codex`、`frontend-design` 三链融合。旧入口只作为 FEDS 缺失时的回退或用户明确专项点名，不重复自动加载。真实的主/旧入口与专项描述已核对；未复制技能包或把其完整文本保存进工作流。

## 只读路由

```text
node scripts/skills.mjs route --task "React 普通表单修改" --project PROJECT_ROOT
node scripts/skills.mjs route --task "React GSAP 滚动驱动动画" --project PROJECT_ROOT --framework react
node scripts/skills.mjs route --task "只开发后端数据库接口，不做前端" --project PROJECT_ROOT
```

可选参数：`--kind auto|frontend|backend-only`、`--home HOME_DIRECTORY`、`--framework NAME`、重复的 `--skills-root PATH`、重复的 `--requested NAME`、`--attest-file JSON`。`--root WORKFLOW_ROOT` 用于明确工作流包位置，不是业务工程目录。

默认检查项目 `.agents/skills`、`.codex/skills`，以及当前用户 HOME 的 `.agents/skills`、`.codex/skills`（兼容 `Skills` 大小写）。只查 manifest 允许的同名 `SKILL.md`，不列举完整 Skills 目录、不扫描全盘、会话、密钥、日志或索引目录。检查目录/文件真实路径与链接边界，读取有界 frontmatter 并计算文件 hash，不缓存完整 Skill 文本，不执行其中任何脚本。

Figma 等插件根由调用者从当前可用 Skills catalog 取得准确目录后传入 `--skills-root`；该根需位于已声明项目或 HOME 内。不要遍历插件版本 cache。只在已检查根中找不到时记录 missing，不据此断言整台机器不存在插件。

普通任务只推荐 FEDS。明确 GSAP/动效才增加相关专项，普通 CSS、滚动条与明确“不使用 GSAP/不要动效”不触发 GSAP。浏览器验证只选一个可用入口：优先 Playwright，缺失时用 webapp-testing；已有脚本或浏览器 connector 的实际选择由宿主决定。代码简化和 Figma 也按明确需求选择。

纯后端声明优先，不因文本出现“前端”否定词或项目包含 React 就加载前端 Skill；“前端调用后端 API”仍属前端。关键词没有明确前端信号时返回 undetermined，先查项目与范围，不假装理解业务。

## 三种状态

- `discovered`：available/missing、真实路径、SHA256、来源与问题，仅证明检查到文件。
- `selected`：依据有限触发条件推荐的入口，带原因与 fallback，不证明 Agent 已读用。
- `applied`：默认空。Agent 实际读取对应 Skill、结合项目规则应用到任务后，才可提交 agent-attested 声明；它不是脚本自动执行或验收证明。

未知项目自定义 Skill 不在路由白名单时不会被读取或执行。用户或项目规则明确授权后，由 Agent 单独审查其目标、代码和适用边界，再遵循更高优先级规则处理。路由器只报告项目根的 `AGENTS.md/AGENTS.override.md` 路径与 hash；执行者仍需读取全部适用规则链及当前用户指令，不能把路由结果当规则全集或执行授权。

缺少必要 Figma 专属入口等前提时，暂停依赖工具调用的部分，继续独立工作，并明确 missing 和需提供的资料/入口。不因文件存在声称工具可用，不因选择成功声称浏览器、模型或业务验收完成。

## 任务记录接入

原始路由结果可写入任务 run 的 `skill-routing.json`。完成真实读用后，在计划的可选 `skillUsage` 数组登记：

```json
{
  "skillUsage": [
    {
      "name": "frontend-evolution-delivery",
      "path": "复制本次 selected 的真实路径",
      "sha256": "复制同一文件的真实 SHA256",
      "status": "applied",
      "reason": "说明实际读用后，哪些项目契约、最小修改或验证要求已应用到本任务"
    },
    {
      "name": "figma-design-to-code",
      "status": "unavailable",
      "reason": "说明本次明确根中未发现入口，以及依赖部分的处理"
    }
  ]
}
```

示例 path/hash 是填写说明，不可原样伪装真实数据。runtime 将此记录作为 Agent 声明带入 `result.context.skillUsage`，不把 selected 自动转换为 applied，也不以这些声明代替实际检查证据。

需要 CLI 输出 agent-attested applied 时，`--attest-file` 指向数组，条目为 `{name,path,sha256,summary,evidenceIds?}`。名称、路径和 hash 必须与当前 selected 一致，summary 说明实际应用；输出标记 `automaticExecution:false`。调用方可把其映射为 plan 的 `status:"applied"/reason:summary`。这些使用声明与业务验收证据仍是两件事。

## 更新与一致性

`catalog/skill-integrations.json` 是真源，`node scripts/skills.mjs generate` 生成 [SKILLS.md](../docs/SKILLS.md)，`check` 对不一致返回非零。修改触发策略或允许入口需更新 manifest/路由说明、测试、实际验证与版本变更记录。测试覆盖主流程发现、缺失回退、静态 CSS 与纯后端负例、插件根、路径逃逸、未知项目名称和声明状态；不代表所有专项 Skill 已在真实业务项目执行。
