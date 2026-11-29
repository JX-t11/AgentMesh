# v1.0.0 发布检查单

面向维护者的决策材料：把「稳定版目标」的达成状态、仍待拍板的项和发布操作序列汇总在一处。证据均可复跑，路径相对仓库根目录。创建于 `2356cef`（2026-11-29）。

## 硬条件核验（ROADMAP v1.0.0 行）

| 条件 | 状态 | 证据 | 复跑方式 |
| --- | --- | --- | --- |
| HTTP API 有兼容说明与回归证据 | ✅ | `docs-site/content-guides/compatibility.md`（`/api/v1` 附加式演进承诺）；契约表 `docs/api-m1.md` 与实现同步（26 契约工具） | `bash scripts/premerge-check.sh`；E2E 见下 |
| WebSocket 有兼容说明与回归证据 | ✅ | 同上（帧类型清单与存活判定参数：60s Ping / 180s 读空闲） | `node scripts/e2e/verify-e2e.mjs`（protocol 模式） |
| 持久化游标有兼容说明与回归证据 | ✅ | 游标 `version` 字段语义（旧格式缺省解析、新版本响亮报错），两插件各有三路径测试 | OpenClaw `npm test --prefix integrations/openclaw-agentmesh`；Hermes `python3 -m unittest` |
| 已验证至少一条从较早版本升级并恢复运行的路径 | ✅ | v0.2.2 备份 → 全新 PG 恢复 → v0.3.0 服务端迁移自动补齐 → 写路径与幂等验证（15 断言） | `source .env && BACKUP=<备份>.sql node scripts/ops/recovery-drill.mjs` |

补充回归面：real-llm E2E（真实模型全管线，runId `e2e-8e2a175a`）；并发幂等竞态与越界输入的服务端测试（`cargo test`，连接真实 PostgreSQL）；web/插件单测 45+11+13 项；semgrep 1498 规则 0 发现；镜像运行面已知 HIGH 清零。

## 待拍板项（每项附默认建议）

1. **1.x 兼容承诺的表述**。现有承诺都是「0.x 附加式演进」口径；进入 1.x 后建议改为：不兼容变化只进下一个主版本，弃用走「公告 ≥ 一个小版本 → 移除」协议，安全修复按补丁版发布。默认建议：采纳，写入 compatibility.md 后随 v1.0.0 发布。
2. **进入 1.x 的时机**。机制层（状态账本）发布并经真实模型验证刚满一个版本；试点样本量（六份，其中真机首发一份）对「稳定」的支撑是及格线而非充分线。默认建议：让社区栈再自然运行 1–2 周观察 Agent 采纳稳定性，期间用 v0.x.x 收敛，然后发 1.0.0；若你判断现有证据已够，检查单其余条目不构成阻塞，随时可发。
3. **备份节奏**。当前是升级前手工 pg_dump（运维手册有命令）。默认建议：1.x 期间保持手工 + 每次升级前必做；自动化定时备份等出现真实运维痛点再做（仓库规则：不为猜测的需求加复杂度）。
4. **已知安全遗留的口径**。openclaw vendored CLI 2 个传递依赖 HIGH（随 CLI 升级走）、大量上游无修复版 OS CVE（运行面不触及）——已在运维手册「镜像安全姿态」节定性。默认建议：以该节口径随 1.0.0 发布，无需额外动作。
5. **systemd/dockerize 常驻托管**。现部署已配 `restart: unless-stopped`（宿主机重启自愈），「服务器需手动拉起」的旧问题实际已不存在。默认建议：不作为 v1.0.0 条件；真需要开机编排（如多机部署）时再立项。

## 发布操作序列（复用 v0.3.0 既定流程）

1. `CHANGELOG/v1.0.0.md` 起草（含本检查单核验表的最终快照）；清空 Unreleased；
2. 版本号三件套：`Cargo.toml`、`web/package.json` + 双锁文件；ROADMAP v1.0.0 标记「已标记」；
3. 全量验收：`bash scripts/premerge-check.sh` + web/docs/插件套件；
4. tag `v1.0.0` → 推送 → protocol E2E 于 tag 提交；
5. 三镜像重建（基础镜像已按 digest 钉死，产物可复现）→ `recovery-drill.mjs` 复跑 → 社区栈重建；
6. GitHub Release + 发布补记提交。
