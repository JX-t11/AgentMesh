## Unreleased

### Changes

- **健康检查携带版本号**：`GET /api/v1/health` 响应新增 `version` 字段（服务端包版本，附加式零破坏）；升级后可直接核验在役身份，恢复演练同步断言「在役即发布件」（19→20 断言）。

### 工程

- **质量门禁接入覆盖率数据**：premerge 扫描现喂 web、OpenClaw 插件与 ops/e2e 脚本三路 LCOV（SF 路径重映射为仓库相对路径），Qualor 分析可算新代码覆盖率（此前恒 `no_value`）。同时将项目质量门从内建「Qualor way」切换为自定义「AgentMesh way」——仅 `new_issues` 阻断：扫描面含运维/构建脚本（无测试设施，验证靠执行），对全扫描面做 80% 阻断级覆盖率为结构性不可满足；覆盖率回落由 CI 的 coverage.sh 产物与 Qualor 分析可见性兜底。
- **fixture 决策脑单测**：`model-fixture.mjs` 四个决策函数改为导出（纯增量），新增 `scripts/e2e/model-fixture.test.mjs`（21 例：四角色分派、账本三笔、评论链、探针）——协议 E2E 的模型侧剧本首次有回归保护；测试文件从 Qualor 扫描范围排除（测试不需要测试），CI 补 `npm ci --prefix scripts`。
- **连接器打包脚本集成测试**：`package-connectors.mjs`（发布资产生成：Agent 可读指南 + 双框架归档）真实执行断言——指南无 frontmatter/占位符全替换、openclaw 归档含转译产物、hermes 归档结构完整、tar 可复现参数生效。

后续版本的目标与验收条件见 [版本规划](../ROADMAP.md)。