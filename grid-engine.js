import {
  SYMBOL as CONFIG_SYMBOL, TOTAL_USDT, GRID_LEVELS, GRID_RANGE_PCT,
  STOP_LOSS_PCT, TAKE_PROFIT_USDT, DRY_RUN,
} from "./config.js"
import {
  getTicker, getInstrument,
  placeOrder, cancelOrder, getPendingOrders, getOrderHistory, simulateFills,
} from "./okx-client.js"
import { loadState, saveState, logTrade, closeDb } from "./db.js"

let currentSymbol = CONFIG_SYMBOL
export function setGridSymbol(sym) { currentSymbol = sym }

let grid = []
let tickSz, lotSz, minSz
let levels = {}
let totalProfit = 0
let stopLossPrice = 0
let running = true
let seenOrderIds = new Set() // 已处理的成交单 ID

function toTick(price) {
  return parseFloat((Math.round(price / tickSz) * tickSz).toFixed(10))
}
function toLot(qty) {
  return parseFloat((Math.floor(qty / lotSz) * lotSz).toFixed(10))
}

// ---- 初始化网格 ----
export async function initGrid() {
  const ticker = await getTicker(currentSymbol)
  const inst = await getInstrument(currentSymbol)
  tickSz = inst.tickSz
  lotSz = inst.lotSz
  minSz = inst.minSz

  const mid = ticker.last
  const low = toTick(mid * (1 - GRID_RANGE_PCT))
  const high = toTick(mid * (1 + GRID_RANGE_PCT))

  grid = []
  for (let i = 0; i < GRID_LEVELS; i++) {
    grid.push(toTick(low + (high - low) * i / (GRID_LEVELS - 1)))
  }

  stopLossPrice = toTick(low * (1 - STOP_LOSS_PCT))
  const perBuy = TOTAL_USDT / (GRID_LEVELS / 2)
  const half = Math.floor(GRID_LEVELS / 2)

  const saved = loadState()
  if (saved && saved.grid && saved.grid.length === grid.length) {
    levels = saved.levels
    totalProfit = saved.totalProfit || 0
    seenOrderIds = new Set(saved.seenOrderIds || [])
    console.log(`恢复历史状态, 累计盈亏: ${totalProfit.toFixed(2)} USDT`)
  } else {
    for (let i = 0; i < GRID_LEVELS; i++) {
      const solQty = toLot(perBuy / grid[i])
      levels[i] = {
        buyOrderId: null,
        sellOrderId: null,
        position: false,
      }
    }
  }

  console.log(`网格初始化:`)
  console.log(`  交易对: ${currentSymbol}`)
  console.log(`  当前价: ${mid.toFixed(4)}`)
  console.log(`  范围: ${low.toFixed(4)} ~ ${high.toFixed(4)}`)
  console.log(`  层数: ${GRID_LEVELS}, 止损: ${stopLossPrice.toFixed(4)}`)
  console.log(`  每单约 ${perBuy.toFixed(1)} USDT`)

  await syncOrders()
}

// ---- 订单同步 ----
async function syncOrders() {
  const pending = await getPendingOrders(currentSymbol)

  // 建已追踪 ID 集合
  const trackedIds = new Set()
  for (const lv of Object.values(levels)) {
    if (lv.buyOrderId) trackedIds.add(lv.buyOrderId)
    if (lv.sellOrderId) trackedIds.add(lv.sellOrderId)
  }

  // 撤销交易所上存在但我们不追踪的挂单
  for (const ord of pending) {
    if (!trackedIds.has(ord.ordId)) {
      console.log(`  ␡ 撤销孤儿单 ${ord.ordId}`)
      await cancelOrder(currentSymbol, ord.ordId)
    }
  }

  // 为缺失的档位补单
  const half = Math.floor(GRID_LEVELS / 2)
  const perBuy = TOTAL_USDT / half

  for (const [idxStr, lv] of Object.entries(levels)) {
    const idx = parseInt(idxStr)
    const price = grid[idx]
    const solQty = toLot(perBuy / price)
    if (solQty < minSz) continue

    // 有仓位 → 挂卖单（卖在下一档或更高）
    if (lv.position && !lv.sellOrderId) {
      const sellIdx = Math.min(idx + 1, GRID_LEVELS - 1)
      const sellPrice = grid[sellIdx]
      const res = await placeOrder(currentSymbol, "sell", solQty, sellPrice)
      lv.sellOrderId = res.ordId
      console.log(`  挂卖 Lv${idx} @ ${sellPrice} qty=${solQty} id=${res.ordId}`)
    }

    // 无仓位 + 在下半区 + 没有挂单 → 挂买单
    if (!lv.position && !lv.buyOrderId && idx < half) {
      const res = await placeOrder(currentSymbol, "buy", solQty, price)
      lv.buyOrderId = res.ordId
      console.log(`  挂买 Lv${idx} @ ${price} qty=${solQty} id=${res.ordId}`)
    }
  }

  saveState({ grid, levels, totalProfit, seenOrderIds: Array.from(seenOrderIds) })
}

