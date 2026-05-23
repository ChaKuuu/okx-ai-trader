// 计算全部技术指标，返回结构化数据供 AI 分析
import { EMA_FAST, EMA_SLOW, ATR_PERIOD } from "./config.js"

// ---- EMA ----
export function calcEMA(prices, period) {
  const k = 2 / (period + 1)
  const result = []
  let sum = 0
  for (let i = 0; i < period; i++) sum += prices[i]
  result.push(sum / period)
  for (let i = period; i < prices.length; i++) {
    result.push(prices[i] * k + result[result.length - 1] * (1 - k))
  }
  return result
}

// ---- RSI ----
export function calcRSI(prices, period = 14) {
  if (prices.length < period + 1) return []
  const gains = [], losses = []
  for (let i = 1; i < prices.length; i++) {
    const diff = prices[i] - prices[i - 1]
    gains.push(diff > 0 ? diff : 0)
    losses.push(diff < 0 ? -diff : 0)
  }
  const result = []
  let avgGain = gains.slice(0, period).reduce((a, b) => a + b) / period
  let avgLoss = losses.slice(0, period).reduce((a, b) => a + b) / period
  result.push(avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss))
  for (let i = period; i < gains.length; i++) {
    avgGain = (avgGain * (period - 1) + gains[i]) / period
    avgLoss = (avgLoss * (period - 1) + losses[i]) / period
    result.push(avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss))
  }
  return result
}

// ---- 布林带 ----
export function calcBollinger(prices, period = 20, stdMult = 2) {
  if (prices.length < period) return []
  const result = []
  for (let i = period - 1; i < prices.length; i++) {
    const slice = prices.slice(i - period + 1, i + 1)
    const mean = slice.reduce((a, b) => a + b) / period
    const variance = slice.reduce((sum, v) => sum + (v - mean) ** 2, 0) / period
    const std = Math.sqrt(variance)
    result.push({ upper: mean + stdMult * std, middle: mean, lower: mean - stdMult * std })
  }
  return result
}

// ---- ATR ----
export function calcATR(candles, period) {
  const trValues = []
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].high, l = candles[i].low, pc = candles[i - 1].close
    trValues.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)))
  }
  let sum = 0
  for (let i = 0; i < period; i++) sum += trValues[i]
  const result = [sum / period]
  for (let i = period; i < trValues.length; i++) {
    result.push((result[result.length - 1] * (period - 1) + trValues[i]) / period)
  }
  return result
}

// ---- 成交量分析 ----
export function analyzeVolume(candles, lookback = 5) {
  if (candles.length < lookback + 1) return { volRatio: 1, trend: "normal" }
  // OKX K 线格式无成交量字段？检查数据...
  // 如果有 vol 字段则用，否则跳过
  const hasVol = candles[0].vol !== undefined
  if (!hasVol) return { volRatio: 1, trend: "无成交量数据" }

  const recent = candles.slice(-lookback)
  const prev = candles.slice(-lookback * 2, -lookback)
  const recentAvg = recent.reduce((s, c) => s + (c.vol || 0), 0) / lookback
  const prevAvg = prev.reduce((s, c) => s + (c.vol || 0), 0) / lookback
  const ratio = prevAvg > 0 ? recentAvg / prevAvg : 1
  let trend = "normal"
  if (ratio > 1.5) trend = "放量"
  else if (ratio > 2.0) trend = "巨量"
  else if (ratio < 0.5) trend = "缩量"
  return { volRatio: parseFloat(ratio.toFixed(2)), trend }
}

// ---- 支撑阻力 ----
export function findLevels(candles, lookback = 20) {
  const recent = candles.slice(-lookback)
  const highs = recent.map(c => c.high)
  const lows = recent.map(c => c.low)
  // 简化：取最近 N 根的高低点
  const resistance = parseFloat(Math.max(...highs).toFixed(4))
  const support = parseFloat(Math.min(...lows).toFixed(4))
  const pivot = parseFloat(((resistance + support) / 2).toFixed(4))
  return { resistance, support, pivot }
}

