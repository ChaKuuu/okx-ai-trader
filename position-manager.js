// AI 持仓管家——实时优化止损止盈，不只看反转
import { DEEPSEEK_API_KEY, AI_MODEL, AI_TEMP } from "./config.js"
import { getCandles } from "./okx-client.js"
import { calcEMA, calcRSI, calcATR, trendStrength, findLevels } from "./indicators.js"

const DS_BASE = "https://api.deepseek.com"

async function callDS(messages) {
  const res = await fetch(`${DS_BASE}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": `Bearer ${DEEPSEEK_API_KEY}` },
    body: JSON.stringify({ model: AI_MODEL, messages, temperature: AI_TEMP, max_tokens: 300, response_format: { type: "json_object" } }),
  })
  if (!res.ok) throw new Error(`DS ${res.status}`)
  return (await res.json()).choices[0].message.content
}

const SYSTEM_PROMPT = `你是一个实时持仓管理AI。你的任务不是判断趋势反转，而是优化止损止盈位置。

## 你可以做的事
1. **上移止损（保护利润）**：如果价格朝有利方向移动了一段，止损应该跟随上移。永远不要让盈利单变亏损。
2. **下调止盈（落袋为安）**：如果价格接近一个强阻力/支撑位，动量减弱，应该在阻力位前方止盈。
3. **收紧止损**：如果 ATR 缩小，止损可以更紧。
4. **放宽止损**：如果 ATR 扩大但仍顺势，可以给更多呼吸空间。

## 你不能做的事
- 逆势操作：多单不能下移止损，空单不能上移止损
- 放宽止盈：止盈只能收紧不能放宽
- 恐慌出场：正常的回调不应该触发调整

## 输出 JSON
{
  "action": "ADJUST|KEEP|CLOSE",
  "new_stop": 数字或null,
  "new_tp": 数字或null,
  "reason": "中文"
}`

function buildData(candles5m, candles15m, position) {
  const data = (candles, label) => {
    if (!candles || candles.length < 20) return `## ${label}\n数据不足`
    const closes = candles.map(c => c.close)
    const price = closes[closes.length - 1]
    const atr = calcATR(candles, 14)
    const rsi = calcRSI(closes, 14)
    const emaF = calcEMA(closes, 5)
    const emaS = calcEMA(closes, 13)
    const str = trendStrength(emaF, emaS)
    const lvls = findLevels(candles, 20)
    const last = arr => arr[arr.length - 1]
    return `## ${label}
价:${price?.toFixed(4)} EMA5:${last(emaF)?.toFixed(4)} EMA13:${last(emaS)?.toFixed(4)}
趋势:${str > 0.002 ? "升" : str < -0.002 ? "降" : "横"}(${str.toFixed(5)})
RSI:${last(rsi)?.toFixed(1)} ATR:${last(atr)?.toFixed(6)}
支撑:${lvls.support} 阻力:${lvls.resistance}`
  }

  const side = position.side === "long" ? "多" : "空"
  const pnlPct = position.side === "long"
    ? ((position.markPrice - position.entryPrice) / position.entryPrice * 100)
    : ((position.entryPrice - position.markPrice) / position.entryPrice * 100)
  const holdMin = Math.floor((Date.now() - position.timestamp) / 60000)

  return `${data(candles5m, "5mK线")}
${data(candles15m, "15mK线")}

## 持仓
${side}单 | 入场:${position.entryPrice} | 现价:${position.markPrice} | 浮盈:${pnlPct.toFixed(2)}%
已持:${holdMin}分钟
当前止损:${position.stopPrice} | 当前止盈:${position.tpPrice}

请判断是否需要调整止损/止盈，或建议平仓。`
}

function parse(text) {
  try {
    const j = JSON.parse(text.match(/\{[\s\S]*\}/)[0])
    return {
      action: ["ADJUST", "KEEP", "CLOSE"].includes(j.action?.toUpperCase()) ? j.action.toUpperCase() : "KEEP",
      newStop: typeof j.new_stop === "number" ? j.new_stop : null,
      newTp: typeof j.new_tp === "number" ? j.new_tp : null,
      reason: j.reason || "",
    }
  } catch { return { action: "KEEP", newStop: null, newTp: null, reason: "解析失败" } }
}

export async function aiManagePosition(symbol, position) {
  if (!DEEPSEEK_API_KEY) return { action: "KEEP" }

  try {
    const [m5, m15] = await Promise.all([
      getCandles(symbol, "5m", 96),
      getCandles(symbol, "15m", 64),
    ])
    const dataPrompt = buildData(m5, m15, position)
    const response = await callDS([{ role: "system", content: SYSTEM_PROMPT }, { role: "user", content: dataPrompt }])
    const result = parse(response)

    // 安全校验：止损不能放宽（只能向有利方向移动）
    if (result.newStop !== null) {
      if (position.side === "long" && result.newStop < position.stopPrice) result.newStop = null  // 多单止损不能下移
      if (position.side === "short" && result.newStop > position.stopPrice) result.newStop = null // 空单止损不能上移
    }
    // 止盈只能收紧
    if (result.newTp !== null) {
      if (position.side === "long" && result.newTp > position.tpPrice) result.newTp = null
      if (position.side === "short" && result.newTp < position.tpPrice) result.newTp = null
    }

    return result
  } catch (e) {
    console.error(`  [仓位AI] ${e.message}`)
    return { action: "KEEP" }
  }
}
