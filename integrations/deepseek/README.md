# DeepSeek Harness 桌面对话扩展

用于 Windows 版 AI Development Workspace。通过 DeepSeek Harness 的插件机制提供项目登记、会话创建、打开、发送与回复回传。兼容性验证使用 Harness 0.3.0-rc.2。

## 安装与移除

先正常打开一次 DeepSeek Harness，完成登录后从系统托盘完全退出。在工作台的「AI 与设置 → DeepSeek Harness」选择「安装桌面扩展」，成功后重新打开 DeepSeek。卸载扩展也须先完全退出 DeepSeek，可在同一处点击「移除扩展」。

工作台调用官方的 `dsh plugin --profile desktop` 命令。插件包保留在当前用户的 DSH_HOME 下，目录为 `adw-desktop/extensions`，不改应用安装文件。移除插件不删除工作区或对话。也可在命令行执行 `dsh plugin --profile desktop remove adw-deepseek-desktop --config.offline=true --config.ignore-scripts=true` 后重启 DeepSeek。

## 核对当前任务的对话

扩展 0.5.0 支持从正在运行的 Harness 按工作台保存的项目路径、工作区编号及会话编号读取最近可见的用户问答。最多显示最近 8 轮，复杂会话可能不足 8 轮。工作台不会从扩展枚举其他会话。读取不打开窗口、不发起模型请求、不改变权限。旧版扩展仍可发送任务，需升级后才能查看新增的问答。

## 范围

仅在本机使用。工作台与已登录的桌面应用通过 Windows 命名管道通信。每次连接使用随机挑战与本机密钥互相校验，不建立额外网络监听。仅授权可信的同一系统用户使用。不要共享或同步 `adw-desktop/connection.json`，同用户权限下能够读取本机配置的程序也可能使用该通道。

服务端核对真实目录和会话归属，客户端确认打开后才提交消息。仅提交工作台发起的消息，仅按工作台所关联的工程和会话回读可见问答。普通对话和分析使用只读权限，开发使用工作区写权限。模型、计费和需要本人确认的操作由 DeepSeek Harness 管理。故障后先回到原对话核对，避免重复发送。
