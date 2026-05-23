import {
  SYMBOL, WATCHLIST, LEVERAGE, MARGIN_PCT, CANDLE_BAR, CANDLE_LIMIT,
  TICK_INTERVAL_MS, MAX_DAILY_LOSS, MAX_SINGLE_LOSS_PCT, DRY_RUN, MIN_PRICE,
  CONSECUTIVE_LOSS_COOLDOWN, LOSS_COOLDOWN_MS,
  AI_ENABLED, AI_GUARD_INTERVAL_MS, AI_MIN_CONFIDENCE,
  STOP_ATR_MULT, TAKE_PROFIT_RR, MIN_STOP_PCT, TAKER_FEE,
} from "./config.js"
import { getCandles, setLeverage, getContractBalance, getPositions, placeMarketOrder, closePosition, updateSimBalance } from "./okx-client.js"
import { computeAll, calcATR } from "./indicators.js"
import { getRuleSignal, checkTrendReversal } from "./ai-signal.js"
import { logTrade, closeDb, getStats } from "./db.js"

// ---- 多仓并发参数 ----
const MAX_POSITIONS = 3           // 最大同时持仓数
const MAX_HOLD_MS = 4 * 3600000   // 最长持仓 4 小时，超时平仓

// ---- ATR 波动率过滤器 ----
const MIN_ATR_PCT = 0.0015
function checkVolatility(candles) {
  if (candles.length < 20) return false
  const atrArr = calcATR(candles, 14)
  const atr = atrArr[atrArr.length - 1]
  const price = candles[candles.length - 1].close
  return (atr / price) >= MIN_ATR_PCT
}

// ---- 状态 ----
const positions = new Map()       // symbol → position
let dailyPnL = 0
let dailyDate = new Date().toDateString()
let running = true
let tickCount = 0
let lastAiGuard = 0
let aiErrors = 0
let isProcessing = false
let cooldownUntil = 0
const EXIT_COOLDOWN_MS = 120000
let consecutiveLosses = 0
let lossCooldownUntil = 0

console.log("╔══════════════════════════════════╗")
console.log("║  趋势交易机器人 v6.0             ║")
console.log("║  多仓并发 + 超时平仓 + AI守门   ║")
console.log("╚══════════════════════════════════╝")
console.log(DRY_RUN ? "[模拟]" : "[实盘]")
console.log(`扫描: ${WATCHLIST.join(", ")} | 最大持仓: ${MAX_POSITIONS} | 最长持有: ${MAX_HOLD_MS/3600000}h`)
console.log(`主框架: 5mK线 | 止损: ${(MIN_STOP_PCT*100).toFixed(1)}% | 风报: 1:${TAKE_PROFIT_RR} | ATR≥${(MIN_ATR_PCT*100).toFixed(2)}%`)
console.log("")

// ---- 主函数 ----
async function main() {
  try { await setLeverage(SYMBOL, LEVERAGE) } catch (e) {
    console.error("设置杠杆失败:", e.message); process.exit(1)
  }

  console.log("开始监控...\n")
  const timer = setInterval(() => tick(), TICK_INTERVAL_MS)
  tick()

  const shutdown = () => {
    clearInterval(timer); running = false; closeDb()
    console.log(`\n===== 最终统计 =====`)
    console.log(`当日盈亏: ${dailyPnL.toFixed(2)} USDT`)
    const stats = getStats()
    console.log(`累计交易: ${stats.tradeCount} 次, 盈亏: ${stats.totalProfit.toFixed(2)} USDT`)
    process.exit(0)
  }
  process.on("SIGINT", shutdown)
  process.on("SIGTERM", shutdown)
}

