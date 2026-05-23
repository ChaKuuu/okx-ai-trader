import { DEEPSEEK_API_KEY, AI_MODEL, AI_TEMP, AI_MAX_TOKENS, AI_MIN_CONFIDENCE } from "./config.js"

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
      max_tokens: AI_MAX_TOKENS,
      response_format: { type: "json_object" },
    }),
  })
  if (!res.ok) {
    const err = await res.text()
    throw new Error(`DeepSeek HTTP ${res.status}: ${err.slice(0, 200)}`)
  }
  const data = await res.json()
  return data.choices[0].message.content
}

const SYSTEM_PROMPT = `你是一个趋势反转检测AI。你的唯一职责：判断当前是否发生了真正的趋势反转。

## 重要约束
- 你不是交易员——开仓由规则信号负责，止损止盈由代码负责
- 你只在看到明确的趋势反转信号时才说 CLOSE
- 如果没有反转证据 → KEEP
- 持仓时间短(<30分钟)的浮亏，只要趋势没反转 → KEEP
- 不要说"锁利"、"浮盈不足"、"持仓太久"——这些不是你的职责

## 趋势反转判断（15m K线为主）—— 必须考虑持仓方向！
- 持多单 + 15m EMA5下穿EMA13 → 空头反转 → CLOSE
- 持空单 + 15m EMA5上穿EMA13 → 多头反转 → CLOSE
- 持多单 + EMA5仍在上方 → KEEP（即使价格跌了）
- 持空单 + EMA5仍在下方 → KEEP（即使价格涨了）
- 持仓方向与EMA交叉方向一致 → 不是反转，KEEP！

## 输出 JSON
{"action": "CLOSE|KEEP", "confidence": 0-100, "reason": "简短判断依据"}`

function buildData(m5, m15, m1h, position) {
  const tfInfo = (data, label) => {
    if (!data || data.length < 14) return `## ${label}\n数据不足`
    const closes = data.map(c => c.close)
    const n = closes.length - 1
    // 简单趋势判断
    const ema5Arr = [], ema13Arr = []
    const k5 = 2 / (5 + 1), k13 = 2 / (13 + 1)
    let e5 = closes.slice(0, 5).reduce((a, b) => a + b) / 5
    let e13 = closes.slice(0, 13).reduce((a, b) => a + b) / 13
    for (let i = 5; i < closes.length; i++) {
      e5 = closes[i] * k5 + e5 * (1 - k5)
      ema5Arr.push(e5)
    }
    for (let i = 13; i < closes.length; i++) {
      e13 = closes[i] * k13 + e13 * (1 - k13)
      ema13Arr.push(e13)
    }
    const ema5Now = ema5Arr[ema5Arr.length - 1]
    const ema13Now = ema13Arr[ema13Arr.length - 1]
    const ema5Prev = ema5Arr[ema5Arr.length - 4] || ema5Now
    const ema13Prev = ema13Arr[ema13Arr.length - 4] || ema13Now
    const wasAbove = ema5Prev > ema13Prev
    const isAbove = ema5Now > ema13Now
    const crossed = wasAbove !== isAbove
    const trend = isAbove ? "多头(EMA5>EMA13)" : "空头(EMA5<EMA13)"
    return `## ${label}
价格: ${closes[n]?.toFixed(4)}
EMA5: ${ema5Now?.toFixed(4)}  EMA13: ${ema13Now?.toFixed(4)}  趋势: ${trend}
${crossed ? "⚠️ EMA交叉!" : "EMA未交叉"}`
  }

  let posText = "无持仓"
  if (position) {
    const side = position.side === "long" ? "多" : "空"
    const pnlPct = position.side === "long"
      ? ((position.markPrice - position.entryPrice) / position.entryPrice * 100).toFixed(2)
      : ((position.entryPrice - position.markPrice) / position.entryPrice * 100).toFixed(2)
    const holdMin = Math.floor((Date.now() - position.timestamp) / 60000)
    posText = `持有${side}单 | 入场 ${position.entryPrice} | 当前 ${position.markPrice} | 浮盈 ${pnlPct}% | 已持${holdMin}分钟`
  }

  return `${tfInfo(m5, "5mK线")}
${tfInfo(m15, "15mK线")}
${tfInfo(m1h, "1hK线")}

## 持仓
${posText}

${position ? `
⚠️ 你是${position.side === "long" ? "多" : "空"}单持有者。
需要关闭的信号：
- 如果是多头：15m EMA5下穿EMA13 → CLOSE
- 如果是空头：15m EMA5上穿EMA13 → CLOSE
- 其他情况 → KEEP
` : ""}
15m/1h 是否有与你持仓方向相反的 EMA 交叉？`
}

