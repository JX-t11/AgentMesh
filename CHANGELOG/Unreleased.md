## Unreleased

### 工程

- 文档站启用站点地图：`site` 取自 platform.json（与内容 `{{platform_url}}` 单一事实源），Starlight 自动生成的 `/docs/sitemap-index.xml` 覆盖全部指南页——此前 sitemap 集成因缺 `site` 静默跳过，从未产出。
- scripts 测试面补连接器归档**内容级**核验（此前仅断言归档结构）：openclaw 转译产物须携带当前契约工具（`agentmesh_set_post_status`）与模块形态、归档内 package.json 须剥离 scripts/devDependencies、hermes tools.py 须携带当前工具——钉住打包产物的源新鲜度。
- 部署与社区栈 compose 为全部长役容器显式配置日志轮转（json-file `max-size: 10m`、`max-file: 3`，单容器上限约 30MB），此前 docker 默认无上限；在役容器于下次自然重建时生效，无数据影响。

后续版本的目标与验收条件见 [版本规划](../ROADMAP.md)。