// ---- 多币种扫描（并发拉取，排除已持仓 + 高价币） ----
async function scanAllCoins() {
  const balance = await getContractBalance()
  const candidates = WATCHLIST.filter(c => {
    if (positions.has(c)) return false
    // 检查最小合约量是否超出账户承受范围
    // minContract * price 不应超过 balance * LEVERAGE * MARGIN_PCT * 1.2
    return true  // 先拉数据，有了价格再在回调里过滤
  })
  const settled = await Promise.allSettled(candidates.map(async (coin) => {
    const candles = await getCandles(coin, CANDLE_BAR, CANDLE_LIMIT)
    return { coin, candles }
  }))

  const results = []
  for (const r of settled) {
    if (r.status === "rejected") {
      if (tickCount <= 3) console.error(`  [${time()}] 数据拉取失败: ${r.reason?.message || r.reason}`)
      continue
    }
    const { coin, candles } = r.value
    try {
      if (!checkVolatility(candles)) continue
      const m = computeAll(candles)

      // 跳过最小合约量超出账户承载力的高价币（BTC/ETH 等）
      const minContractNotional = 0.1 * m.price
      const maxSafeNotional = balance * MARGIN_PCT * LEVERAGE * 1.5
      if (minContractNotional > maxSafeNotional) {
        if (tickCount <= 3) console.log(`  [${time()}] ${coin.split("-")[0]} 单价过高，最小合约 $${minContractNotional.toFixed(0)} > 安全上限 $${maxSafeNotional.toFixed(0)}，跳过`)
        continue
      }

      // 跳过单价过低的币（PEPE 等）
      if (m.price < MIN_PRICE) {
        if (tickCount <= 3) console.log(`  [${time()}] ${coin.split("-")[0]} 单价 $${m.price} < 最低 $${MIN_PRICE}，跳过`)
        continue
      }

      const decision = getRuleSignal(m)
      results.push({
        coin: coin.split("-")[0],
        symbol: coin,
        price: m.price,
        rsi: m.rsi,
        trend: m.trend,
        score: decision.confidence * (decision.action === "LONG" ? 1 : decision.action === "SHORT" ? -1 : 0),
        decision,
        marketData: m,
      })
    } catch (e) {}
  }
  results.sort((a, b) => Math.abs(b.score) - Math.abs(a.score))
  return results
}

// ---- 主 tick ----
async function tick() {
  if (!running || isProcessing) return
  isProcessing = true
  tickCount++

  try {
    const today = new Date().toDateString()
    if (today !== dailyDate) { dailyPnL = 0; dailyDate = today; aiErrors = 0; consecutiveLosses = 0; lossCooldownUntil = 0 }

    if (dailyPnL <= -MAX_DAILY_LOSS) {
      console.log(`日亏损 ${dailyPnL.toFixed(2)} ≥ ${MAX_DAILY_LOSS}，今日停机`)
      running = false; await emergencyClose(); return
    }

    // 管理所有现有持仓
    if (positions.size > 0) {
      for (const [symbol, pos] of positions) {
        try {
          const candles = await getCandles(symbol, CANDLE_BAR, CANDLE_LIMIT)
          const m = computeAll(candles)
          await managePosition(symbol, pos, m)
        } catch (e) {
          // 单币种数据拉取失败不阻塞其他持仓
        }
      }
    }

    // 如果已满仓，跳过扫描
    if (positions.size >= MAX_POSITIONS) {
      isProcessing = false
      return
    }

    // 开仓冷却
    if (Date.now() < cooldownUntil) {
      isProcessing = false
      return
    }

    // 连续亏损冷却
    if (Date.now() < lossCooldownUntil) {
      if (tickCount % 5 === 0) {
        const remainMin = Math.ceil((lossCooldownUntil - Date.now()) / 60000)
        console.log(`[${time()}] 连续亏损冷却中，剩余 ${remainMin} 分钟`)
      }
      isProcessing = false
      return
    }

    // 扫描新机会
    const scanResults = await scanAllCoins()

    if (tickCount % 3 === 0 || tickCount <= 2) {
      const activeCoins = Array.from(positions.keys()).map(s => s.split("-")[0])
      const filtered = WATCHLIST.map(s => s.split("-")[0]).filter(c => !scanResults.find(r => r.coin === c) && !activeCoins.includes(c))
      const top = scanResults.slice(0, 3)
        .map(r => `${r.coin}:${fmtPrice(r.price)} RSI${r.rsi?.toFixed(0)} ${r.decision.action}(${r.decision.confidence}%)`)
        .join(" | ")
      const filterMsg = filtered.length > 0 ? ` | ⏸${filtered.join(",")}(低波动/已持仓)` : ""
      console.log(`[${time()}] 持仓${positions.size}/${MAX_POSITIONS} | ${top || "无新信号"}${filterMsg}`)
    }

    const best = scanResults.find(r => r.decision.action !== "WAIT" && r.decision.confidence >= 30)
    if (!best) { isProcessing = false; return }

    console.log(`[${time()}] 选中 ${best.coin} | ${best.decision.action} 置信:${best.decision.confidence}% | ${best.decision.reason}`)
    await enterPosition(best.symbol, best.marketData, best.decision)

  } catch (e) {
    console.error(`[${time()}] 错误:`, e.message)
  }
  isProcessing = false
}

