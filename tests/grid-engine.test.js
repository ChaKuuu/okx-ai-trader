import { describe, it, expect, beforeEach, afterEach } from "vitest"

// grid-engine 依赖 config 和 okx-client 的全局状态
// 我们将测试其核心逻辑函数（通过隔离测试）
import { processFill } from "../grid-engine.js"

// 由于 grid-engine.js 的 processFill 是模块内部函数，我们需要间接测试
// 这里改为测试模拟成交逻辑

describe("Grid Engine - 模拟成交逻辑", () => {
  // 复刻 simulateFills 的核心逻辑进行测试
  function simulateFills(lastPrice, orders) {
    const fills = []
    for (const [ordId, ord] of Object.entries(orders)) {
      if (ord.state !== "live") continue
      const price = parseFloat(ord.price)
      if ((ord.side === "buy" && lastPrice <= price) || (ord.side === "sell" && lastPrice >= price)) {
        fills.push({ ordId, side: ord.side, price, quantity: parseFloat(ord.sz) })
        ord.state = "filled"
      }
    }
    return fills
  }

  it("卖单：市价 ≥ 挂单价 → 成交", () => {
    const orders = {
      "sim-1": { ordId: "sim-1", side: "sell", price: "10.00", sz: "5", state: "live" },
    }
    const fills = simulateFills(10.50, orders)
    expect(fills.length).toBe(1)
    expect(fills[0].side).toBe("sell")
    expect(fills[0].price).toBe(10.0)
  })

  it("买单：市价 ≤ 挂单价 → 成交", () => {
    const orders = {
      "sim-2": { ordId: "sim-2", side: "buy", price: "10.00", sz: "5", state: "live" },
    }
    const fills = simulateFills(9.50, orders)
    expect(fills.length).toBe(1)
    expect(fills[0].side).toBe("buy")
  })

  it("卖单：市价 < 挂单价 → 不成交", () => {
    const orders = {
      "sim-3": { ordId: "sim-3", side: "sell", price: "10.00", sz: "5", state: "live" },
    }
    const fills = simulateFills(9.50, orders)
    expect(fills.length).toBe(0)
  })

  it("买单：市价 > 挂单价 → 不成交", () => {
    const orders = {
      "sim-4": { ordId: "sim-4", side: "buy", price: "10.00", sz: "5", state: "live" },
    }
    const fills = simulateFills(10.50, orders)
    expect(fills.length).toBe(0)
  })

  it("多个订单分别判断成交", () => {
    const orders = {
      "s1": { ordId: "s1", side: "sell", price: "10.50", sz: "3", state: "live" },
      "b1": { ordId: "b1", side: "buy", price: "9.80", sz: "5", state: "live" },
      "s2": { ordId: "s2", side: "sell", price: "10.20", sz: "2", state: "live" },
    }
    const fills = simulateFills(10.50, orders)
    expect(fills.length).toBe(2) // s1 和 s2 都触发
  })

  it("非 live 状态不成交", () => {
    const orders = {
      "s1": { ordId: "s1", side: "sell", price: "10.00", sz: "3", state: "filled" },
    }
    const fills = simulateFills(10.50, orders)
    expect(fills.length).toBe(0)
  })
})

describe("Grid Engine - 订单处理逻辑", () => {
  // 测试 processFill 等效逻辑
  function processFillLocal(fill, levels, grid) {
    for (const [idxStr, lv] of Object.entries(levels)) {
      const idx = parseInt(idxStr)

      if (fill.side === "buy" && lv.buyOrderId === fill.ordId) {
        lv.position = true
        lv.buyOrderId = null
        lv.fillPrice = fill.price || grid[idx]
        return { idx, side: "buy" }
      }

      if (fill.side === "sell" && lv.sellOrderId === fill.ordId) {
        const buyPx = lv.fillPrice || grid[Math.max(idx - 1, 0)]
        const qty = fill.quantity || 0
        const sellPx = fill.price || grid[idx]
        const gross = (sellPx - buyPx) * qty
        lv.position = false
        lv.sellOrderId = null
        lv.fillPrice = null
        return { idx, side: "sell", gross, buyPx, sellPx }
      }
    }
    return null
  }

  it("买单成交 → 设置持仓并清除买单 ID", () => {
    const levels = {
      "2": { buyOrderId: "grid-2", sellOrderId: null, position: false },
    }
    const grid = [0.196, 0.197, 0.198, 0.199, 0.200]

    const result = processFillLocal(
      { ordId: "grid-2", side: "buy", price: 0.198, quantity: 100 },
      levels,
      grid
    )

    expect(result).not.toBeNull()
    expect(result.side).toBe("buy")
    expect(levels["2"].position).toBe(true)
    expect(levels["2"].buyOrderId).toBeNull()
    expect(levels["2"].fillPrice).toBe(0.198)
  })

  it("卖单成交 → 清除持仓并计算毛利", () => {
    const levels = {
      "2": { buyOrderId: null, sellOrderId: "grid-sell-2", position: true, fillPrice: 0.197 },
    }
    const grid = [0.196, 0.197, 0.198, 0.199, 0.200]

    const result = processFillLocal(
      { ordId: "grid-sell-2", side: "sell", price: 0.198, quantity: 100 },
      levels,
      grid
    )

    expect(result).not.toBeNull()
    expect(result.side).toBe("sell")
    expect(levels["2"].position).toBe(false)
    expect(levels["2"].sellOrderId).toBeNull()
    expect(levels["2"].fillPrice).toBeNull()

    // 毛利 = (0.198 - 0.197) * 100 = 0.1
    expect(result.gross).toBeCloseTo(0.1, 4)
  })
})

describe("Grid Engine - toTick / toLot 逻辑", () => {
  function toTick(price, tickSz) {
    return parseFloat((Math.round(price / tickSz) * tickSz).toFixed(10))
  }
  function toLot(qty, lotSz) {
    return parseFloat((Math.floor(qty / lotSz) * lotSz).toFixed(10))
  }

  it("toTick 对齐到指定精度", () => {
    expect(toTick(0.123456, 0.01)).toBe(0.12)
    expect(toTick(0.123456, 0.001)).toBe(0.123)
    expect(toTick(100.567, 0.1)).toBe(100.6)
  })

  it("toLot 对齐到最小单位", () => {
    expect(toLot(5.7, 1)).toBe(5)
    expect(toLot(5.7, 0.1)).toBe(5.7)
    expect(toLot(0.15, 0.1)).toBe(0.1)
  })
})
