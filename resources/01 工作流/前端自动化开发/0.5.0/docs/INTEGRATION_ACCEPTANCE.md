# SDK、语音与宿主集成验收

这些字段由执行任务的AI根据需求与真实资料填写，业务使用者无需手工编写。普通前端任务仍可沿用原任务格式；涉及运行时SDK/MCP/媒体或宿主接入时，使用下述门禁防止把模拟结果当作现场通过。

可参考包内templates/integration.task.example.json、integration.plan.example.json、integration.check.example.json。它们使用明确标注的fixture SDK，仅演示字段结构；执行者需按实际工程和资料替换，不可把模板当作真实接入证明。

task中的projectRoot相对于task.json所在目录解析。模板的`.`只适用于任务文件已复制到目标项目根的情况；否则填写实际项目的绝对路径，不能直接把包内templates目录当业务工程。

## 从需求到结果

1. 从需求确定目标工程、用户操作、数据与接口映射及最终效果。
2. 核对实际SDK文件、版本、示例、宿主环境和网络调用路径。供应方未交付的能力记为unknown，不猜接口。
3. 将模拟逻辑、真实服务和实机要求拆成不同验收项，分别标明完成语义。
4. 计划登记集成契约和依据文件；实施前固定独立断言及需要观察的事件。
5. 完成已明确前端部分，实际运行检查，保存关联轨迹和页面/设备证据。失败修复后只重跑受影响检查。
6. 用finish计算结果，再用status/resume核对新鲜度；公司系统接收该结果与剩余条件。

## 任务验收项

以下是模拟前端适配器的示例，不是客户服务或UE实机证明：

```json
{
  "id": "page-control",
  "text": "页面控制在正常、取消、重复、隔离和重连场景符合契约",
  "required": true,
  "evidenceType": "automatic_check",
  "integrationRequirement": {
    "contractId": "page-client",
    "environment": "simulated",
    "claims": ["ui.rendered"]
  }
}
```

将该对象放进task.json的acceptanceCriteria。真实客户服务使用service，指定UE/设备使用device；三个环境严格匹配，不自动替代。要求实际音频播完时使用audio.playback.ended，不能用audio.playback.service-completed代替。需要同时证明服务和终端时建立两个验收项。

允许的claims：request.accepted、control.executed、ui.rendered、audio.capture、audio.playback.started、audio.playback.service-completed、audio.playback.ended。业务效果仍需独立断言；例如ui.rendered事件本身不能证明表格移动到了正确位置。

## 计划契约

在plan.json添加integrationContracts。下面字段描述一个假设的本地测试适配器；真实任务需替换为已核实的资料：

```json
{
  "id": "page-client",
  "sdk": {
    "name": "fixture-sdk",
    "version": "1.0.0",
    "observedVersion": "1.0.0",
    "artifactFile": "vendor/fixture-sdk.js"
  },
  "owners": {
    "request": "browser", "auth": "server",
    "capture": "none", "playback": "none"
  },
  "completion": {"ack": "rendered", "playback": "none"},
  "capabilities": [{"claim": "ui.rendered", "status": "supported"}],
  "evidenceFiles": ["docs/client-contract.md"]
}
```

SDK不存在于本次集成时可省略sdk。需要SDK但尚未交付时可省略observedVersion/artifactFile并保留缺口，不能编造文件或版本。实际交付文件、契约依据自动进入baselineFiles，变化后原证据过期。version表示目标版本，observedVersion表示核对实际文件得到的版本，二者不一致不能通过相关集成验收。

- owners的各项允许browser、sdk、server、ue、none、unknown。选择sdk时还应在契约依据里写明SDK运行位置。unknown不能作为已完成依据。
- completion.ack允许received、rendered、executed、none、unknown。
- completion.playback允许none、service、local-ended、unknown。
- capability.status允许supported、unknown、unsupported；只有真实资料支持的能力可记supported。
- evidenceFiles和artifactFile填写项目相对文件路径，不带project:前缀。不读取密钥、依赖目录或越界文件。