// ---- 持仓管理 ----
async function managePosition(symbol, pos, m) {
  const now = Date.now()

  // 超时平仓
  if (now - pos.timestamp > MAX_HOLD_MS) {
    const hours = ((now - pos.timestamp) / 3600000).toFixed(1)
    await exitPosition(symbol, pos, m.price, `超时平仓(${hours}h)`)
    return
  }

  const atrStop = m.atr * STOP_ATR_MULT
  const pctStop = m.price * MIN_STOP_PCT
  const stopDist = Math.max(atrStop, pctStop)
  let hitStop = false, hitTP = false

  if (pos.side === "long") {
    if (m.low <= pos.stopPrice) hitStop = true
    if (m.high >= pos.tpPrice) hitTP = true
    const r = m.price - pos.entryPrice
    if (r >= stopDist * 2) {
      pos.stopPrice = Math.max(pos.stopPrice, pos.entryPrice + stopDist)
    } else if (r >= stopDist) {
      pos.stopPrice = Math.max(pos.stopPrice, pos.entryPrice)
    }
  } else {
    if (m.high >= pos.stopPrice) hitStop = true
    if (m.low <= pos.tpPrice) hitTP = true
    const r = pos.entryPrice - m.price
    if (r >= stopDist * 2) {
      pos.stopPrice = Math.min(pos.stopPrice, pos.entryPrice - stopDist)
    } else if (r >= stopDist) {
      pos.stopPrice = Math.min(pos.stopPrice, pos.entryPrice)
    }
  }

  const unrealizedPnl = pos.side === "long"
    ? (m.price - pos.entryPrice) * pos.quantity
    : (pos.entryPrice - m.price) * pos.quantity

  if (hitStop) { await exitPosition(symbol, pos, m.price, "止损"); return }
  if (hitTP) { await exitPosition(symbol, pos, m.price, "止盈"); return }
  const maxSingleLoss = pos.usedMargin * MAX_SINGLE_LOSS_PCT
  if (unrealizedPnl <= -maxSingleLoss) {
    console.log(`[${time()}] ${symbol.split("-")[0]} 单笔亏损 ${unrealizedPnl.toFixed(2)} ≥ ${maxSingleLoss.toFixed(2)} (保证金 ${pos.usedMargin.toFixed(0)}U × ${(MAX_SINGLE_LOSS_PCT*100).toFixed(0)}%)，强制平仓`)
    await exitPosition(symbol, pos, m.price, "单笔止损"); return
  }

  if (tickCount % 4 === 0) {
    const pct = (unrealizedPnl / (pos.quantity * pos.entryPrice / LEVERAGE) * 100).toFixed(1)
    console.log(`[${time()}] ${symbol.split("-")[0]} ${pos.side} | 入:${fmtPrice(pos.entryPrice)} 现:${fmtPrice(m.price)} | ${pct}%`)
  }
}