// ---- 趋势强度 ----
export function trendStrength(emaFast, emaSlow) {
  const lastF = emaFast[emaFast.length - 1]
  const lastS = emaSlow[emaSlow.length - 1]
  return parseFloat(((lastF - lastS) / lastS).toFixed(6))
}

// ---- 价格行为分析 ----
export function priceAction(candles) {
  const len = candles.length
  const recent = candles.slice(-5)
  const body = recent.map(c => c.close - c.open)

  // 连续阳线/阴线
  let consecGreen = 0, consecRed = 0
  for (let i = body.length - 1; i >= 0; i--) {
    if (body[i] > 0) { consecGreen++; consecRed = 0 }
    else if (body[i] < 0) { consecRed++; consecGreen = 0 }
    else break
  }

  // 最近一根 K 线形态
  const last = candles[len - 1]
  const range = last.high - last.low
  const bodyPct = range > 0 ? Math.abs(last.close - last.open) / range : 0

  let pattern = "normal"
  if (bodyPct > 0.7) pattern = "强趋势K线"
  else if (bodyPct < 0.2) pattern = "十字星/犹豫"
  if (last.close > last.open && last.close > candles[len - 2]?.high) pattern = "突破阳线"
  if (last.close < last.open && last.close < candles[len - 2]?.low) pattern = "跌破阴线"

  return { consecGreen, consecRed, bodyRatio: parseFloat(bodyPct.toFixed(2)), pattern }
}

// ---- 多时间框架趋势 ----
export function multiTFSummary(m1, m5, m15) {
  const tf = (candles, label) => {
    if (!candles || candles.length < 14) return null
    const closes = candles.map(c => c.close)
    const emaFast = calcEMA(closes, EMA_FAST)
    const emaSlow = calcEMA(closes, EMA_SLOW)
    const rsiArr = calcRSI(closes, 14)
    const atrArr = calcATR(candles, ATR_PERIOD)
    const last = (a) => a[a.length - 1]
    const strengthVal = trendStrength(emaFast, emaSlow)
    return {
      label,
      price: closes[closes.length - 1],
      emaFast: last(emaFast), emaSlow: last(emaSlow),
      trend: strengthVal > 0.003 ? "强上升" : strengthVal > 0.001 ? "弱上升"
        : strengthVal < -0.003 ? "强下降" : strengthVal < -0.001 ? "弱下降" : "横盘",
      strength: strengthVal,
      rsi: last(rsiArr),
      atr: last(atrArr),
    }
  }

  const t1 = tf(m1, "1m")
  const t5 = tf(m5, "5m")
  const t15 = tf(m15, "15m")

  // 趋势共振判断
  let alignment = "混乱"
  if (t1 && t5 && t15) {
    const trends = [t1.trend, t5.trend, t15.trend]
    const bullish = trends.filter(t => t.includes("上升")).length
    const bearish = trends.filter(t => t.includes("下降")).length
    if (bullish >= 2 && bearish === 0) alignment = "多头共振"
    else if (bearish >= 2 && bullish === 0) alignment = "空头共振"
    else if (bullish >= 2) alignment = "偏多"
    else if (bearish >= 2) alignment = "偏空"
    else alignment = "震荡/矛盾"
  }

  return { tf1m: t1, tf5m: t5, tf15m: t15, alignment }
}

// ---- MACD ----
export function calcMACD(prices, fast = 12, slow = 26, signal = 9) {
  if (prices.length < slow + signal) return []
  const emaFast = calcEMA(prices, fast)
  const emaSlow = calcEMA(prices, slow)
  const result = []
  const offset = slow - fast
  for (let i = 0; i < emaSlow.length; i++) {
    const macd = emaFast[i + offset] - emaSlow[i]
    result.push(macd)
  }
  // Signal line
  const signalLine = calcEMA(result, signal)
  const histogram = []
  for (let i = 0; i < signalLine.length; i++) {
    histogram.push(result[i + signal - 1] - signalLine[i])
  }
  return { macd: result, signal: signalLine, histogram }
}

