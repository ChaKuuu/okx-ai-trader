import { DEEPSEEK_API_KEY, AI_MODEL, AI_TEMP } from "./config.js"
import { getCandles } from "./okx-client.js"
import { calcEMA, calcRSI, calcATR, trendStrength } from "./indicators.js"

const DS_BASE = "https://api.deepseek.com"

async function callDeepSeek(messages) {
  const res = await fetch(`${DS_BASE}/v1/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${DEEPSEEK_API_KEY}`,
    },
    body: JSON.stringify({
      model: AI_MODEL,
      messages,
      temperature: AI_TEMP,
      max_tokens: 300,
      response_format: { type: "json_object" },
    }),
  })
  if (!res.ok) throw new Error(`DeepSeek ${res.status}`)
  const data = await res.json()
  return data.choices[0].message.content
}

const SYSTEM_PROMPT = `你是一个网格交易风控AI。你的唯一职责：判断当前市场对网格交易是否安全。

## 网格交易原理
在区间内挂限价单低买高卖。危险情况：
1. 价格突破网格下限并继续下跌 → 越跌越买，亏损扩大
2. 价格突破网格上限并继续上涨 → 卖飞了
3. 波动率突然放大 → 价格可能穿透网格

## 判断标准
- 15m EMA趋势明确 + 价格接近网格边缘 → 危险
- 15m 横盘 + 价格在网格中间 → 安全
- 波动率(ATR)扩大 → 建议加宽网格
- 波动率(ATR)收缩 → 可以缩窄网格

## 输出 JSON
{"safe": true/false, "risk": "low|medium|high", "action": "keep|pause|widen|narrow", "new_range_pct": 数字或null, "reason": "简短分析"}`

function buildData(m1, m5, m15, gridLow, gridHigh, currentPrice) {
  const tfInfo = (data, label) => {
    if (!data || data.length < 14) return `## ${label}\n数据不足`
    const closes = data.map(c => c.close)
    const emaF = calcEMA(closes, 5)
    const emaS = calcEMA(closes, 13)
    const rsiArr = calcRSI(closes, 14)
    const atrArr = calcATR(data, 10)
    const last = arr => arr[arr.length - 1]
    const s = trendStrength(emaF, emaS)
    return `## ${label}
价格: ${closes[closes.length-1]?.toFixed(4)} | EMA5: ${last(emaF)?.toFixed(4)} EMA13: ${last(emaS)?.toFixed(4)}
趋势: ${s > 0.003 ? "强上升" : s > 0.001 ? "弱上升" : s < -0.003 ? "强下降" : s < -0.001 ? "弱下降" : "横盘"}
RSI: ${last(rsiArr)?.toFixed(1)} | ATR: ${last(atrArr)?.toFixed(6)}`
  }

  const posInGrid = ((currentPrice - gridLow) / (gridHigh - gridLow) * 100).toFixed(0)

  return `${tfInfo(m1, "1mK线")}
${tfInfo(m5, "5mK线")}
${tfInfo(m15, "15mK线")}

## 网格状态
网格区间: ${gridLow.toFixed(4)} ~ ${gridHigh.toFixed(4)}
当前价格: ${currentPrice.toFixed(4)} (区间${posInGrid}%位置)
区间宽度: ${((gridHigh/gridLow - 1)*100).toFixed(1)}%

请给出风控判断(JSON)。`
}

export async function aiGuardCheck(symbol, gridLow, gridHigh) {
  if (!DEEPSEEK_API_KEY) return { safe: true, risk: "low", action: "keep", reason: "AI未配置" }

  try {
    const [m1, m5, m15] = await Promise.all([
      getCandles(symbol, "1m", 30),
      getCandles(symbol, "5m", 48),
      getCandles(symbol, "15m", 64),
    ])
    const currentPrice = m1[m1.length - 1]?.close || gridHigh

    const dataPrompt = buildData(m1, m5, m15, gridLow, gridHigh, currentPrice)
    const messages = [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: dataPrompt },
    ]
    const responseText = await callDeepSeek(messages)

    const jsonMatch = responseText.match(/\{[\s\S]*\}/)
    if (!jsonMatch) throw new Error("无JSON")
    const result = JSON.parse(jsonMatch[0])

    return {
      safe: result.safe !== false,
      risk: result.risk || "medium",
      action: result.action || "keep",
      newRangePct: typeof result.new_range_pct === "number" ? result.new_range_pct : null,
      reason: result.reason || "无分析",
    }
  } catch (e) {
    console.error(`  [AI守门] 错误: ${e.message}`)
    return { safe: true, risk: "low", action: "keep", reason: `AI异常，默认放行: ${e.message}` }
  }
}
