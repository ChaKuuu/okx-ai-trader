# AI Crypto Trading Bot

DeepSeek V4 驱动的加密货币自动交易机器人。AI 分析 K 线形态、技术指标、市场状态，自主决策开仓/调仓/平仓。支持 OKX 永续合约，飞书实时推送。

## 特性

- **AI 全权决策** — DeepSeek V4 每 3 分钟分析多时间框架 K 线，自主判断方向、仓位、止损止盈
- **8 项技术指标** — ADX/MACD/StochRSI/EMA/Bollinger/ATR/斐波那契/K线形态
- **盈亏比纪律** — 趋势市 ≥2:1，震荡市 ≥1.5:1，死水市不交易
- **自学习复盘** — AI 分析自身交易历史，识别亏损模式，避免重复错误
- **风控体系** — 日亏损停机、单笔止损、亏损冷静期、busy 超时自愈
- **飞书推送** — 开仓/平仓/告警实时通知
- **Docker 部署** — 一键启动，pm2 进程守护

## 快速开始

```bash
# 1. 克隆
git clone https://github.com/ChaKuuu/okx-ai-trader.git
cd okx-ai-trader

# 2. 配置
# 编辑 config.js，填入 DeepSeek API key 和飞书 App ID

# 3. Docker 启动
docker-compose up -d

# 4. 或者直接运行
npm install
npm test        # 运行 71 个测试
node ai-bot.mjs  # 启动机器人
```

## 架构

```
DeepSeek V4 (AI决策)
    ↕
ai-bot.mjs (主引擎: tick → aiDecision → execute)
    ↕
OKX API (行情+交易) | 飞书 API (通知推送)
```

## 配置项 (config.js)

| 参数 | 说明 | 默认 |
|------|------|------|
| LEVERAGE | 杠杆倍数 | 10 |
| MARGIN_PCT | 保证金比例 | 50% |
| MAX_DAILY_LOSS | 日亏损上限 | 15U |
| MAX_SINGLE_LOSS_PCT | 单笔亏损/保证金 | 10% |
| DEEPSEEK_API_KEY | AI API 密钥 | - |
| FEISHU_APP_ID | 飞书 App ID | - |

## 许可证

MIT