// ---- Stochastic RSI ----
export function calcStochRSI(prices, period = 14, smoothK = 3, smoothD = 3) {
  const rsi = calcRSI(prices, period)
  if (rsi.length < period) return { k: [], d: [] }
  const stoch = []
  for (let i = period - 1; i < rsi.length; i++) {
    const slice = rsi.slice(i - period + 1, i + 1)
    const high = Math.max(...slice)
    const low = Math.min(...slice)
    stoch.push(high === low ? 50 : ((rsi[i] - low) / (high - low)) * 100)
  }
  // Smooth with SMA
  const k = []
  for (let i = smoothK - 1; i < stoch.length; i++) {
    k.push(stoch.slice(i - smoothK + 1, i + 1).reduce((a, b) => a + b) / smoothK)
  }
  const d = []
  for (let i = smoothD - 1; i < k.length; i++) {
    d.push(k.slice(i - smoothD + 1, i + 1).reduce((a, b) => a + b) / smoothD)
  }
  return { k, d }
}

// ---- ADX (趋势强度，不含方向) ----
export function calcADX(candles, period = 14) {
  if (candles.length < period * 2) return { adx: [], plusDI: [], minusDI: [] }
  const tr = [], plusDM = [], minusDM = []
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].high, l = candles[i].low
    const ph = candles[i - 1].high, pl = candles[i - 1].low, pc = candles[i - 1].close
    tr.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)))
    const upMove = h - ph, downMove = pl - l
    plusDM.push(upMove > downMove && upMove > 0 ? upMove : 0)
    minusDM.push(downMove > upMove && downMove > 0 ? downMove : 0)
  }
  // Wilder smoothing
  function wilder(arr) {
    const result = [arr.slice(0, period).reduce((a, b) => a + b) / period]
    for (let i = period; i < arr.length; i++) {
      result.push((result[result.length - 1] * (period - 1) + arr[i]) / period)
    }
    return result
  }
  const atrSmooth = wilder(tr), plusDI = wilder(plusDM), minusDI = wilder(minusDM)
  const adx = [], diLen = Math.min(atrSmooth.length, plusDI.length, minusDI.length)
  for (let i = 0; i < diLen; i++) {
    const sum = plusDI[i] + minusDI[i]
    const dx = sum === 0 ? 0 : Math.abs(plusDI[i] - minusDI[i]) / sum * 100
    adx.push(dx)
  }
  const adxSmooth = wilder(adx)
  return {
    adx: adxSmooth,
    plusDI: plusDI.slice(-adxSmooth.length),
    minusDI: minusDI.slice(-adxSmooth.length),
  }
}

// ---- Keltner Channel ----
export function calcKeltner(candles, period = 20, atrMult = 2) {
  const closes = candles.map(c => c.close)
  const atr = calcATR(candles, period)
  if (atr.length < 1) return []
  const result = []
  for (let i = 0; i < atr.length; i++) {
    const slice = closes.slice(i, i + period)
    const mid = slice.reduce((a, b) => a + b) / slice.length
    const kcATR = atr[i]
    result.push({ upper: mid + kcATR * atrMult, middle: mid, lower: mid - kcATR * atrMult })
  }
  return result
}

