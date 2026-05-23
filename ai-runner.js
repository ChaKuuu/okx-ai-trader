// AI 主驾驶系统——AI决策，代码执行，安全网保护
import { WATCHLIST, LEVERAGE, MAX_DAILY_LOSS } from "./config.js"
import { setLeverage, getContractBalance, getCandles, placeMarketOrder, closePosition, updateSimBalance } from "./okx-client.js"
import { aiDecision } from "./ai-trader.js"
import { logTrade, closeDb, getStats, loadState, saveState } from "./db.js"
import { notifyTrade, notifyClose, notifyAlert } from "./notification.js"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
const __dirname = path.dirname(fileURLToPath(import.meta.url))
const POS_FILE = path.join(__dirname, "position.json")

const COINS = WATCHLIST.filter(s => s.includes("SOL") || s.includes("SUI"))
let position = null, dailyPnL = 0, dailyDate = new Date().toDateString(), busy = false, busySince = 0
const tradeHistory = []  // AI 学习历史
let cooldownUntil = 0      // 平仓后冷静期，防止追涨杀跌

function savePosition() {
  if (position) fs.writeFileSync(POS_FILE, JSON.stringify({ ...position, dailyPnL, dailyDate }, null, 2))
  else { try { fs.unlinkSync(POS_FILE) } catch (e) {} }
}
function loadPosition() {
  try { const d = JSON.parse(fs.readFileSync(POS_FILE, "utf-8")); position = d; dailyPnL = d.dailyPnL || 0; dailyDate = d.dailyDate || new Date().toDateString(); console.log(`[恢复] ${position.symbol?.split("-")[0]} ${position.side} @ ${position.entryPrice} | 日盈亏:${dailyPnL.toFixed(2)}`); return true } catch (e) { return false }
}

console.log("╔══════════════════════════════════╗")
console.log("║  AI 主驾驶交易系统 v1.0         ║")
console.log("║  AI决策 → 代码执行 → AI调仓    ║")
console.log("╚══════════════════════════════════╝")
console.log(`币种: ${COINS.map(s=>s.split("-")[0]).join(", ")} | 每3分钟AI决策 | ${LEVERAGE}x杠杆`)
console.log(`启动: ${new Date().toLocaleString()}`)
console.log("")

async function executeEntry(decision) {
  const sym = COINS.find(s => s === decision.symbol || s.includes(decision.symbol?.split("-")[0]))
  if (!sym) return console.log(`  ⚠️ 未知币种: ${decision.symbol}`)
  const bal = await getContractBalance()
  const margin = bal * (decision.positionPct / 100)
  const candles = await getCandles(sym, "5m", 3)
  const price = candles[candles.length - 1]?.close
  if (!price) return
  const qty = Math.max(0.1, parseFloat((margin * LEVERAGE / price).toFixed(1)))
  console.log(`▶ ${sym.split("-")[0]} ${decision.direction} | 保证金${margin.toFixed(1)}U | 止:${decision.stopLoss} 盈:${decision.takeProfit}`)
  console.log(`  ${decision.reason}`)
  await placeMarketOrder(sym, decision.direction === "LONG" ? "buy" : "sell", decision.direction, qty, price)
  position = { symbol: sym, side: decision.direction.toLowerCase(), entryPrice: price, quantity: qty, stopPrice: decision.stopLoss || price * 0.97, tpPrice: decision.takeProfit || price * 1.06, timestamp: Date.now() }
  notifyTrade(position.side, sym, price, qty, margin.toFixed(1), position.stopPrice, position.tpPrice)
  savePosition()
}

async function executeClose(reason) {
  if (!position) return
  const candles = await getCandles(position.symbol, "5m", 3)
  const price = candles[candles.length - 1]?.close || position.entryPrice
  const pnl = position.side === "long" ? (price - position.entryPrice) * position.quantity : (position.entryPrice - price) * position.quantity
  dailyPnL += pnl; updateSimBalance(pnl)
  console.log(`◀ ${position.symbol.split("-")[0]} 平仓 | 盈亏:${pnl.toFixed(2)}U | 日累计:${dailyPnL.toFixed(2)}U | ${reason}`)
  await closePosition(position.symbol, position.side)
  logTrade(position.side, price, position.quantity, pnl)
  tradeHistory.push({ symbol: position.symbol, side: position.side, entryPrice: position.entryPrice, exitPrice: price, pnl, reason })
  if (tradeHistory.length > 20) tradeHistory.shift()  // 保留最近 20 条
  // 亏损平仓后冷静 3 个 tick（9 分钟），防止追涨杀跌
  if (pnl < 0) cooldownUntil = Date.now() + 3 * 180000
  const bal = await getContractBalance()
  notifyClose(position.symbol, price, pnl, reason, bal, dailyPnL)
  position = null
  savePosition()
}

