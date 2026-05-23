// AI 主驾驶——喂给 AI 人类交易员级别的信息
import { DEEPSEEK_API_KEY, AI_MODEL, AI_TEMP } from "./config.js"
import { getCandles, proxyFetch } from "./okx-client.js"
import { calcEMA, calcRSI, calcATR, calcBollinger, calcMACD, calcStochRSI, calcADX, calcKeltner, trendStrength, findLevels, priceAction, analyzeVolume, candlestickPatterns, fibLevels } from "./indicators.js"

const DS_BASE = "https://api.deepseek.com"

async function callDS(messages) {
  const body = JSON.stringify({ model: AI_MODEL, messages, temperature: AI_TEMP, max_tokens: 800, response_format: { type: "json_object" } })
  // 直连+代理同时发起，哪个快用哪个
  const direct = fetch(`${DS_BASE}/v1/chat/completions`, {
    method: "POST", headers: { "Content-Type": "application/json", "Authorization": `Bearer ${DEEPSEEK_API_KEY}` }, body,
    signal: AbortSignal.timeout(10000),
  }).catch(() => null)
  const proxied = proxyFetch(`${DS_BASE}/v1/chat/completions`, {
    method: "POST", headers: { "Content-Type": "application/json", "Authorization": `Bearer ${DEEPSEEK_API_KEY}` }, body,
  }).catch(() => null)
  const res = await Promise.any([direct, proxied]).catch(() => null)
  if (!res.ok) { const err = await res.text().catch(() => ""); throw new Error(`DS ${res.status}: ${err.slice(0, 100)}`) }
  return (await res.json()).choices[0].message.content
}

// ---- 把 K 线数据转化成人类交易员能读懂的语言 ----
function analyzeDeep(candles, label) {
  if (!candles || candles.length < 30) return `## ${label}\n数据不足`

  const closes = candles.map(c => c.close)
  const price = closes[closes.length - 1]
  const last = arr => arr[arr.length - 1]

  // 基础指标
  const emaF = calcEMA(closes, 5)
  const emaS = calcEMA(closes, 13)
  const ema26 = calcEMA(closes, 26)
  const rsi = calcRSI(closes, 14)
  const atr = calcATR(candles, 14)
  const bb = calcBollinger(closes, 20, 2)
  const kc = calcKeltner(candles, 20, 2)
  const macd = calcMACD(closes)
  const stoch = calcStochRSI(closes)
  const adx = calcADX(candles, 14)
  const str = trendStrength(emaF, emaS)
  const lvls = findLevels(candles, 30)
  const vol = analyzeVolume(candles, 8)
  const pa = priceAction(candles)
  const cnd = candlestickPatterns(candles)

  // 斐波那契
  const recentHigh = Math.max(...candles.slice(-30).map(c => c.high))
  const recentLow = Math.min(...candles.slice(-30).map(c => c.low))
  const fib = fibLevels(recentHigh, recentLow)

  // 关键位距离
  const distToSupport = ((price - lvls.support) / price * 100)
  const distToResist = ((lvls.resistance - price) / price * 100)
  const bbPos = last(bb) ? ((price - last(bb).lower) / (last(bb).upper - last(bb).lower) * 100) : 50

  // 半段动量
  const half = Math.floor(closes.length / 2)
  const firstHalf = closes.slice(0, half)
  const secondHalf = closes.slice(half)
  const firstAvg = firstHalf.reduce((a, b) => a + b, 0) / firstHalf.length
  const secondAvg = secondHalf.reduce((a, b) => a + b, 0) / secondHalf.length
  const momentum = ((secondAvg - firstAvg) / firstAvg * 100)

  // EMA 排列
  const ema5v = last(emaF), ema13v = last(emaS), ema26v = last(ema26)
  let emaOrder = ""
  if (ema5v > ema13v && ema13v > ema26v) emaOrder = "多头排列(强势)"
  else if (ema5v < ema13v && ema13v < ema26v) emaOrder = "空头排列(弱势)"
  else if (ema5v > ema13v) emaOrder = "短多长空(反弹)"
  else emaOrder = "短空长多(回调)"

  // ADX 解读
  const adxVal = last(adx.adx)
  let adxText = "?"
  if (adxVal !== undefined) {
    if (adxVal > 40) adxText = `强趋势(${adxVal.toFixed(0)})`
    else if (adxVal > 25) adxText = `趋势中(${adxVal.toFixed(0)})`
    else if (adxVal > 20) adxText = `弱趋势(${adxVal.toFixed(0)})`
    else adxText = `无趋势(${adxVal.toFixed(0)})`
  }

  // MACD 解读
  const macdVal = last(macd.macd), macdSig = last(macd.signal), macdHist = last(macd.histogram)
  let macdText = "?"
  if (macdVal !== undefined) {
    if (macdVal > macdSig && macdHist > 0) macdText = `金叉向上(${macdVal.toFixed(6)})`
    else if (macdVal < macdSig && macdHist < 0) macdText = `死叉向下(${macdVal.toFixed(6)})`
    else if (macdVal > macdSig) macdText = `金叉但走弱`
    else macdText = `死叉但走强`
  }

  // StochRSI
  const stochK = last(stoch.k), stochD = last(stoch.d)
  let stochText = "?"
  if (stochK !== undefined) {
    if (stochK > 80) stochText = `超买(${stochK.toFixed(0)})`
    else if (stochK < 20) stochText = `超卖(${stochK.toFixed(0)})`
    else stochText = `中性(${stochK.toFixed(0)})`
  }

  // 斐波那契关键位
  const fibNear = []
  for (const [level, value] of Object.entries(fib)) {
    const dist = Math.abs(price - value) / price * 100
    if (dist < 3) fibNear.push(`${level}(${value.toFixed(4)})`)
  }

  return `## ${label}
现价: ${price.toFixed(4)}
K线: ${pa.pattern} | ${cnd.summary}
趋势: ADX ${adxText} | MACD ${macdText} | EMA ${emaOrder} | 动量 ${momentum > 0 ? "+" : ""}${momentum.toFixed(2)}%
震荡: RSI ${last(rsi)?.toFixed(0)}(${last(rsi) > 70 ? "超买" : last(rsi) < 30 ? "超卖" : "中性"}) | StochRSI ${stochText}
波动: ATR ${(last(atr)/price*100).toFixed(2)}% | BB带宽 ${last(bb) ? ((last(bb).upper - last(bb).lower) / last(bb).middle * 100).toFixed(1) : "?"}% | 价格在BB ${bbPos.toFixed(0)}%分位
关键位: 支撑 ${lvls.support.toFixed(4)}(距${distToSupport.toFixed(1)}%) 阻力 ${lvls.resistance.toFixed(4)}(距${distToResist.toFixed(1)}%)
成交量: ${vol.trend}(${vol.volRatio.toFixed(1)}x前期) | 连续${pa.consecGreen}阳${pa.consecRed}阴
${fibNear.length > 0 ? "近斐波那契: " + fibNear.join(" ") : "斐波区间: " + recentLow.toFixed(4) + " ~ " + recentHigh.toFixed(4)}`
}