// ---- 成交检测（查历史订单表） ----
async function checkFills() {
  const history = await getOrderHistory(currentSymbol)
  const fills = []

  for (const ord of history) {
    if (seenOrderIds.has(ord.ordId)) continue
    if (ord.state !== "filled") continue

    const side = ord.side
    const fillPx = parseFloat(ord.avgPx || ord.fillPx || "0")
    const fillSz = parseFloat(ord.fillSz || ord.sz || "0")
    fills.push({ ordId: ord.ordId, side, price: fillPx, quantity: fillSz })
    seenOrderIds.add(ord.ordId)
  }

  return fills
}

// ---- 主循环 ----
export async function tick() {
  if (!running) return

  const ticker = await getTicker(currentSymbol)
  const last = ticker.last

  // 止损
  if (last <= stopLossPrice) {
    console.log(`止损触发! ${last.toFixed(4)} ≤ ${stopLossPrice.toFixed(4)}`)
    await emergencyExit()
    return
  }

  // 止盈
  if (totalProfit >= TAKE_PROFIT_USDT) {
    console.log(`止盈触发! 累计盈利 ${totalProfit.toFixed(2)} USDT`)
    await emergencyExit()
    return
  }

  // 模拟模式成交
  if (DRY_RUN) {
    const simFills = simulateFills(last)
    for (const f of simFills) {
      f.price = parseFloat(f.price)
      f.quantity = parseFloat(f.quantity || 0)
      processFill(f)
    }
  } else {
    // 实盘：查历史成交
    const fills = await checkFills()
    for (const fill of fills) {
      processFill(fill)
    }
  }

  await syncOrders()

  // 状态摘要
  const posCount = Object.values(levels).filter(l => l.position).length
  const buyCount = Object.values(levels).filter(l => l.buyOrderId).length
  const sellCount = Object.values(levels).filter(l => l.sellOrderId).length
  console.log(`[${new Date().toLocaleTimeString()}] 价格:${last.toFixed(4)} 持仓:${posCount} 买:${buyCount} 卖:${sellCount} 盈亏:${totalProfit.toFixed(3)}U`)
}

function processFill(fill) {
  for (const [idxStr, lv] of Object.entries(levels)) {
    const idx = parseInt(idxStr)

    if (fill.side === "buy" && lv.buyOrderId === fill.ordId) {
      lv.position = true
      lv.buyOrderId = null
      lv.fillPrice = fill.price || grid[idx]
      console.log(`  成交 买 Lv${idx} @ ${lv.fillPrice.toFixed(4)}`)
      logTrade("buy", lv.fillPrice, fill.quantity)
      return
    }

    if (fill.side === "sell" && lv.sellOrderId === fill.ordId) {
      const sellPx = fill.price || grid[idx]
      const buyPx = lv.fillPrice || grid[Math.max(idx - 1, 0)]
      const qty = fill.quantity || 0
      const gross = (sellPx - buyPx) * qty
      const fee = (buyPx + sellPx) * qty * 0.0008  // Maker 0.08% × 2
      const profit = gross - fee
      totalProfit += profit

      lv.position = false
      lv.sellOrderId = null
      lv.fillPrice = null

      console.log(`  成交 卖 Lv${idx} @ ${sellPx.toFixed(4)} 毛利:${gross.toFixed(4)} 费:${fee.toFixed(4)} 净利:${profit.toFixed(4)} 累计:${totalProfit.toFixed(2)}U`)
      logTrade("sell", sellPx, qty, profit, fee)
      return
    }
  }
}

async function emergencyExit() {
  running = false
  const pending = await getPendingOrders(currentSymbol)
  for (const ord of pending) {
    await cancelOrder(currentSymbol, ord.ordId)
  }
  // 如果还有持仓，市价清仓
  // TODO: 市价卖出剩余 SOL
  console.log("所有挂单已撤销，机器人停止")
  console.log(`最终盈亏: ${totalProfit.toFixed(2)} USDT`)
  saveState({ grid, levels, totalProfit, seenOrderIds: Array.from(seenOrderIds) })
  closeDb()
}

export function isRunning() { return running }
export function stop() { running = false }

export function getSummary() {
  return {
    totalProfit,
    gridLow: grid[0],
    gridHigh: grid[grid.length - 1],
    stopLossPrice,
    positionCount: Object.values(levels).filter(l => l.position).length,
  }
}
