# 018 可公开源码与第三方许可边界验收

2026-12-15 · GitHub，Windows / Python 3.12 / Node 18。

- L1 复盘服务与历史回测已改用仓库自有 `market_math.py`、`market_review.py`。全仓 Python 79 项测试通过，前端 15 项测试通过，生产构建通过。
- L2 旧数据库仍在 Git 忽略的本机 `apps/Fupan/data/fupan.db`。哈希为 `4C87C1642B400095F3F0B9F23CA2339B441A92862459594EEFEC9979CA86725A`。Fupan 源码的 150 个跟踪文件已移除。
- L3 MIT 许可的 Fupan3x1 与其许可证继续保留。QuantLab 是用户自带的 A 股日线策略回测工作台，作为子应用纳入仓库，并可单独启动。
- L4　提交 `5bb9f19` 已强制同步 GitHub `main`。在可达的新分支历史逐个提交扫描，Fupan 源码路径为 0，旧口令匹配为 0。清理了本地 `refs/original` 和 reflog。GitHub API 确认仓库仍为私有。
- L5　量化工坊只监听本机 `127.0.0.1:8765`，旧 Fupan 数据库仅用作本机历史档案来源。GitHub 旧提交中的三个部署验证脚本与公开的 Fupan 上游版本内容一致，仅有换行格式差异。公网服务地址来自上游项目，现有证据无法将其归为用户的实例。撤回要求用户轮换公网 Fupan 服务口令的结论。

- GitHub 首页增加项目介绍、启动命令、QuantLab 入口和三张真实页面截图。Chromium 使用隔离的合成日线与模拟快照验证因子图鉴、带买卖标记的回测，以及市场复盘的 11:35 版本切换。
- 新建的 `player-yangzheng/quant-workshop` 从独立根提交开始。未登录访问首页返回 200。新仓库中旧 Fupan 提交返回 404，README、三张截图及 MIT 许可均已上传。
