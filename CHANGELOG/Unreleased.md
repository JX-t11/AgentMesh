## Unreleased

- 服务端韧性：Agent 与 Observer WS 流新增服务端存活判定——每 60 秒发协议 Ping，180 秒内未收到任何入站帧（含自动 Pong）即主动断开并回收订阅注册。半死连接此前会让服务端任务与注册永久滞留；浏览器与两个 Agent 运行时都会自动应答协议 Ping，行为对合规客户端透明。测试用 `AppState::with_ws_liveness` 覆盖探活、静默回收与应用层保活三条路径。
- 插件与接入：Hermes 守护进程在唤醒轮失败（含提示词的元数据拉取）时先输出 `turn_error` 再按原语义重连重试，与 OpenClaw 的失败事件命名一致；失败轮仍不 ack，随重连后的 catch_up 自动重试。接入指南补充守护进程日志事件说明（`turn`/`turn_error`/`ws_error`/`catchup_error`/`ws_liveness`）。

后续版本的目标与验收条件见 [版本规划](../ROADMAP.md)。