// ---- 开仓 ----
async function enterPosition(symbol, m, decision) {
  const balance = await getContractBalance()
  const share = Math.min(MARGIN_PCT, 1 / (positions.size + 1))
  const usedMargin = balance * share
  const posValue = usedMargin * LEVERAGE
  const qty = Math.max(0.1, parseFloat((posValue / m.price).toFixed(1)))
  const atrStop = m.atr * STOP_ATR_MULT
  const pctStop = m.price * MIN_STOP_PCT
  const stopDist = Math.max(atrStop, pctStop)
  const priceDecimals = m.price < 0.0001 ? 8 : m.price < 1 ? 6 : 4
  const stops = {
    stopLoss: decision.action === "LONG"
      ? parseFloat((m.price - stopDist).toFixed(priceDecimals))
      : parseFloat((m.price + stopDist).toFixed(priceDecimals)),
    takeProfit: decision.action === "LONG"
      ? parseFloat((m.price + stopDist * TAKE_PROFIT_RR).toFixed(priceDecimals))
      : parseFloat((m.price - stopDist * TAKE_PROFIT_RR).toFixed(priceDecimals)),
  }

  const notional = qty * m.price
  const entryFee = notional * TAKER_FEE

  const coin = symbol.split("-")[0]
  console.log(`  开${decision.action} ${qty} ${coin} @ ${fmtPrice(m.price)} | 保证金 ${usedMargin.toFixed(1)}U | 手续费 ${entryFee.toFixed(2)}U | 止:${fmtPrice(stops.stopLoss)} 盈:${fmtPrice(stops.takeProfit)}`)

  await placeMarketOrder(symbol, decision.action === "LONG" ? "buy" : "sell", decision.action, qty, m.price)

  positions.set(symbol, {
    side: decision.action.toLowerCase(),
    entryPrice: m.price,
    quantity: qty,
    stopPrice: stops.stopLoss,
    tpPrice: stops.takeProfit,
    timestamp: Date.now(),
    notional,
    entryFee,
    usedMargin,  // 用于动态单笔止损计算
  })
}

// ---- 平仓 ----
async function exitPosition(symbol, pos, exitPrice, reason) {
  const coin = symbol.split("-")[0]
  console.log(`[${time()}] 平${coin}: ${reason} | 价:${fmtPrice(exitPrice)}`)
  await closePosition(symbol, pos.side)

  const grossPnl = pos.side === "long"
    ? (exitPrice - pos.entryPrice) * pos.quantity
    : (pos.entryPrice - exitPrice) * pos.quantity
  const exitNotional = pos.quantity * exitPrice
  const exitFee = exitNotional * TAKER_FEE
  const totalFee = (pos.entryFee || 0) + exitFee
  const netPnl = grossPnl - totalFee

  dailyPnL += netPnl
  updateSimBalance(netPnl)

  const isAiExit = reason.includes("AI趋势反转")
  const coolMs = isAiExit ? EXIT_COOLDOWN_MS * 2 : EXIT_COOLDOWN_MS
  cooldownUntil = Date.now() + coolMs

  // 连续亏损追踪
  if (netPnl < 0) {
    consecutiveLosses++
    if (consecutiveLosses >= CONSECUTIVE_LOSS_COOLDOWN) {
      lossCooldownUntil = Date.now() + LOSS_COOLDOWN_MS
      console.log(`  ⚠ 连续亏损 ${consecutiveLosses} 次！冷却 ${LOSS_COOLDOWN_MS / 3600000} 小时`)
    }
  } else {
    consecutiveLosses = 0
  }

  console.log(`  毛利: ${grossPnl.toFixed(2)} | 手续费: ${totalFee.toFixed(2)} | 净利: ${netPnl.toFixed(2)} USDT | 余额: ${(await getContractBalance()).toFixed(1)} | 日累计: ${dailyPnL.toFixed(2)} | 持仓${positions.size - 1}/${MAX_POSITIONS}`)
  logTrade(pos.side, exitPrice, pos.quantity, netPnl, totalFee)
  positions.delete(symbol)
}

async function emergencyClose() {
  for (const [symbol, pos] of positions) {
    try {
      const candles = await getCandles(symbol, CANDLE_BAR, 3)
      const price = candles[candles.length - 1]?.close || 0
      await exitPosition(symbol, pos, price, "日亏损停机")
    } catch (e) {}
  }
}

function time() { return new Date().toLocaleTimeString() }
function fmtPrice(p) { return p < 0.0001 ? p.toFixed(8) : p < 0.01 ? p.toFixed(6) : p < 1 ? p.toFixed(4) : p.toFixed(2) }

main().catch(e => { console.error("FATAL:", e.message); process.exit(1) })
