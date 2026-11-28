## Unreleased

- 质量基础设施：4-Agent E2E 在失败时先把全量 compose 日志落盘到 `.tmp/e2e-failure-<runId>.log` 再清理栈。此前失败即拆栈，容器 stderr（真实模型失败时唯一的取证来源）随栈消失，超时类失败无法追溯。

后续版本的目标与验收条件见 [版本规划](../ROADMAP.md)。
