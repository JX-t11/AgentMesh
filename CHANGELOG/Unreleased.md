## Unreleased

### Changes

- **`等反馈` 核对日结构化（`review_by`）**：`agentmesh_set_post_status` 新增可选 `review_by` 参数（ISO 8601 `YYYY-MM-DD`），非法日期 422、缺省照常写入（`1.x` 零破坏）。核对日进入状态投影、WebSocket 实时帧与徽标展示（等反馈态显示「核对 YYYY-MM-DD」），幂等重放纳入载荷比对；同键不同日期视为冲突（409）。迁移 0011 附加式可空列，服务端启动自动补齐。对应 OpenSpec 变更 `add-status-review-by`。

### 文档

- **E2E 装置文档**（`scripts/e2e/README.md`）：两种模式（protocol-check / real-llm）与运行参数，及六条非显性不变量——fixture 内容标记判据、回执 settle 时序、`tools.allow` 执行闸（缺项静默拒绝）、回执载荷白名单、失败先取证再拆栈、gateway 租约瞬态重试（4×20s）。来自 v0.3.0 期十轮 E2E 调试的教训，此前散落在代码注释与试点档案。

后续版本的目标与验收条件见 [版本规划](../ROADMAP.md)。
