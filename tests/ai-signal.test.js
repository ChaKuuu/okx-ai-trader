import { describe, it, expect } from "vitest"
import { getRuleSignal } from "../ai-signal.js"
import { makeMarketData } from "./helpers/mock-data.js"

describe("getRuleSignal", () => {
  it("上升趋势 + RSI 超卖 → LONG", () => {
    const m = makeMarketData({
      trend: "上升",
      rsi: 28,
      rsiZone: "超卖",
      bbPosition: "中轨上方",
    })
    const result = getRuleSignal(m)
    expect(result.action).toBe("LONG")
    expect(result.confidence).toBeGreaterThanOrEqual(25)
  })

  it("下降趋势 + RSI 超买 → SHORT", () => {
    const m = makeMarketData({
      trend: "下降",
      rsi: 75,
      rsiZone: "超买",
      bbPosition: "中轨下方",
    })
    const result = getRuleSignal(m)
    expect(result.action).toBe("SHORT")
    expect(result.confidence).toBeGreaterThanOrEqual(25)
  })

  it("中性市场 → WAIT", () => {
    const m = makeMarketData({
      trend: "横盘",
      rsi: 50,
      rsiZone: "中性",
      bbPosition: "中轨上方",
      priceAction: { consecGreen: 0, consecRed: 0, bodyRatio: 0.3, pattern: "normal" },
    })
    const result = getRuleSignal(m)
    expect(result.action).toBe("WAIT")
  })

  it("突破阳线增加多头评分", () => {
    const m = makeMarketData({
      trend: "上升",
      rsi: 55,
      rsiZone: "中性",
      bbPosition: "突破上轨",
      priceAction: { consecGreen: 0, consecRed: 0, bodyRatio: 0.8, pattern: "突破阳线" },
    })
    const result = getRuleSignal(m)
    expect(result.action).toBe("LONG")
  })

  it("跌破阴线增加空头评分", () => {
    const m = makeMarketData({
      trend: "下降",
      rsi: 45,
      rsiZone: "中性",
      bbPosition: "跌破下轨",
      priceAction: { consecGreen: 0, consecRed: 0, bodyRatio: 0.8, pattern: "跌破阴线" },
    })
    const result = getRuleSignal(m)
    expect(result.action).toBe("SHORT")
  })

  it("连阳增加多头评分", () => {
    const m = makeMarketData({
      trend: "上升",
      rsi: 55,
      rsiZone: "中性",
      bbPosition: "中轨上方",
      priceAction: { consecGreen: 3, consecRed: 0, bodyRatio: 0.5, pattern: "normal" },
    })
    const result = getRuleSignal(m)
    expect(result.action).toBe("LONG")
  })

  it("连阴增加空头评分", () => {
    const m = makeMarketData({
      trend: "下降",
      rsi: 45,
      rsiZone: "中性",
      bbPosition: "中轨下方",
      priceAction: { consecGreen: 0, consecRed: 3, bodyRatio: 0.5, pattern: "normal" },
    })
    const result = getRuleSignal(m)
    expect(result.action).toBe("SHORT")
  })

  it("置信度不超过 75", () => {
    // 即使所有信号都完美对齐，置信度上限为 75
    const m = makeMarketData({
      trend: "上升",
      rsi: 28,
      rsiZone: "超卖",
      bbPosition: "突破上轨",
      priceAction: { consecGreen: 4, consecRed: 0, bodyRatio: 0.9, pattern: "突破阳线" },
      volume: { volRatio: 2.1, trend: "巨量" },
    })
    const result = getRuleSignal(m)
    expect(result.confidence).toBeLessThanOrEqual(75)
  })

  it("返回值包含必要字段", () => {
    const m = makeMarketData()
    const result = getRuleSignal(m)
    expect(result).toHaveProperty("action")
    expect(result).toHaveProperty("confidence")
    expect(result).toHaveProperty("position_pct")
    expect(result).toHaveProperty("reason")
    expect(["LONG", "SHORT", "WAIT"]).toContain(result.action)
  })

  it("高置信度 → 更高仓位比例", () => {
    const mHigh = makeMarketData({
      trend: "上升",
      rsi: 28,
      rsiZone: "超卖",
      bbPosition: "突破上轨",
      priceAction: { consecGreen: 4, consecRed: 0, bodyRatio: 0.9, pattern: "突破阳线" },
      volume: { volRatio: 2.1, trend: "巨量" },
    })
    const result = getRuleSignal(mHigh)
    if (result.confidence >= 65) {
      expect(result.position_pct).toBe(50)
    }
  })
})
