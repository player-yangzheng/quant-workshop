# 当前工作
2026-12-15 · [019 后端目录整理](../../specs/019-backend-layout/acceptance.md) Python 业务模块移入 `workshop/`。新模块入口与原服务入口均通过本机验证。

2026-12-15 · [018 公开仓库迁移](../../specs/018-public-source-cleanup/acceptance.md) 量化工坊已在 GitHub 同名新仓库公开。新历史从审查后的源码开始，展示页保留使用指南和三张实际运行截图。

2026-12-15 · [018 可公开源码与第三方许可边界](../../specs/018-public-source-cleanup/acceptance.md) Fupan 源码已从 GitHub 主分支历史移除。经身份验证仍可按旧提交哈希读取已移除的文件，现有仓库保持私有。量化工坊在本机运行，旧部署脚本来自 Fupan 上游。

2026-12-15 · [017 市场复盘快照刷新](../../specs/017-review-refresh/acceptance.md) 本地验收中。工坊复盘使用隔离数据库副本，支持盘中快照、定时检查点与日线历史重建。

2026-12-14 · [015 市场环境与多轮复盘](../../specs/015-adaptation/acceptance.md) 已在 8765 启用。默认六轮，扩展训练历史、逐笔买点归因、逐段复核与双倍费用对照。六轮未通过升版，保留原规则与旧报告。未发布。

2026-12-14 · [013 半年板块组合自进化](../../specs/013-portfolio/acceptance.md) 和 [014 复盘多指数](../../specs/014-index/acceptance.md) 已在本机 8765 启用。右侧助手可运行组合回放。半年历史使用同花顺涨停榜首题材，实时行业规则未被替换。复盘默认上证，支持七项指数。结果和行情缓存仅在本机。

2026-12-14 · [011 板块热度与轮动](../../specs/011-rotation/acceptance.md) 和 [012 复合卖点自进化](../../specs/012-evolution/acceptance.md) 已在本机 8765 启用。右侧助手默认展示最多 8 个精选行业，完整排行、轮动回放和前期热点独立可查。个股验证可比较减半、清仓与重新入场。DeepSeek 按需执行两轮训练反馈，未自动替换原规则。仅本地开发。

2026-12-14 · [010 热门板块选股](../../specs/010-radar/spec.md) 已在 8765 启用。右侧助手默认自动扫描，保留单股入口，见[验收](../../specs/010-radar/acceptance.md)。

2026-12-14 · [009 个股右侧助手](../../specs/009-trend/spec.md) 和 [008 工坊内置资讯采集](../../specs/008-collector/spec.md) 已部署在本机。原 Codex 任务已删除。服务每日 15:30 自动采集，可切为手动。新简报默认不归档。个股入口支持规则建议及分段验证。未推送。

2026-12-14 · [007 定时资讯研读](../../specs/007-briefs/spec.md) 已在本机启用。快讯研读支持查看每日简报、回查出处和按截点读档，实时快讯保留独立入口。仓库保持私有，未推送。见[工程验收](../../specs/007-briefs/acceptance.md)。

2026-12-13 · 项目英文名统一为 Quant Workshop，中文名保留量化工坊。[GitHub 仓库](https://github.com/player-yangzheng/quant-workshop) 与 npm 包名统一为 `quant-workshop`。

2026-12-13 · [006 历史回测工作台](../../specs/006-console/spec.md) 本机 8765 已更新。主图可放大并自由组合副图，参数和逐笔结果在图下。见[工程验收](../../specs/006-console/acceptance.md)。

2026-12-13 · [005 口语构思](../../specs/005-ideas/spec.md) 本机 8765 已更新。实验室默认进入 AI 构思，可补充想法生成新版本。保留独立单指标工具。见[工程验收](../../specs/005-ideas/acceptance.md)。

2026-12-13 · [004 随页问答](../../specs/004-coach/spec.md) 本机 8765 已更新。右下角或 Alt + Q 打开，预览摘要和截图后发送给 DeepSeek。见[工程验收](../../specs/004-coach/acceptance.md)。

2026-12-13 · [003 读懂每笔历史模拟](../../specs/003-replay/spec.md) 已在本机 8765 更新。逐笔标记、触控板平移与收益坐标见[工程验收](../../specs/003-replay/acceptance.md)。

2026-12-13 · [002 读懂因子和市场](../../specs/002-reading/spec.md) 已上线本机 8765，见[工程验收](../../specs/002-reading/acceptance.md)。在线行情和新闻的更新取决于公开源，历史情绪沿用 Fupan 存档。

2026-12-13 · [001](../../specs/001-workshop/spec.md) 本机已实现，见[工程验收记录](../../specs/001-workshop/acceptance.md)。后续重点是可追溯的历史字段与更大横截面的数据质量。用户验收待确认。
