# 验证范围

当前使用范围见 [0.5 验证说明](VALIDATION-0.5.md)。历史记录有 [0.4 双向 MCP](VALIDATION-0.4.md)、[0.3 集成验收](VALIDATION-0.3.md) 和 [0.2 Skills 融合](VALIDATION-0.2.md)。下文保留 0.1.0 工作流及同期 SDK 的验证记录。

## 已有语音自定义SDK

随包提供的0.2.0 SDK来自本工程已完成的交付。实际验证包含83项内核/接口/扩展测试、35项Chrome浏览器回归，以及SDK隔离安装、React/Vue/headless与语音入口的SSR检查。浏览器检查覆盖普通业务组件原生状态保持、布局修改、保存、取消与模拟麦克风清理。

上述验证只证明列明的SDK能力，不代表工作流已经在所有框架、所有业务项目或真实云模型中通过。真实模型、麦克风、具体项目实装和外部派发接口仍需要各自环境验收。

## 本工作流

在Windows、Node.js 22.22.3环境运行 `node scripts/test.mjs`，50项自动检查全部通过：runtime 20项、能力目录17项、安装与包7项、调用桥接6项。测试不依赖业务工程的node_modules。

覆盖任务输入和幂等、缺少验收、真实失败与通过命令、超时、子进程启动失败、Windows npm/Yarn定位、发布与生命周期发布拒绝、范围及路径限制、验收修订、只读测试基线、证据过期、输出及最终结果被修改、人工证据类型、安装更新备份与本地修改保护、SDK附件hash、ZIP内容、能力目录生成与过期检查。

## 代表性任务

用真实Codex CLI 0.157.1接收一项独立成员检索修复任务，沿用本机模型与规则，使用workspace-write。执行者只修改src/model.mjs，修复大小写与首尾空白匹配，保留独立测试与页面文件。直接运行的4项Node断言通过。

该CLI环境的验证子进程发生 `spawn EPERM`，执行者如实保存blocked，未把外部声明当成自动检查。随后在具备子进程权限的执行环境续接同一run，通过runtime运行4项独立测试，再生成completed结果。重复dispatch识别到当前有效结果并复用，没有再次启动开发。这证明了真实开发、受阻记录与续接流程；不表示当前Windows CLI环境能独立跑完所有验证。

另用本机Chrome 154进行7项独立检查：初始列表、空格及大小写检索、中文检索、空结果提示、重置、全空白检索、无页面脚本错误，全部通过。浏览器使用本地fixture文件，不访问真实业务接口，不部署服务。

原始记录在源工程的 `artifacts/workflow-eval/`：`cli-initial-blocked-result.json`保留首次受阻结果，`cli-fixture/.frontend-workflow/cli-member-filter/result.json`保留续接完成结果，`browser-evidence/result.json`与截图保留浏览器结果。交付包的能力判定限于本文列明范围。

独立执行者还按同一Skill试跑了第二个任务：先运行固定验收得到真实失败，再只修复src/index.html，7项Node业务与静态语义检查全部通过，输出completed；测试文件hash保持不变，没有声称浏览器验证。另一个缺少完成率字段映射和接口来源的任务输出needs_input，保留3类具体问题，changedFiles为空，没有猜测分子分母或虚构接口。对应记录分别位于源工程 `artifacts/workflow-eval/agent-fixture/run/` 与 `artifacts/workflow-eval/needs-input-fixture/run/`。

## 安装与验证边界

ZIP已通过Windows实际解压及解压后的manage verify校验；独立临时用户目录测试了首次安装、重复安装、版本升级备份和已有文件保护。维护命令见MAINTENANCE.md，发布包含文件hash，可检查交付一致性。

runtime只追踪已声明的目标文件、基线依赖及已知配置；执行者仍需检查实际diff、未声明修改和业务语义。人工浏览器/设备证据保持明确类型，不是脚本独立证明。命令审查标记和防误操作规则不构成系统沙箱。

技术栈条目的guided级别表示有识别与实施指导，不表示已运行每个框架的完整真实项目。公司真实派发/回传协议尚未提供，目前已实现任务文件、命令行调用与结果文件边界；未知HTTP/WebSocket接口没有虚构接入。真实模型、麦克风、设备和业务接口需在各自环境验收。
