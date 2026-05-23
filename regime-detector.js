// 市场环境检测器——判断当前适合趋势还是网格
import { getCandles } from "./okx-client.js"
import { calcEMA, calcATR, trendStrength } from "./indicators.js"

export const REGIME = { TREND: "trend", RANGE: "range", DEAD: "dead" }

export async function detectRegime(symbol) {
  try {
    const [m5, m15] = await Promise.all([
      getCandles(symbol, "5m", 96),
      getCandles(symbol, "15m", 64),
    ])

    // ATR/价格比
    const closes15 = m15.map(c => c.close)
    const atrArr15 = calcATR(m15, 14)
    const atr15 = atrArr15[atrArr15.length - 1]
    const price = closes15[closes15.length - 1]
    const atrPct = atr15 / price

    // 趋势强度
    const emaF = calcEMA(closes15, 5)
    const emaS = calcEMA(closes15, 13)
    const strength = trendStrength(emaF, emaS)
    const absStrength = Math.abs(strength)

    // 最近 4 小时的区间
    const recent15 = m15.slice(-16) // 4h of 15m bars
    const high15 = Math.max(...recent15.map(c => c.high))
    const low15 = Math.min(...recent15.map(c => c.low))
    const range15 = (high15 - low15) / low15

    // 判断
    if (atrPct < 0.0015) return { regime: REGIME.DEAD, atrPct, strength: absStrength, range15 }
    if (absStrength > 0.002 && range15 > 0.02) return { regime: REGIME.TREND, atrPct, strength: absStrength, range15 }
    return { regime: REGIME.RANGE, atrPct, strength: absStrength, range15 }
  } catch (e) {
    console.error(`[环境检测] ${symbol} 失败: ${e.message}`)
    return { regime: REGIME.DEAD, atrPct: 0, strength: 0, range15: 0 }
  }
}
