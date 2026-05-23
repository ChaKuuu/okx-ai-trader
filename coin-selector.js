// AI 币种选择器——分析所有候选，挑出最优交易币种
import { DEEPSEEK_API_KEY, AI_MODEL, AI_TEMP } from "./config.js"
import { getCandles } from "./okx-client.js"
import { calcEMA, calcATR, trendStrength, calcRSI } from "./indicators.js"

const DS_BASE = "https://api.deepseek.com"

async function callDeepSeek(messages) {
  const res = await fetch(`${DS_BASE}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${DEEPSEEK_API_KEY}` },
    body: JSON.stringify({ model: AI_MODEL, messages, temperature: AI_TEMP, max_tokens: 200, response_format: { type: "json_object" } }),
  })
  if (!res.ok) throw new Error(`DS ${res.status}`)
  return (await res.json()).choices[0].message.content
}

function coinData(candles, symbol) {
  const closes = candles.map(c => c.close)
  const price = closes[closes.length - 1]
  const atrArr = calcATR(candles, 14)
  const atr = atrArr[atrArr.length - 1]
  const atrPct = (atr / price * 100)
  const rsiArr = calcRSI(closes, 14)
  const rsi = rsiArr[rsiArr.length - 1]
  const emaF = calcEMA(closes, 5)
  const emaS = calcEMA(closes, 13)
  const strength = trendStrength(emaF, emaS)

  // 最近 4h 区间
  const recent = candles.slice(-48)
  const high = Math.max(...recent.map(c => c.high))
  const low = Math.min(...recent.map(c => c.low))
  const range4h = ((high - low) / low * 100)

  return { symbol, coin: symbol.split("-")[0], price, atr, atrPct, rsi, trend: strength > 0.002 ? "上升" : strength < -0.002 ? "下降" : "横盘", strength, range4h }
}

const SYSTEM_PROMPT = `你是加密货币交易品种筛选AI。根据市场数据选出最适合交易的币种。

## 评分标准
- 趋势交易：趋势强度高 + ATR大 + 区间突破 → 高分
- 网格交易：ATR适中 + 价格在区间中间 + 趋势弱 → 高分

## 输出 JSON
{"best_trend": "币名", "trend_score": 0-100, "best_grid": "币名", "grid_score": 0-100, "reason": "简短"}`

export async function selectBestCoins(watchlist) {
  if (!DEEPSEEK_API_KEY) {
    // Fallback: 选 ATR 最大的做趋势，ATR 最适中的做网格
    const data = []
    for (const sym of watchlist) {
      const c = await getCandles(sym, "5m", 96)
      data.push(coinData(c, sym))
    }
    data.sort((a, b) => b.atrPct - a.atrPct)
    const gridData = data.filter(d => d.price < 1000)
    return {
      bestTrend: data[0]?.symbol || watchlist[0],
      bestGrid: gridData[Math.floor(gridData.length / 2)]?.symbol || data[0]?.symbol || watchlist[0],
      aiAvailable: false,
    }
  }

  try {
    const data = []
    for (const sym of watchlist) {
      const c = await getCandles(sym, "5m", 96)
      data.push(coinData(c, sym))
    }

    const dataText = data.map(d =>
      `${d.coin}: 价${d.price.toFixed(2)} ATR${d.atrPct.toFixed(2)}% RSI${d.rsi.toFixed(0)} 趋势${d.trend}(${d.strength.toFixed(4)}) 4h区间${d.range4h.toFixed(1)}%${d.price < 1000 ? " [可网格]" : ""}`
    ).join("\n")

    // 网格只能用单价低的币（100U 资金每档 20U，BTC/ETH 合约面值太大）
    const gridCandidates = data.filter(d => d.price < 1000)
    if (gridCandidates.length === 0) gridCandidates.push(data[0])

    const response = await callDeepSeek([
      { role: "system", content: SYSTEM_PROMPT + "\n注意：小账户(100U)排除BTC/ETH做趋势，合约太大。" },
      { role: "user", content: `## 候选币种\n${dataText}\n\n请选出最佳趋势和网格币种（趋势排除BTC/ETH）。` },
    ])

    const json = JSON.parse(response.match(/\{[\s\S]*\}/)[0])
    const bestTrend = watchlist.find(s => s.includes(json.best_trend?.toUpperCase())) || watchlist[0]
    const bestGrid = watchlist.find(s => s.includes(json.best_grid?.toUpperCase())) || watchlist[0]

    return { bestTrend, bestGrid, trendScore: json.trend_score, gridScore: json.grid_score, reason: json.reason, aiAvailable: true }
  } catch (e) {
    console.error(`[选币AI] ${e.message}`)
    return { bestTrend: watchlist[0], bestGrid: watchlist[0], aiAvailable: false }
  }
}
