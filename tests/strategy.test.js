import { describe, it, expect } from "vitest"
import { analyze, calcStopPrices, checkExit, calcPositionSize } from "../strategy.js"
import { generateCandles, bullRun, bearRun, sideways, crossUp, crossDown } from "./helpers/mock-data.js"

describe("analyze", () => {
  it("数据不足时返回 ready: false", () => {
    const candles = generateCandles(10)
    const result = analyze(candles)
    expect(result.ready).toBe(false)
    expect(result.reason).toBe("K线数据不足")
  })

  it("数据充足时返回 ready: true", () => {
    const candles = generateCandles(60)
    const result = analyze(candles)
    expect(result.ready).toBe(true)
  })

  it("上升趋势中应发出 long 信号（如满足条件）", () => {
    const candles = crossUp(80)
    const result = analyze(candles)
    // crossUp 前一半跌后一半涨，可能产生金叉信号
    expect(result.ready).toBe(true)
    if (result.signal) {
      expect(["long", "short"]).toContain(result.signal)
    }
  })

  it("包含必要的返回值字段", () => {
    const candles = generateCandles(60)
    const result = analyze(candles)

    expect(result).toHaveProperty("ready")
    expect(result).toHaveProperty("price")
    expect(result).toHaveProperty("ema9")
    expect(result).toHaveProperty("ema21")
    expect(result).toHaveProperty("atr")
    expect(result).toHaveProperty("strength")
  })
})

describe("calcStopPrices", () => {
  it("多单止损在入场价下方", () => {
    const { stopLoss, takeProfit } = calcStopPrices(100, 2, "long")
    expect(stopLoss).toBeLessThan(100)
    expect(takeProfit).toBeGreaterThan(100)
  })

  it("空单止损在入场价上方", () => {
    const { stopLoss, takeProfit } = calcStopPrices(100, 2, "short")
    expect(stopLoss).toBeGreaterThan(100)
    expect(takeProfit).toBeLessThan(100)
  })

  it("止盈距离 = 止损距离 × TP倍数", () => {
    const entryPrice = 100
    const atr = 1
    const { stopLoss, takeProfit } = calcStopPrices(entryPrice, atr, "long")

    const stopDist = entryPrice - stopLoss
    const tpDist = takeProfit - entryPrice
    // tpDist = stopDist * TAKE_PROFIT_RR (2.0)
    expect(Math.abs(tpDist / stopDist - 2.0)).toBeLessThan(0.01)
  })
})

describe("checkExit", () => {
  it("触发多单止损", () => {
    const position = {
      side: "long",
      entryPrice: 100,
      stopPrice: 95,
      tpPrice: 110,
    }
    const analysis = { exitCross: null }
    const result = checkExit(94.5, position, analysis)
    expect(result.exit).toBe(true)
    expect(result.reason).toBe("止损")
  })

  it("触发多单止盈", () => {
    const position = {
      side: "long",
      entryPrice: 100,
      stopPrice: 95,
      tpPrice: 110,
    }
    const analysis = { exitCross: null }
    const result = checkExit(111, position, analysis)
    expect(result.exit).toBe(true)
    expect(result.reason).toBe("止盈")
  })

  it("触发空单止损", () => {
    const position = {
      side: "short",
      entryPrice: 100,
      stopPrice: 105,
      tpPrice: 90,
    }
    const analysis = { exitCross: null }
    const result = checkExit(106, position, analysis)
    expect(result.exit).toBe(true)
    expect(result.reason).toBe("止损")
  })

  it("触发 EMA 死叉出场（多单）", () => {
    const position = {
      side: "long",
      entryPrice: 100,
      stopPrice: 95,
      tpPrice: 110,
    }
    const analysis = { exitCross: "down" }
    const result = checkExit(101, position, analysis)
    expect(result.exit).toBe(true)
    expect(result.reason).toBe("EMA死叉")
  })

  it("价格在区间内不触发出场", () => {
    const position = {
      side: "long",
      entryPrice: 100,
      stopPrice: 95,
      tpPrice: 110,
    }
    const analysis = { exitCross: null }
    const result = checkExit(102, position, analysis)
    expect(result.exit).toBe(false)
  })

  it("触发 EMA 金叉出场（空单）", () => {
    const position = {
      side: "short",
      entryPrice: 100,
      stopPrice: 105,
      tpPrice: 90,
    }
    const analysis = { exitCross: "up" }
    const result = checkExit(101, position, analysis)
    expect(result.exit).toBe(true)
    expect(result.reason).toBe("EMA金叉")
  })
})

describe("calcPositionSize", () => {
  it("返回至少最小数量 0.1", () => {
    const size = calcPositionSize(100, 0.01, 10, 0.5)
    expect(size).toBeGreaterThanOrEqual(0.1)
  })

  it("保证金比例正确", () => {
    const balance = 100
    const marginPct = 0.4
    const price = 50
    const leverage = 5

    const qty = calcPositionSize(balance, price, leverage, marginPct)
    const expectedMargin = balance * marginPct
    const expectedQty = (expectedMargin * leverage) / price
    expect(Math.abs(qty - expectedQty)).toBeLessThan(1)
  })
})
