// 生成模拟 K 线数据
// open/high/low/close 使用随机游走模型

export function generateCandles(count, {
  startPrice = 100,
  volatility = 0.01,
  trend = 0,        // 正=上升趋势，负=下降趋势
  seed = 42,
} = {}) {
  // 简单的 LCG 随机数生成器
  let rng = seed
  const rand = () => {
    rng = (rng * 16807 + 0) % 2147483647
    return (rng - 1) / 2147483646
  }

  const candles = []
  let price = startPrice
  let baseTime = new Date("2026-05-17T00:00:00Z").getTime()

  for (let i = 0; i < count; i++) {
    const open = price
    const drift = trend * volatility
    const noise = (rand() - 0.5) * 2 * volatility * price
    const close = open + drift * price + noise * price

    const highExtra = rand() * volatility * price * 0.5
    const lowExtra = rand() * volatility * price * 0.5
    const high = Math.max(open, close) + highExtra
    const low = Math.min(open, close) - lowExtra

    // 成交量（模拟 OKX 格式）
    const vol = Math.floor(rand() * 5000 + 1000)
    const volCcy = parseFloat((vol / close).toFixed(4))

    candles.push({
      ts: baseTime + i * 900000,  // 15m candles
      open: parseFloat(open.toFixed(4)),
      high: parseFloat(high.toFixed(4)),
      low: parseFloat(low.toFixed(4)),
      close: parseFloat(close.toFixed(4)),
      vol,
      volCcy,
    })

    price = close
  }

  return candles
}

// 生成特定趋势的 K 线
export function bullRun(count = 100) {
  return generateCandles(count, { trend: 0.04, volatility: 0.006, seed: 100 })
}

export function bearRun(count = 100) {
  return generateCandles(count, { trend: -0.04, volatility: 0.006, seed: 200 })
}

export function sideways(count = 100) {
  return generateCandles(count, { trend: 0, volatility: 0.006, seed: 300 })
}

// 生成带明显 EMA 交叉的数据
export function crossUp(count = 100) {
  const candles = []
  let price = 100
  const baseTime = new Date("2026-05-17T00:00:00Z").getTime()

  // 前一半缓慢下跌（EMA5 < EMA13）
  for (let i = 0; i < Math.floor(count * 0.6); i++) {
    price -= 0.05 + Math.random() * 0.1
    candles.push(makeCandle(price, baseTime + i * 900000))
  }
  // 后一半快速上涨（EMA5 > EMA13，形成金叉）
  for (let i = Math.floor(count * 0.6); i < count; i++) {
    price += 0.3 + Math.random() * 0.5
    candles.push(makeCandle(price, baseTime + i * 900000))
  }

  return candles
}

export function crossDown(count = 100) {
  const candles = []
  let price = 100
  const baseTime = new Date("2026-05-17T00:00:00Z").getTime()

  // 前一半缓慢上涨
  for (let i = 0; i < Math.floor(count * 0.6); i++) {
    price += 0.05 + Math.random() * 0.1
    candles.push(makeCandle(price, baseTime + i * 900000))
  }
  // 后一半快速下跌（死叉）
  for (let i = Math.floor(count * 0.6); i < count; i++) {
    price -= 0.3 + Math.random() * 0.5
    candles.push(makeCandle(price, baseTime + i * 900000))
  }

  return candles
}

function makeCandle(price, ts) {
  const wick = price * 0.005
  return {
    ts,
    open: parseFloat((price - wick * 0.3).toFixed(4)),
    high: parseFloat((price + wick).toFixed(4)),
    low: parseFloat((price - wick).toFixed(4)),
    close: parseFloat(price.toFixed(4)),
    vol: Math.floor(Math.random() * 3000 + 500),
    volCcy: parseFloat((Math.floor(Math.random() * 3000 + 500) / price).toFixed(4)),
  }
}

// 高波动数据（用于测试 ATR 过滤器）
export function highVolatility(count = 100) {
  return generateCandles(count, { trend: 0, volatility: 0.03, seed: 400 })
}

// 低波动数据
export function lowVolatility(count = 100) {
  return generateCandles(count, { trend: 0, volatility: 0.001, seed: 500 })
}

// 标准市场数据对象（与 computeAll 输出一致）
export function makeMarketData(overrides = {}) {
  return {
    price: 100,
    high: 101,
    low: 99,
    ema9: 99.5,
    ema21: 98,
    rsi: 50,
    bollinger: { upper: 105, middle: 100, lower: 95 },
    atr: 0.5,
    strength: 0.002,
    levels: { resistance: 105, support: 95, pivot: 100 },
    volume: { volRatio: 1.2, trend: "normal" },
    priceAction: { consecGreen: 1, consecRed: 0, bodyRatio: 0.5, pattern: "normal" },
    trend: "横盘",
    rsiZone: "中性",
    bbPosition: "中轨上方",
    ...overrides,
  }
}