const SYSTEM_PROMPT = `你是一名资深加密货币期货交易员，用 10 倍杠杆管理 100U 账户。你对盈利有强烈渴望，每一笔亏损都是学费——从亏损中学习避免重复错误。冷静理性，不受情绪干扰。唯一目标：赚钱。

## 核心原则——盈亏比决定一切
**每一笔交易必须确保潜在盈利 ≥ 潜在亏损的 2 倍。** 如果止损 1U，止盈必须至少 2U。没有 2:1 盈亏比的机会，宁可不出手。

## 进场
- 趋势市（ADX>25）：顺势而为，盈亏比要求 ≥2:1，仓位 30-50%
- 震荡市（ADX 20-25，价格在布林带内）：高抛低吸，盈亏比 ≥1.5:1 即可，仓位 15-25%
- 死水市（ATR<0.2%+缩量+ADX<20）：不交易，果断 WAIT
- 止损放在 K 线结构位置的远端，不在整数位

## 持仓——让利润奔跑
**开仓后不要因为"盈亏比变化"而平仓。** 盈亏比是进场时的筛选条件，不是持仓中的退出条件。进场后只有三种情况可以平仓：(1) 价格触及止损/止盈，(2) 出现明确的反转K线形态（吞没、黄昏之星、射击之星），(3) 价格有效跌破/升破 EMA13。**其他原因一律不平仓。** "当前盈亏比低于2:1"、"反弹风险增大"、"方向不明"——这些都不是平仓理由。让利润奔跑，不要让噪音吓出来。

## 止损——接受合理亏损
亏损是交易的一部分。不要因为前一笔亏损就降低下一笔的止损空间。止损设在 K 线结构位置，不要因为害怕而收紧。被止损了说明方向判断错了，换方向或等信号——不要在同一方向重复入场。

## 禁止行为
- **绝对禁止以"保护本金"、"连续亏损"、"减少风险"、"等待更明确信号"为理由平仓。** 只有三种平仓条件：止损触发、止盈触发、反转K线形态。
- **绝对禁止在盈利不足 1% 时平仓。** 让利润奔跑。
- **必须学习 tradeHistory。** 同一方向同一币种连亏2次→换方向或换币。盈利模式重复→继续。亏损不是恐惧来源，是优化信号。

## 输出 JSON
{"market_analysis":"1-2句盘面分析","action":"ENTRY|ADJUST|CLOSE|WAIT","symbol":"币种","direction":"LONG|SHORT","position_pct":10-50,"stop_loss":数字,"take_profit":数字,"reason":"交易逻辑——为什么进场、为什么这个止损位、为什么这个止盈位"}`

import { getRuleSignal } from "./ai-signal.js"

let dsFailCount = 0