async function checkMechanicalExit() {
  if (!position) return false
  try {
    const candles = await getCandles(position.symbol, "5m", 3)
    const m = { price: candles[candles.length-1]?.close, high: candles[candles.length-1]?.high, low: candles[candles.length-1]?.low }
    if (!m.price) return false
    if (position.side === "long") {
      if (m.low <= position.stopPrice) { await executeClose("硬止损"); return true }
      if (m.high >= position.tpPrice) { await executeClose("硬止盈"); return true }
    } else {
      if (m.high >= position.stopPrice) { await executeClose("硬止损"); return true }
      if (m.low <= position.tpPrice) { await executeClose("硬止盈"); return true }
    }
    const unrealized = position.side === "long" ? (m.price - position.entryPrice) * position.quantity : (position.entryPrice - m.price) * position.quantity
    if (unrealized <= -8) { await executeClose("单笔止损8U"); return true }
  } catch (e) {}
  return false
}

async function tick() {
  if (busy) {
    // 超过5分钟强制重置，防止死锁
    if (Date.now() - busySince > 300000) {
      console.log("[tick] 超时强制重置 busy")
      busy = false
    } else return
  }
  busy = true
  busySince = Date.now()
  try {
    const today = new Date().toDateString()
    if (today !== dailyDate) { dailyPnL = 0; dailyDate = today }
    if (dailyPnL <= -MAX_DAILY_LOSS) { console.log(`日亏损≥${MAX_DAILY_LOSS} 停机`); notifyAlert(`日亏损 ${dailyPnL.toFixed(2)}U ≥ ${MAX_DAILY_LOSS}U，已停机`); process.exit(0) }

    if (position) {
      if (await checkMechanicalExit()) { busy = false; return }
    }

    const balance = await getContractBalance()
    let posForAI = null
    if (position) {
      try { const c = await getCandles(position.symbol, "5m", 1); posForAI = { ...position, markPrice: c[0]?.close || position.entryPrice } } catch (e) {}
    }

    const d = await aiDecision(COINS, posForAI, { balance, dailyPnL }, tradeHistory)
    const now = new Date().toLocaleTimeString()

    if (d.action === "ENTRY" && !position && d.direction && d.symbol) {
      if (Date.now() < cooldownUntil) {
        console.log(`  ⏸ 冷静期，跳过 ${d.direction} ${d.symbol?.split("-")[0]}，剩余 ${Math.ceil((cooldownUntil - Date.now()) / 60000)} 分钟`)
      } else {
        await executeEntry(d)
      }
    } else if (d.action === "ADJUST" && position) {
      if (d.stopLoss) {
        const valid = (position.side === "long" && d.stopLoss > position.stopPrice) || (position.side === "short" && d.stopLoss < position.stopPrice)
        if (valid) { console.log(`  ↕ 止损 ${position.stopPrice} → ${d.stopLoss} | ${d.reason}`); position.stopPrice = d.stopLoss; savePosition() }
      }
      if (d.takeProfit) {
        const valid = (position.side === "long" && d.takeProfit < position.tpPrice) || (position.side === "short" && d.takeProfit > position.tpPrice)
        if (valid) { console.log(`  ↕ 止盈 ${position.tpPrice} → ${d.takeProfit} | ${d.reason}`); position.tpPrice = d.takeProfit; savePosition() }
      }
    } else if (d.action === "CLOSE" && position) {
      await executeClose(d.reason)
    }

    if (position && posForAI) {
      const pnlPct = position.side === "long" ? ((posForAI.markPrice - position.entryPrice)/position.entryPrice*100) : ((position.entryPrice - posForAI.markPrice)/position.entryPrice*100)
      console.log(`[${now}] ${position.symbol.split("-")[0]} ${position.side} | ${posForAI.markPrice} | ${pnlPct>=0?"+":""}${pnlPct.toFixed(1)}% | ${d.marketAnalysis||""}`)
    }

  } catch (e) {
    console.error(`[${new Date().toLocaleTimeString()}] 错误: ${e.message}`)
  }
  busy = false
}

async function main() {
  for (const sym of COINS) { try { await setLeverage(sym, LEVERAGE) } catch (e) {} }
  loadPosition() // 恢复崩溃前的持仓
  console.log("开始监控...\n")
  setInterval(() => { tick().catch(() => {}) }, 180000)
  tick().catch(() => {})
  process.on("SIGINT", async () => { if (position) await executeClose("系统关闭").catch(()=>{}); closeDb(); console.log(`\n最终: ${dailyPnL.toFixed(2)}U | ${getStats().tradeCount}笔`); process.exit(0) })
  process.on("SIGTERM", async () => { if (position) await executeClose("系统关闭").catch(()=>{}); closeDb(); console.log(`\n最终: ${dailyPnL.toFixed(2)}U | ${getStats().tradeCount}笔`); process.exit(0) })
}

process.on("uncaughtException", e => { console.error("CRASH:", e.message) })
process.on("unhandledRejection", e => { console.error("UNHANDLED:", e?.message) })
main().catch(e => { console.error("FATAL:", e.message); process.exit(1) })
