# 用 AI 开发前端需求

需要 Node.js 22.12 或更高版本，以及可以访问目标项目、运行命令和检查页面的本地 AI。Windows 用户解压后双击同目录的 `install.cmd`。其他系统，或习惯使用终端的同事，在这个目录执行以下命令。

```text
node scripts/manage.mjs install
```

看到 `installed`、`updated` 或 `unchanged` 就可以使用。安装位置是当前用户目录下的 `.agents/skills/frontend-task-workflow`。新开一个 Codex 对话，打开你真正要修改的业务工程，在聊天框发送一句需求。

```text
使用 $frontend-task-workflow，给设备列表增加名称搜索，搜不到时显示空状态，清空后恢复。同名设备要能单独勾选。沿用当前页面样式，做完请在浏览器验证。
```

也可以粘贴同事转来的任务原文和验收条件。AI 会先找项目已有页面和组件，再查随包物料。存在技术缺口时，由有联网能力的 AI 查官方文档和 GitHub。项目的真实字段、权限和业务规则由项目资料或任务负责人确认。

**查看结果**　让 AI 给出页面入口、实际改动、通过和未通过的检查，以及本次运行目录。继续已有需求时，提供原运行目录并说明新增条件。需要交接给公司系统时，核对 `result.json` 和最终复查结果。

**只想使用组件库**　打开 [公共组件用法和示例](assets/customizer-sdk/README.md)。工作流内已带 React 和 Vue 两套组件、样式及本地安装包。项目采用其他框架时优先寻找兼容的已有实现。

详细说明见 [日常使用](docs/USER_GUIDE.md)、[能力目录](docs/CAPABILITIES.md)、[UI 交接单](templates/ui-handoff.md)、[自动派发](docs/INTEGRATION.md)和[验证范围](docs/VALIDATION-0.5.md)。