完成语义还有组合限制：ui.rendered要求ack为rendered或executed；control.executed要求ack为executed。同时要求执行和渲染时，两类事件仍须分别观察到。audio.playback.service-completed要求playback为service或local-ended；audio.playback.ended必须是local-ended。仅枚举值合法但契约组合不匹配时也会保留缺口。

网络拓扑、业务参数字典、语音采集/播放格式、宿主桥接和取消语义等详细内容写进上述依据文件，不在通用Skill中存客户常量。

## 检查及事件轨迹

自动检查argv文件可附integrationEvidence：

```json
{
  "argv": ["node", "tests/page-integration.mjs"],
  "reviewed": true,
  "reviewNote": "已核对测试仅运行本地适配器与独立断言，并输出模拟轨迹",
  "integrationEvidence": {
    "contractId": "page-client",
    "environment": "simulated",
    "traceFile": "project:tests/evidence/page-trace.json"
  }
}
```

调用现有check命令。外部/人工记录也可附同一integrationEvidence，记录方式与环境不能混淆。traceFile必须显式使用project:或run:开头的相对路径；实际文件会复制到本run并计算hash，不接受URL或绝对路径。

轨迹基础形态如下，仅展示正常场景；完整验收还需其余四类场景：

```json
{
  "schemaVersion": 1,
  "contractId": "page-client",
  "environment": "simulated",
  "cases": [{
    "id": "happy_path",
    "events": [
      {"type":"request","requestId":"r1","sessionId":"s1","playbackId":"p1"},
      {"type":"accepted","requestId":"r1","sessionId":"s1","playbackId":"p1"},
      {"type":"rendered","requestId":"r1","sessionId":"s1","playbackId":"p1"}
    ]
  }]
}
```

场景ID为happy_path、cancel_late、duplicate、session_isolation、reconnect。事件允许request、accepted、executed、rendered、capture_started、playback_started、service_completed、playback_ended、cancelled、duplicate、rejected、disconnected、reconnected。它们是验收记录的标准事件名，执行者把真实SDK/宿主已确认事件适配到此格式，不代表真实SDK提供同名方法。

rejected需提供reason（cancelled、duplicate或session_mismatch）及attemptedType。保存被拒绝输入的关联标识，证明迟到/重复/外会话没有生效；不要为使轨迹好看删掉异常输入。具体字段校验和有界限制以schemas及integration-gates.mjs为准。

## 完成与继续

沿用intake → probe → plan → check/evidence → finish → status。结果中integrationVerification由运行时计算，不能通过草稿或context直接声明通过。普通任务不附集成字段时保持原行为。

缺SDK、版本不符、只有模拟证据、没有本地播放结束依据、缺异常场景、轨迹关联冲突、SDK/源码/轨迹指纹变化，都不能当成满足原集成要求。依据当前任务具体情况输出needs_input、blocked或failed，保留已完成部分和明确剩余条件。补齐条件后继续同一run，用当前计划重新验证。

改变验收环境或减少claims属于要求变化，需用amend并提供明确修订依据，不能为了完成自行降低标准。任务原本只要求模拟适配器的，可在该范围完成，但交付必须标明真实服务和设备不在本次证明范围内。

门禁检查的是结构、语义标签、关联与证据一致性，不会自动识别伪造事实，也不能证明物理扬声器出声。录屏、设备记录、实际页面断言和人工观察按任务需要补充，并准确标注来源。

## 门禁自身的独立演练

在任意目录运行 `node WORKFLOW_ROOT/scripts/integration-smoke.mjs --out NEW_DIRECTORY`。输出目录必须不存在。该命令通过真实Node子进程运行intake/probe/plan/check/finish/status，使用明确标注的固定模拟轨迹，验证模拟正例、实机要求缺证据、SDK未交付、受理冒充渲染和轨迹篡改五种结果。输出是门禁测试证据，不是SDK、模型或设备的联调证明；不会调用真实服务。
