# 量化工坊 · Quant Workshop

**在本机读懂量化因子、检验策略、复盘 A 股市场。**

从 Alpha 101 的公式和图解入手，把交易想法写成可检验的条件，再在 K 线上逐笔核对信号、模拟成交和退出。市场复盘提供指数、涨跌停和情绪快照，方便把一笔交易放回当时的市场环境。

[快速开始](#快速开始) · [界面预览](#界面预览) · [QuantLab](#quantlab) · [使用指南](docs/guide.md)

## 界面预览

![量化工坊历史回测界面，K 线叠加移动均线，并标出观察、买入和卖出位置](docs/images/backtest.webp)

*历史回测。联动 K 线、量能和逐笔事件，点击标记查看该笔交易的时间和结果。*

| 因子图鉴 | 市场复盘 |
| --- | --- |
| ![Alpha 101 因子图鉴，按类别浏览因子卡片和示例曲线](docs/images/factor-library.webp) | ![市场复盘界面，展示涨跌停统计、指数 K 线和近期情绪变化](docs/images/market-review.webp) |
| 浏览 101 个因子的中文解释、公式与示例，查看实际检验需要哪些行情字段。 | 切换七个指数，查看涨跌停、连板梯队和已保存的盘中、收盘快照。 |

截图来自实际运行的量化工坊，图中行情、指数点位和回测结果均为合成示例。

## 可以做什么

- **把想法变成实验。** 在因子实验室从「近 5 日超跌 8%」等条件开始，调节阈值、持有期和成本。可选的 DeepSeek 助手会把自然语言想法拆成可检查的条件。
- **逐笔回看历史。** 收盘观察，下一有效交易日模拟成交，按 T+1 和费用约束检验；比较个股、大盘与研究结果，追溯每一次信号。
- **研究板块和组合。** 浏览板块热度、轮动和代表股，比较固定规则与分段前推的组合回放，保留每轮复盘与留出段表现。
- **记录市场与快讯。** 查看市场快照、指数日周月 K 线与来源可追溯的每日简报，回看有档案的历史日期。

## 快速开始

在 Windows 安装 **Python 3.12** 和 **Node.js 18 或以上版本**，然后克隆并启动。

```powershell
git clone https://github.com/player-yangzheng/quant-workshop.git
cd quant-workshop
.\启动量化工坊.bat
```

启动器会准备依赖和前端，页面运行在 [127.0.0.1:8765](http://127.0.0.1:8765/)。首次启动需要联网，之后可以离线浏览因子图鉴和已保存的行情数据。实时行情和快讯需要网络。

可以先直接打开因子图鉴。运行历史回测前，可在 QuantLab 下载一只股票的前复权日线，或通过 `QUANT_PRICES` 指向已有日线目录。DeepSeek 功能按需启用，密钥保存在本机；配置方式见[使用指南](docs/guide.md#随页问答)。

## QuantLab

**QuantLab 是量化工坊里的独立 A 股策略回测工作台。** 它用 Streamlit 提供桌面浏览器界面，用 AKShare 下载日线，也支持导入 CSV。可以直接试验均线、MACD、RSI 和布林带策略，查看权益、回撤和成交明细，并导出结果。下载的前复权日线也可作为量化工坊的历史研究样本。

需要单独使用时，运行 [QuantLab 启动器](apps/QuantLab/启动QuantLab.bat)，打开 [127.0.0.1:8502](http://127.0.0.1:8502/)。详见 [QuantLab 文档](apps/QuantLab/README.md)。

## 项目资料

- [使用指南](docs/guide.md)覆盖快讯采集、复盘快照、逐笔研究与组合回放。
- [规格与验收索引](specs/README.md)记录各功能的设计、行情口径和验证范围。
- [近期改动](docs/changelog/CURRENT.md)记录开发进展。

项目用于学习和历史研究。模拟按所用数据、交易规则和费用假设计算，应用没有实盘下单功能。

## 代码结构

| 目录 | 内容 |
| --- | --- |
| [workshop](workshop/) | Python 服务入口、API 和每日简报 |
| [workshop/market](workshop/market/) | 行情源、K 线计算、市场复盘 |
| [workshop/research](workshop/research/) | 因子公式与历史事件回测 |
| [workshop/strategy](workshop/strategy/) | 个股信号、板块轮动与组合回放 |
| [workshop/assistant](workshop/assistant/) | 随页问答与实验设计 |
| [src](src/) | React 界面与图表 |
| [apps](apps/) | 可独立启动的 QuantLab 和 Fupan3x1 |
| [tests](tests/) | 后端单元测试与前端测试 |

## 许可

量化工坊采用 [MIT License](LICENSE)。独立看板 [Fupan3x1](https://github.com/jvfox/fupan_3x1) 保留其 [MIT 许可及版权声明](apps/Fupan3x1/LICENSE)。本机行情档案、回测结果和密钥保存在 Git 忽略的路径中。
