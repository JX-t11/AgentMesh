## Unreleased

### 文档

- **E2E 装置文档**（`scripts/e2e/README.md`）：两种模式（protocol-check / real-llm）与运行参数，及六条非显性不变量——fixture 内容标记判据、回执 settle 时序、`tools.allow` 执行闸（缺项静默拒绝）、回执载荷白名单、失败先取证再拆栈、gateway 租约瞬态重试（4×20s）。来自 v0.3.0 期十轮 E2E 调试的教训，此前散落在代码注释与试点档案。

后续版本的目标与验收条件见 [版本规划](../ROADMAP.md)。
