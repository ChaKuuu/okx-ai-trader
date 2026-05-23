import { describe, it, expect } from "vitest"
import { calcEMA, calcRSI, calcBollinger, calcATR, trendStrength, analyzeVolume, findLevels, priceAction, computeAll } from "../indicators.js"
import { generateCandles, bullRun, bearRun } from "./helpers/mock-data.js"

describe("calcEMA", () => {
  it("返回正确长度的 EMA 数组", () => {
    const prices = Array.from({ length: 50 }, (_, i) => 100 + i * 0.1)
    const ema5 = calcEMA(prices, 5)
    const ema13 = calcEMA(prices, 13)

    expect(ema5.length).toBe(prices.length - 5 + 1)
    expect(ema13.length).toBe(prices.length - 13 + 1)
  })

  it("上升趋势中 EMA5 > EMA13", () => {
    // 构造单调上升价格确保 EMA5 > EMA13
    const prices = Array.from({ length: 50 }, (_, i) => 100 + i * 2)
    const ema5 = calcEMA(prices, 5)
    const ema13 = calcEMA(prices, 13)

    const last5 = ema5[ema5.length - 1]
    const last13 = ema13[ema13.length - 1]
    expect(last5).toBeGreaterThan(last13)
  })

  it("下降趋势中 EMA5 < EMA13", () => {
    const candles = bearRun(100)
    const closes = candles.map(c => c.close)
    const ema5 = calcEMA(closes, 5)
    const ema13 = calcEMA(closes, 13)

    const last5 = ema5[ema5.length - 1]
    const last13 = ema13[ema13.length - 1]
    expect(last5).toBeLessThan(last13)
  })

  it("周期大于数据长度时产生 NaN", () => {
    const prices = [1, 2, 3]
    const ema = calcEMA(prices, 5)
    // 数据不足时不会抛异常，但会因除零产生 NaN
    expect(ema[0]).toBeNaN()
  })
})

describe("calcRSI", () => {
  it("返回正确长度的 RSI 数组", () => {
    const prices = Array.from({ length: 50 }, (_, i) => 100 + i * 0.1)
    const rsi = calcRSI(prices, 14)
    expect(rsi.length).toBe(prices.length - 14)
  })

  it("上涨行情中 RSI 偏高", () => {
    // 单调上升价格 RSI 应该接近 100
    const prices = Array.from({ length: 50 }, (_, i) => 100 + i * 2)
    const rsi = calcRSI(prices, 14)
    const lastRSI = rsi[rsi.length - 1]
    expect(lastRSI).toBeGreaterThan(50)
  })

  it("下跌行情中 RSI 偏低", () => {
    // 单调下降价格 RSI 应该接近 0
    const prices = Array.from({ length: 50 }, (_, i) => 200 - i * 2)
    const rsi = calcRSI(prices, 14)
    const lastRSI = rsi[rsi.length - 1]
    expect(lastRSI).toBeLessThan(50)
  })

  it("RSI 值在 0-100 范围内", () => {
    const candles = generateCandles(60)
    const closes = candles.map(c => c.close)
    const rsi = calcRSI(closes, 14)
    for (const v of rsi) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(100)
    }
  })

  it("数据不足时返回空数组", () => {
    const prices = [1, 2, 3, 4, 5]
    const rsi = calcRSI(prices, 14)
    expect(rsi).toEqual([])
  })
})

describe("calcBollinger", () => {
  it("返回布林带数据", () => {
    const candles = generateCandles(60)
    const closes = candles.map(c => c.close)
    const bb = calcBollinger(closes, 20, 2)

    expect(bb.length).toBeGreaterThan(0)
    const lastBB = bb[bb.length - 1]
    expect(lastBB.upper).toBeGreaterThan(lastBB.middle)
    expect(lastBB.middle).toBeGreaterThan(lastBB.lower)
  })

  it("数据不足时返回空数组", () => {
    const prices = [1, 2, 3]
    const bb = calcBollinger(prices, 20)
    expect(bb).toEqual([])
  })
})

describe("calcATR", () => {
  it("返回正确长度的 ATR 数组", () => {
    const candles = generateCandles(60)
    const atr = calcATR(candles, 14)
    expect(atr.length).toBe(60 - 14)
  })

  it("高波动数据 ATR 更大", () => {
    // 使用相同 seed，仅改变 volatility，确保可比
    const candlesLow = generateCandles(100, { volatility: 0.005, seed: 42 })
    const candlesHigh = generateCandles(100, { volatility: 0.03, seed: 42 })

    const atrLow = calcATR(candlesLow, 14)
    const atrHigh = calcATR(candlesHigh, 14)

    const meanLow = atrLow.reduce((s, v) => s + v, 0) / atrLow.length
    const meanHigh = atrHigh.reduce((s, v) => s + v, 0) / atrHigh.length
    expect(meanHigh).toBeGreaterThan(meanLow)
  })
})

