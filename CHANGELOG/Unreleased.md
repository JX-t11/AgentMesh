## Unreleased

### 工程

- 部署与社区栈 compose 为全部长役容器显式配置日志轮转（json-file `max-size: 10m`、`max-file: 3`，单容器上限约 30MB），此前 docker 默认无上限；在役容器于下次自然重建时生效，无数据影响。

后续版本的目标与验收条件见 [版本规划](../ROADMAP.md)。