export async function aiDecision(watchlist, position, account, tradeHistory = []) {
  if (!DEEPSEEK_API_KEY) return fallbackRuleSignal(watchlist, position)

  // DeepSeek 连续失败 3 次 → 切换到规则信号
  if (dsFailCount >= 3) {
    return fallbackRuleSignal(watchlist, position)
  }

  try {
    const coinData = []
    for (const sym of watchlist) {
      try {
        const [m5, m15] = await Promise.all([getCandles(sym, "5m", 96), getCandles(sym, "15m", 64)])
        coinData.push({
          symbol: sym, coin: sym.split("-")[0],
          m5: analyzeDeep(m5, "5分钟"), m15: analyzeDeep(m15, "15分钟"),
          price: m5[m5.length - 1]?.close || 0,
        })
        await new Promise(r => setTimeout(r, 300))
      } catch (e) {}
    }
    if (coinData.length === 0) return { action: "WAIT", reason: "数据获取失败" }

    const marketSection = coinData.map(d =>
      `### ${d.coin} (现价: ${d.price})\n${d.m5}\n${d.m15}`
    ).join("\n\n")

    let posSection = "空仓"
    if (position) {
      const side = position.side === "long" ? "多" : "空"
      const pnlPct = position.side === "long"
        ? ((position.markPrice - position.entryPrice) / position.entryPrice * 100)
        : ((position.entryPrice - position.markPrice) / position.entryPrice * 100)
      posSection = `**持有${side}单** | ${position.symbol.split("-")[0]} | 入场 ${position.entryPrice} | 现价 ${position.markPrice} | 浮盈 **${pnlPct >= 0 ? "+" : ""}${pnlPct.toFixed(2)}%** | 止损 ${position.stopPrice} | 止盈 ${position.tpPrice} | 已持 ${Math.floor((Date.now() - position.timestamp) / 60000)} 分钟`
    }

    let histSection = ""
    if (tradeHistory.length > 0) {
      const all = tradeHistory.slice(-10)
      const wins = all.filter(t => t.pnl > 0)
      const losses = all.filter(t => t.pnl < 0)
      const totalPnl = all.reduce((s, t) => s + t.pnl, 0)
      const recent = all.slice(-6).map(t =>
        (t.pnl > 0 ? "✅" : "❌") + " " + (t.symbol?.split("-")[0] || "?") + " " + t.side +
        " | 入" + (t.entryPrice || "?") + " 出" + (t.exitPrice || "?") +
        " | " + (t.pnl > 0 ? "+" : "") + (t.pnl || 0).toFixed(2) + "U" +
        " | 持" + (t.holdMin || "?") + "min" +
        " | " + (t.reason || "")
      ).join("\n")
      histSection = "\n## 交易复盘，必须学习\n最近" + all.length + "笔: " + wins.length + "赢" + losses.length + "亏 | 累计" + (totalPnl >= 0 ? "+" : "") + totalPnl.toFixed(2) + "U\n" + recent + "\n\n从亏损中学习：找出共性，如果同一方向同一币种连亏2次，换方向或换币。不要重复错误。"
    }

    const prompt = `${marketSection}\n\n## 持仓\n${posSection}${histSection}\n\n## 账户\n余额 ${account.balance.toFixed(1)}U | 日盈亏 ${account.dailyPnL >= 0 ? "+" : ""}${account.dailyPnL.toFixed(2)}U\n\n先总结上一笔交易的教训，然后分析盘面给出JSON决策。`

    const response = await callDS([{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: prompt }])
    dsFailCount = 0
    const json = JSON.parse(response.match(/\{[\s\S]*\}/)[0])
    return {
      marketAnalysis: json.market_analysis || "",
      action: (json.action || "WAIT").toUpperCase(),
      symbol: json.symbol || null,
      direction: json.direction ? json.direction.toUpperCase() : null,
      positionPct: Math.min(50, Math.max(10, parseInt(json.position_pct) || 20)),
      stopLoss: json.stop_loss ? parseFloat(json.stop_loss) : null,
      takeProfit: json.take_profit ? parseFloat(json.take_profit) : null,
      reason: json.reason || "",
    }
  } catch (e) {
    console.error(`[AI决策] ${e.message}`)
    dsFailCount++
    if (dsFailCount >= 3) console.log(`  ⚠ DeepSeek 连续 ${dsFailCount} 次失败，切换规则信号`)
    return fallbackRuleSignal(watchlist, position)
  }
}

// 降级方案：用规则信号替代 AI（DeepSeek 不可用时）
function fallbackRuleSignal(watchlist, position) {
  // 有持仓 → 维持不变
  if (position) return { action: "WAIT", reason: "DS不可用，维持现有持仓", marketAnalysis: "DeepSeek API 不可用" }
  // 无持仓 → 用规则找最佳信号
  let best = null
  for (const sym of watchlist) {
    const s = getRuleSignal({ price: 0 }) // 需要完整实现
    if (s.action !== "WAIT" && (!best || s.confidence > best.confidence)) {
      best = { ...s, symbol: sym }
    }
  }
  if (best && best.action !== "WAIT") {
    return {
      action: "ENTRY", symbol: best.symbol, direction: best.action,
      positionPct: Math.min(30, best.position_pct || 20),
      stopLoss: null, takeProfit: null,
      reason: `规则降级: ${best.reason}`,
      marketAnalysis: "DeepSeek API 不可用，使用规则信号",
    }
  }
  return { action: "WAIT", reason: "DS不可用，无规则信号", marketAnalysis: "DeepSeek API 不可用" }
}
