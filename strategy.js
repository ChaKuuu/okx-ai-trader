import { EMA_FAST, EMA_SLOW, ATR_PERIOD, STOP_ATR_MULT, TAKE_PROFIT_RR } from "./config.js"

// ---- EMA ----
function calcEMA(prices, period) {
  const k = 2 / (period + 1)
  const result = []
  // 初始值用 SMA
  let sum = 0
  for (let i = 0; i < period; i++) sum += prices[i]
  result.push(sum / period)
  for (let i = period; i < prices.length; i++) {
    result.push(prices[i] * k + result[result.length - 1] * (1 - k))
  }
  return result
}

// ---- ATR (Wilder's smoothing) ----
function calcATR(candles, period) {
  const trValues = []
  for (let i = 1; i < candles.length; i++) {
    const h = candles[i].high, l = candles[i].low, pc = candles[i - 1].close
    trValues.push(Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc)))
  }
  // 初始 ATR = 前 N 个 TR 的均值
  let sum = 0
  for (let i = 0; i < period; i++) sum += trValues[i]
  const result = [sum / period]
  for (let i = period; i < trValues.length; i++) {
    result.push((result[result.length - 1] * (period - 1) + trValues[i]) / period)
  }
  return result
}

// ---- 交叉检测 ----
function detectCross(emaFast, emaSlow) {
  const fl = emaFast.length, sl = emaSlow.length
  if (fl < 2 || sl < 2) return { cross: null, prevCross: null, recentCross: null, crossAge: 0 }

  const currF = emaFast[fl - 1], currS = emaSlow[sl - 1]
  const prevF = emaFast[fl - 2], prevS = emaSlow[sl - 2]

  // 当前是否刚交叉
  let cross = null
  if (prevF <= prevS && currF > currS) cross = "up"
  else if (prevF >= prevS && currF < currS) cross = "down"

  // 往回找最近一次交叉及其方向
  let prevCross = null
  let crossAge = 0
  const minLen = Math.min(fl, sl)
  for (let i = 2; i < minLen; i++) {
    const pf = emaFast[fl - i - 1], ps = emaSlow[sl - i - 1]
    const nf = emaFast[fl - i], ns = emaSlow[sl - i]
    if (pf <= ps && nf > ns) { prevCross = "up"; crossAge = i - 2; break }
    if (pf >= ps && nf < ns) { prevCross = "down"; crossAge = i - 2; break }
  }

  // 最近5根K线内的交叉视为有效
  const recentCross = crossAge <= 5 ? prevCross : null

  return { cross, prevCross, recentCross, crossAge }
}

// ---- 趋势强度 ----
function trendStrength(emaFast, emaSlow) {
  const lastF = emaFast[emaFast.length - 1]
  const lastS = emaSlow[emaSlow.length - 1]
  return (lastF - lastS) / lastS // 正=多头趋势, 负=空头趋势
}

// ---- 主分析函数 ----
export function analyze(candles) {
  if (candles.length < Math.max(EMA_SLOW, ATR_PERIOD) + 5) {
    return { ready: false, reason: "K线数据不足" }
  }

  const closes = candles.map(c => c.close)
  const emaFast = calcEMA(closes, EMA_FAST)
  const emaSlow = calcEMA(closes, EMA_SLOW)
  const atr = calcATR(candles, ATR_PERIOD)

  const { cross, prevCross, recentCross, crossAge } = detectCross(emaFast, emaSlow)
  const strength = trendStrength(emaFast, emaSlow)
  const currPrice = closes[closes.length - 1]
  const currATR = atr[atr.length - 1]
  const currEMA9 = emaFast[emaFast.length - 1]
  const currEMA21 = emaSlow[emaSlow.length - 1]

  // 入场信号：刚交叉 或 最近交叉+趋势确立+价格确认
  let signal = null

  const freshCross = cross && cross !== prevCross
  const establishedTrend = recentCross && Math.abs(strength) > 0.0008 && crossAge <= 3
  const effectiveCross = freshCross ? cross : (establishedTrend ? recentCross : null)

  if (effectiveCross) {
    if (effectiveCross === "up" && currPrice > currEMA9) {
      signal = "long"
    } else if (effectiveCross === "down" && currPrice < currEMA9) {
      signal = "short"
    }
  }

  // 出场信号：只对刚发生的反向交叉出
  const exitCross = (cross && cross !== prevCross) ? cross : null

  return {
    ready: true,
    signal,
    exitCross,
    crossAge,
    price: currPrice,
    ema9: currEMA9,
    ema21: currEMA21,
    atr: currATR,
    strength,
    stopDistance: currATR * STOP_ATR_MULT,
    tpMultiplier: TAKE_PROFIT_RR,
  }
}

// ---- 计算止损止盈价 ----
export function calcStopPrices(entryPrice, atr, side) {
  const stopDist = atr * STOP_ATR_MULT
  const tpDist = stopDist * TAKE_PROFIT_RR
  if (side === "long") {
    return {
      stopLoss: parseFloat((entryPrice - stopDist).toFixed(4)),
      takeProfit: parseFloat((entryPrice + tpDist).toFixed(4)),
    }
  } else {
    return {
      stopLoss: parseFloat((entryPrice + stopDist).toFixed(4)),
      takeProfit: parseFloat((entryPrice - tpDist).toFixed(4)),
    }
  }
}

// ---- 检查是否触发止损/止盈/反向信号 ----
export function checkExit(currentPrice, position, analysis) {
  const { side, entryPrice, stopPrice, tpPrice } = position

  if (side === "long") {
    if (currentPrice <= stopPrice) return { exit: true, reason: "止损" }
    if (currentPrice >= tpPrice) return { exit: true, reason: "止盈" }
    if (analysis.exitCross === "down") return { exit: true, reason: "EMA死叉" }
  } else {
    if (currentPrice >= stopPrice) return { exit: true, reason: "止损" }
    if (currentPrice <= tpPrice) return { exit: true, reason: "止盈" }
    if (analysis.exitCross === "up") return { exit: true, reason: "EMA金叉" }
  }

  return { exit: false }
}

// ---- 计算仓位大小 ----
export function calcPositionSize(availableMargin, price, leverage, marginPct) {
  const usedMargin = availableMargin * marginPct
  const positionValue = usedMargin * leverage
  const quantity = positionValue / price
  // OKX SOL 合约最小 0.1 张
  return Math.max(0.1, parseFloat(quantity.toFixed(1)))
}