// ---- 更丰富的 K 线形态识别 ----
export function candlestickPatterns(candles) {
  if (candles.length < 3) return { patterns: [], summary: "数据不足" }
  const last = candles[candles.length - 1]
  const prev = candles[candles.length - 2]
  const prev2 = candles[candles.length - 3]

  const body = (c) => Math.abs(c.close - c.open)
  const range = (c) => c.high - c.low
  const upperWick = (c) => c.high - Math.max(c.open, c.close)
  const lowerWick = (c) => Math.min(c.open, c.close) - c.low
  const isGreen = (c) => c.close > c.open
  const isRed = (c) => c.close < c.open

  const patterns = []
  const bodyRatio = range(last) > 0 ? body(last) / range(last) : 0
  const upperRatio = range(last) > 0 ? upperWick(last) / range(last) : 0
  const lowerRatio = range(last) > 0 ? lowerWick(last) / range(last) : 0

  // Doji
  if (bodyRatio < 0.1) patterns.push("十字星(方向不明)")
  // Hammer
  if (lowerRatio > 0.6 && bodyRatio < 0.3) patterns.push(isGreen(last) ? "锤子线(看涨反转)" : "上吊线(看跌反转)")
  // Shooting Star
  if (upperRatio > 0.6 && bodyRatio < 0.3) patterns.push(isRed(last) ? "射击之星(看跌反转)" : "倒锤子(看涨反转)")
  // Engulfing
  if (isGreen(last) && isRed(prev) && body(last) > body(prev) && last.close > prev.open && last.open < prev.close) {
    patterns.push("看涨吞没(强反转信号)")
  }
  if (isRed(last) && isGreen(prev) && body(last) > body(prev) && last.open > prev.close && last.close < prev.open) {
    patterns.push("看跌吞没(强反转信号)")
  }
  // Three soldiers / crows
  if (isGreen(last) && isGreen(prev) && isGreen(prev2) && last.close > prev.close && prev.close > prev2.close) {
    patterns.push("三连阳(持续看涨)")
  }
  if (isRed(last) && isRed(prev) && isRed(prev2) && last.close < prev.close && prev.close < prev2.close) {
    patterns.push("三连阴(持续看跌)")
  }
  // Inside bar / Harami
  if (last.high <= prev.high && last.low >= prev.low) {
    patterns.push(isGreen(last) && isRed(prev) ? "多头孕育线(潜在反转)" : isRed(last) && isGreen(prev) ? "空头孕育线(潜在反转)" : "内含线(整理)")
  }

  const summary = patterns.length > 0 ? patterns.join(" + ") : "无明显形态"
  return { patterns, summary }
}

// ---- 斐波那契回撤 ----
export function fibLevels(high, low) {
  const diff = high - low
  return {
    0: high,
    0.236: high - diff * 0.236,
    0.382: high - diff * 0.382,
    0.5: high - diff * 0.5,
    0.618: high - diff * 0.618,
    0.786: high - diff * 0.786,
    1: low,
  }
}

// ---- 多时间框架共振分析 ----
export function multiTFAlignment(m5, m15) {
  if (!m5 || !m15) return "数据不足"
  const score = (a, b) => {
    if (a > 0.002 && b > 0.002) return "多头共振"
    if (a < -0.002 && b < -0.002) return "空头共振"
    if (a > 0.001 && b < -0.001) return "短多长空(背离)"
    if (a < -0.001 && b > 0.001) return "短空长多(背离)"
    if (Math.abs(a) < 0.001 && Math.abs(b) < 0.001) return "全横盘"
    return "方向不一致"
  }
  return "unknown"  // needs strength values, not m objects
}

// ---- 综合计算 ----
export function computeAll(candles) {
  const closes = candles.map(c => c.close)
  const emaFast = calcEMA(closes, EMA_FAST)
  const emaSlow = calcEMA(closes, EMA_SLOW)
  const atr = calcATR(candles, ATR_PERIOD)
  const rsi = calcRSI(closes, 14)
  const bollinger = calcBollinger(closes, 20, 2)
  const levels = findLevels(candles)
  const vol = analyzeVolume(candles)
  const pa = priceAction(candles)
  const strength = trendStrength(emaFast, emaSlow)

  const last = (arr) => arr[arr.length - 1]

  return {
    price: closes[closes.length - 1],
    high: candles[candles.length - 1].high,
    low: candles[candles.length - 1].low,
    ema9: last(emaFast), ema21: last(emaSlow),
    rsi: last(rsi),
    bollinger: last(bollinger),
    atr: last(atr),
    strength,
    levels,
    volume: vol,
    priceAction: pa,
    // 市场状态总结
    trend: strength > 0.001 ? "上升" : strength < -0.001 ? "下降" : "横盘",
    rsiZone: last(rsi) > 70 ? "超买" : last(rsi) < 30 ? "超卖" : "中性",
    bbPosition: last(bollinger)
      ? closes[closes.length - 1] > last(bollinger).upper ? "突破上轨"
        : closes[closes.length - 1] < last(bollinger).lower ? "跌破下轨"
        : closes[closes.length - 1] > last(bollinger).middle ? "中轨上方"
        : "中轨下方"
      : "计算中",
  }
}