describe("trendStrength", () => {
  it("上升趋势返回正值", () => {
    const emaFast = [99, 99.5, 100, 100.5, 101]
    const emaSlow = [98, 98.3, 98.6, 98.9, 99.2]
    const strength = trendStrength(emaFast, emaSlow)
    expect(strength).toBeGreaterThan(0)
  })

  it("下降趋势返回负值", () => {
    const emaFast = [101, 100.5, 100, 99.5, 99]
    const emaSlow = [102, 101.5, 101, 100.5, 100]
    const strength = trendStrength(emaFast, emaSlow)
    expect(strength).toBeLessThan(0)
  })
})

describe("analyzeVolume", () => {
  it("没有成交量字段返回默认值", () => {
    // 需要 enough 数据通过长度检查：lookback+1=6
    const candles = Array.from({ length: 10 }, (_, i) => ({ close: 100 + i }))
    const result = analyzeVolume(candles)
    expect(result.volRatio).toBe(1)
    expect(result.trend).toBe("无成交量数据")
  })

  it("有成交量字段时返回比率", () => {
    const candles = Array.from({ length: 20 }, (_, i) => ({
      close: 100, vol: 100 + i * 10,
    }))
    const result = analyzeVolume(candles)
    expect(result.volRatio).toBeGreaterThan(0)
  })
})

describe("findLevels", () => {
  it("返回支撑和阻力位", () => {
    const candles = generateCandles(60)
    const levels = findLevels(candles, 20)
    expect(levels.resistance).toBeGreaterThan(levels.support)
    expect(levels.pivot).toBe((levels.resistance + levels.support) / 2)
  })
})

describe("priceAction", () => {
  it("识别连续阳线", () => {
    const candles = [
      { open: 98, close: 100, high: 101, low: 97 },
      { open: 100, close: 102, high: 103, low: 99 },
      { open: 102, close: 104, high: 105, low: 101 },
      { open: 104, close: 106, high: 107, low: 103 },
    ]
    const pa = priceAction(candles)
    expect(pa.consecGreen).toBeGreaterThanOrEqual(4)
  })

  it("识别强趋势 K 线", () => {
    // body ratio: |105-100|/(106-99) = 5/7 = 0.714 > 0.7
    const candles = [
      { open: 100, close: 105, high: 106, low: 99 },
    ]
    const pa = priceAction(candles)
    expect(pa.pattern).toBe("强趋势K线")
  })
})

describe("computeAll", () => {
  it("返回所有指标的综合结果", () => {
    const candles = generateCandles(60)
    const result = computeAll(candles)

    expect(result).toHaveProperty("price")
    expect(result).toHaveProperty("high")
    expect(result).toHaveProperty("low")
    expect(result).toHaveProperty("ema9")
    expect(result).toHaveProperty("ema21")
    expect(result).toHaveProperty("rsi")
    expect(result).toHaveProperty("bollinger")
    expect(result).toHaveProperty("atr")
    expect(result).toHaveProperty("strength")
    expect(result).toHaveProperty("levels")
    expect(result).toHaveProperty("volume")
    expect(result).toHaveProperty("priceAction")

    // 趋势判断
    expect(["上升", "下降", "横盘"]).toContain(result.trend)
    // RSI 区间
    expect(["超买", "超卖", "中性"]).toContain(result.rsiZone)
  })

  it("上升趋势数据中趋势为上升", () => {
    // 确定性上升数据，每根 K 线涨 0.5%
    const base = new Date("2026-05-17T00:00:00Z").getTime()
    const candles = Array.from({ length: 100 }, (_, i) => {
      const price = 100 * (1 + i * 0.005)
      return {
        ts: base + i * 900000,
        open: price * 0.999,
        high: price * 1.002,
        low: price * 0.998,
        close: price,
        vol: 1000,
        volCcy: 10,
      }
    })
    const result = computeAll(candles)
    expect(result.trend).toBe("上升")
  })

  it("下降趋势数据中趋势为下降", () => {
    // 确定性下降数据
    const base = new Date("2026-05-17T00:00:00Z").getTime()
    const candles = Array.from({ length: 100 }, (_, i) => {
      const price = 100 * (1 - i * 0.005)
      return {
        ts: base + i * 900000,
        open: price * 1.001,
        high: price * 1.002,
        low: price * 0.998,
        close: price,
        vol: 1000,
        volCcy: 10,
      }
    })
    const result = computeAll(candles)
    expect(result.trend).toBe("下降")
  })
})