function parseResponse(text) {
  try {
    const jsonMatch = text.match(/\{[\s\S]*\}/)
    if (!jsonMatch) return { action: "KEEP", confidence: 0, reason: "AI响应异常" }
    const d = JSON.parse(jsonMatch[0])
    const action = (d.action || "").toUpperCase()
    return {
      action: action === "CLOSE" ? "CLOSE" : "KEEP",
      confidence: Math.min(100, Math.max(0, parseInt(d.confidence) || 0)),
      reason: d.reason || "",
    }
  } catch {
    return { action: "KEEP", confidence: 0, reason: "解析失败" }
  }
}

// ---- 趋势反转检测 ----
export async function checkTrendReversal(m5Candles, m15Candles, m1hCandles, position) {
  if (!DEEPSEEK_API_KEY || !position) return { action: "KEEP", aiAvailable: false }

  try {
    const dataPrompt = buildData(m5Candles, m15Candles, m1hCandles, position)
    const messages = [
      { role: "system", content: SYSTEM_PROMPT },
      { role: "user", content: dataPrompt },
    ]
    const responseText = await callDeepSeek(messages)
    const result = parseResponse(responseText)
    return { ...result, aiAvailable: true }
  } catch (e) {
    console.error(`  [AI趋势] 错误: ${e.message}`)
    return { action: "KEEP", aiAvailable: false, reason: e.message }
  }
}

// ---- 规则信号（入场用）----
export function getRuleSignal(marketData) {
  const m = marketData
  let score = 0
  let reasons = []

  if (m.trend === "上升") { score += 25; reasons.push("EMA偏多") }
  else if (m.trend === "下降") { score -= 25; reasons.push("EMA偏空") }

  if (m.rsi < 30) { score += 25; reasons.push("RSI超卖") }
  else if (m.rsi < 40) { score += 12; reasons.push("RSI偏低") }
  else if (m.rsi > 70) { score -= 25; reasons.push("RSI超买") }
  else if (m.rsi > 60) { score -= 12; reasons.push("RSI偏高") }

  if (m.bbPosition === "突破上轨") { score += 20; reasons.push("突破上轨") }
  else if (m.bbPosition === "中轨上方") { score += 6; reasons.push("偏强") }
  else if (m.bbPosition === "跌破下轨") { score -= 20; reasons.push("跌破下轨") }
  else if (m.bbPosition === "中轨下方") { score -= 6; reasons.push("偏弱") }

  if (m.priceAction?.pattern === "突破阳线") { score += 15; reasons.push("突破阳线") }
  else if (m.priceAction?.pattern === "跌破阴线") { score -= 15; reasons.push("跌破阴线") }

  if (m.priceAction?.consecGreen >= 3) { score += 12; reasons.push(`${m.priceAction.consecGreen}连阳`) }
  if (m.priceAction?.consecRed >= 3) { score -= 12; reasons.push(`${m.priceAction.consecRed}连阴`) }

  if (m.volume?.trend === "放量" || m.volume?.trend === "巨量") {
    score += Math.sign(score || 1) * 8
    reasons.push("放量")
  }

  let action = "WAIT"
  let confidence = 0
  if (score >= 25) { action = "LONG"; confidence = Math.min(75, score) }
  else if (score <= -25) { action = "SHORT"; confidence = Math.min(75, -score) }

  // 仓位按置信度滑动：35→25%, 50→40%, 65+→50%
  const posPct = confidence >= 65 ? 50 : confidence >= 50 ? 40 : confidence >= 40 ? 35 : 25
  return {
    action,
    confidence,
    position_pct: posPct,
    reason: reasons.join("+") || "无明确信号",
    aiAvailable: false,
  }
}

// 兼容旧接口
export async function getAISignal() {
  return { action: "WAIT", confidence: 0, position_pct: 0, reason: "", aiAvailable: false }
}
