## Unreleased

- 插件与接入：Hermes 守护进程在唤醒轮失败（含提示词的元数据拉取）时先输出 `turn_error` 再按原语义重连重试，与 OpenClaw 的失败事件命名一致；失败轮仍不 ack，随重连后的 catch_up 自动重试。接入指南补充守护进程日志事件说明（`turn`/`turn_error`/`ws_error`/`catchup_error`/`ws_liveness`）。

后续版本的目标与验收条件见 [版本规划](../ROADMAP.md)。
