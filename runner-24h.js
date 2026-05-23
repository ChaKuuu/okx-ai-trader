// 24小时自动交易系统 —— AI选币 + 环境检测 + 策略切换
import { WATCHLIST, CANDLE_BAR, CANDLE_LIMIT, LEVERAGE, MARGIN_PCT, MAX_DAILY_LOSS, MAX_SINGLE_LOSS, AI_ENABLED, AI_GUARD_INTERVAL_MS, STOP_ATR_MULT, TAKE_PROFIT_RR, MIN_STOP_PCT } from "./config.js"
import { detectRegime, REGIME } from "./regime-detector.js"
import { getCandles, setLeverage, getContractBalance, placeMarketOrder, closePosition, updateSimBalance } from "./okx-client.js"
import { computeAll } from "./indicators.js"
import { getRuleSignal } from "./ai-signal.js"
import { aiManagePosition } from "./position-manager.js"
import { initGrid, tick as gridTick, stop as gridStop, getSummary, setGridSymbol } from "./grid-engine.js"
import { logTrade, closeDb, getStats } from "./db.js"
import { selectBestCoins } from "./coin-selector.js"

// 状态
let trendPos = null, trendSym = null, lastAiGuard = 0, trendCooldown = 0, tickBusy = false
let dailyPnL = 0, dailyDate = new Date().toDateString()
let gridActive = false, gridSymbol = null
let activeMode = "init"
let bestTrendCoin = WATCHLIST[0], bestGridCoin = WATCHLIST[0]

console.log("╔══════════════════════════════════╗")
console.log("║  24H 自适应交易系统 v2.0        ║")
console.log("║  AI选币 + 环境检测 + 策略切换  ║")
console.log("╚══════════════════════════════════╝")
console.log(`币种: ${WATCHLIST.map(s=>s.split("-")[0]).join(", ")}`)
console.log("")

async function updateRegime() {
  const regimes = {}
  for (const sym of WATCHLIST) {
    try { regimes[sym] = await detectRegime(sym) } catch (e) {}
  }
  return regimes
}

async function regimeLoop() {
  try {
    const regimes = await updateRegime()

    // AI 选币（每 6 次环境检测跑一次，即 30 分钟）
    if (!regimeLoop._count) regimeLoop._count = 0
    regimeLoop._count++
    if (regimeLoop._count % 6 === 0) {
      try {
        const pick = await selectBestCoins(WATCHLIST)
        bestTrendCoin = pick.bestTrend
        if (pick.bestGrid !== gridSymbol) {
          console.log(`  [AI选币] 趋势:${bestTrendCoin.split("-")[0]} 网格:${pick.bestGrid.split("-")[0]} ${pick.reason||""}`)
          if (gridActive) {
            console.log(`  [网格] 切换币种 ${gridSymbol?.split("-")[0]} → ${pick.bestGrid.split("-")[0]}`)
            gridStop()
            gridSymbol = pick.bestGrid
            setGridSymbol(gridSymbol)
            await initGrid()
          } else {
            gridSymbol = pick.bestGrid
          }
        }
      } catch (e) { console.error(`[AI选币] ${e.message}`) }
    }

    // 环境摘要
    const lines = [], trends = [], ranges = []
    for (const [sym, r] of Object.entries(regimes)) {
      const icon = r.regime === REGIME.TREND ? "📈" : r.regime === REGIME.RANGE ? "📊" : "💤"
      lines.push(`${icon}${sym.split("-")[0]}`)
      if (r.regime === REGIME.TREND) trends.push(sym)
      if (r.regime === REGIME.RANGE) ranges.push(sym)
    }

    const desiredMode = trends.length > 0 ? "trend" : ranges.length > 0 ? "grid" : "idle"
    if (!regimeLoop._votes) regimeLoop._votes = {}
    if (!regimeLoop._votes[desiredMode]) regimeLoop._votes[desiredMode] = 0
    regimeLoop._votes[desiredMode]++
    for (const k of Object.keys(regimeLoop._votes)) { if (k !== desiredMode) regimeLoop._votes[k] = 0 }

    const oldMode = activeMode
    if (regimeLoop._votes[desiredMode] >= 2 && desiredMode !== activeMode) {
      activeMode = desiredMode
      if (activeMode === "grid" && !gridActive) {
        // AI 选的网格币种
        if (!gridSymbol) gridSymbol = bestGridCoin
        console.log(`  ▶ 启动网格: ${gridSymbol.split("-")[0]}`)
        await initGrid()
        gridActive = true
      }
      if (oldMode === "grid" && activeMode !== "grid") {
        console.log(`  ⏸ 退出网格`)
        gridStop(); gridActive = false
      }
    }

    console.log(`[环境] ${lines.join(" ")} | 模式:${activeMode} | 趋势候选:${trends.length} 震荡:${ranges.length}`)
    return { regimes, trends, ranges }
  } catch (e) {
    console.error(`[环境] ${e.message}`)
    return { regimes: {}, trends: [], ranges: [] }
  }
}

async function trendScan() {
  let best = null
  // 优先扫 AI 选的最佳趋势币种，再扫其他趋势币种（排除 BTC/ETH：合约太大，小账户装不下）
  const smallCoins = WATCHLIST.filter(s => !s.includes("BTC") && !s.includes("ETH"))
  const scanOrder = [bestTrendCoin, ...smallCoins.filter(s => s !== bestTrendCoin)]
  for (const sym of scanOrder) {
    try {
      const candles = await getCandles(sym, CANDLE_BAR, CANDLE_LIMIT)
      const m = computeAll(candles)
      const d = getRuleSignal(m)
      if (d.action !== "WAIT" && d.confidence >= 40) {
        if (!best || d.confidence > best.score) {
          best = { symbol: sym, coin: sym.split("-")[0], price: m.price, decision: d, marketData: m, score: d.confidence }
        }
      }
    } catch (e) {}
  }
  return best
}

async function trendManagePos(m) {
  const stopDist = Math.max(m.atr * STOP_ATR_MULT, m.price * MIN_STOP_PCT)
  let hit = false
  if (trendPos.side === "long") {
    if (m.low <= trendPos.stopPrice) hit = true
    if (m.high >= trendPos.tpPrice) { await trendExit(m.price, "止盈"); return }
    const r = m.price - trendPos.entryPrice
    if (r >= stopDist * 2) trendPos.stopPrice = Math.max(trendPos.stopPrice, trendPos.entryPrice + stopDist)
    else if (r >= stopDist) trendPos.stopPrice = Math.max(trendPos.stopPrice, trendPos.entryPrice)
  } else {
    if (m.high >= trendPos.stopPrice) hit = true
    if (m.low <= trendPos.tpPrice) { await trendExit(m.price, "止盈"); return }
    const r = trendPos.entryPrice - m.price
    if (r >= stopDist * 2) trendPos.stopPrice = Math.min(trendPos.stopPrice, trendPos.entryPrice - stopDist)
    else if (r >= stopDist) trendPos.stopPrice = Math.min(trendPos.stopPrice, trendPos.entryPrice)
  }
  if (hit) { await trendExit(m.price, "止损"); return }
  const unrealized = trendPos.side === "long" ? (m.price - trendPos.entryPrice) * trendPos.quantity : (trendPos.entryPrice - m.price) * trendPos.quantity
  if (unrealized <= -MAX_SINGLE_LOSS) { await trendExit(m.price, "单笔止损"); return }

  // 状态日志
  if (!trendManagePos._lastLog || Date.now() - trendManagePos._lastLog > 120000) {
    const pct = (unrealized / (trendPos.quantity * trendPos.entryPrice / LEVERAGE) * 100).toFixed(1)
    console.log(`[${new Date().toLocaleTimeString()}] ${trendSym.split("-")[0]} ${trendPos.side} | 入:${fmtP(trendPos.entryPrice)} 现:${fmtP(m.price)} | ${pct}%`)
    trendManagePos._lastLog = Date.now()
  }
}

async function trendEnter(m, d) {
  const bal = await getContractBalance()
  const posPct = (d.position_pct || MARGIN_PCT * 100) / 100
  const margin = bal * posPct
  const posVal = margin * LEVERAGE
  const qty = Math.max(0.1, parseFloat((posVal / m.price).toFixed(1)))
  const stopDist = Math.max(m.atr * STOP_ATR_MULT, m.price * MIN_STOP_PCT)
  const sl = d.action === "LONG" ? parseFloat((m.price - stopDist).toFixed(4)) : parseFloat((m.price + stopDist).toFixed(4))
  const tp = d.action === "LONG" ? parseFloat((m.price + stopDist * TAKE_PROFIT_RR).toFixed(4)) : parseFloat((m.price - stopDist * TAKE_PROFIT_RR).toFixed(4))
  console.log(`  开${d.action} ${qty} ${trendSym.split("-")[0]} @ ${fmtP(m.price)} | 保证金 ${margin.toFixed(1)}U | 止:${fmtP(sl)} 盈:${fmtP(tp)}`)
  await placeMarketOrder(trendSym, d.action === "LONG" ? "buy" : "sell", d.action, qty, m.price)
  trendPos = { side: d.action.toLowerCase(), entryPrice: m.price, quantity: qty, stopPrice: sl, tpPrice: tp, timestamp: Date.now() }
}

async function trendExit(px, reason) {
  console.log(`[趋势] 平${trendSym.split("-")[0]}: ${reason} | 价:${fmtP(px)}`)
  await closePosition(trendSym, trendPos.side)
  const pnl = trendPos.side === "long" ? (px - trendPos.entryPrice) * trendPos.quantity : (trendPos.entryPrice - px) * trendPos.quantity
  dailyPnL += pnl; updateSimBalance(pnl); trendCooldown = Date.now() + 120000
  console.log(`  盈亏: ${pnl.toFixed(2)} USDT | 日累计: ${dailyPnL.toFixed(2)}`)
  logTrade(trendPos.side, px, trendPos.quantity, pnl)
  trendPos = null; trendSym = null
}

function fmtP(p) { return p < 0.01 ? p.toFixed(6) : p < 1 ? p.toFixed(4) : p.toFixed(2) }

async function main() {
  for (const sym of WATCHLIST) { try { await setLeverage(sym, LEVERAGE) } catch (e) {} }

  // AI 初始选币
  try {
    const pick = await selectBestCoins(WATCHLIST)
    bestTrendCoin = pick.bestTrend
    gridSymbol = pick.bestGrid
    console.log(`[AI选币] 趋势:${bestTrendCoin.split("-")[0]} 网格:${gridSymbol.split("-")[0]} ${pick.reason||""}`)
  } catch (e) {}

  // 初始化网格（AI 选的币种，BTC/ETH 除外）
  if (gridSymbol.includes("BTC") || gridSymbol.includes("ETH")) {
    gridSymbol = WATCHLIST.find(s => s.includes("SOL") || s.includes("RENDER")) || WATCHLIST[2]
  }
  setGridSymbol(gridSymbol)
  try { await initGrid(); gridActive = true } catch (e) { console.error(`[网格] 初始化失败: ${e.message}`) }
  let regimes = {}

  setInterval(async () => {
    const result = await regimeLoop()
    regimes = result.regimes
  }, 300000)

  const first = await regimeLoop()
  regimes = first.regimes

  setInterval(async () => {
    if (tickBusy) return  // 上一轮未完成，跳过
    tickBusy = true
    try {
      const today = new Date().toDateString()
      if (today !== dailyDate) { dailyPnL = 0; dailyDate = today }
      if (dailyPnL <= -MAX_DAILY_LOSS) { console.log(`日亏损≥${MAX_DAILY_LOSS} 停机`); gridStop(); closeDb(); process.exit(0) }

      if (trendPos) {
      try {
        const candles = await getCandles(trendSym, CANDLE_BAR, CANDLE_LIMIT)
        const m = computeAll(candles)
        if (AI_ENABLED && Date.now() - lastAiGuard > AI_GUARD_INTERVAL_MS) {
          lastAiGuard = Date.now()
          try {
            const result = await aiManagePosition(trendSym, { ...trendPos, markPrice: m.price })
            if (result.action === "CLOSE") {
              console.log(`  [AI管家] 平仓: ${result.reason}`)
              await trendExit(m.price, `AI: ${result.reason}`)
              return
            }
            if (result.action === "ADJUST") {
              if (result.newStop) {
                console.log(`  [AI管家] 调整止损 ${fmtP(trendPos.stopPrice)} → ${fmtP(result.newStop)}: ${result.reason}`)
                trendPos.stopPrice = result.newStop
              }
              if (result.newTp) {
                console.log(`  [AI管家] 调整止盈 ${fmtP(trendPos.tpPrice)} → ${fmtP(result.newTp)}: ${result.reason}`)
                trendPos.tpPrice = result.newTp
              }
            }
          } catch (e) {}
        }
        await trendManagePos(m)
      } catch (e) {}
      return
    }

    if (Date.now() < trendCooldown) return

    if (activeMode === "trend") {
      const best = await trendScan()
      if (best) {
        console.log(`[趋势] 选中 ${best.coin} | ${best.decision.action} 置信:${best.decision.confidence}% | ${best.decision.reason}`)
        trendSym = best.symbol
        await trendEnter(best.marketData, best.decision)
      }
    }

    if (activeMode === "grid" && gridActive) {
      try { await gridTick() } catch (e) { console.error(`[网格] ${e.message}`) }
    }
    } finally { tickBusy = false }
  }, 30000)

  const shutdown = async () => {
    // 先平掉所有持仓
    if (trendPos) {
      try {
        const candles = await getCandles(trendSym, CANDLE_BAR, 3)
        const price = candles[candles.length - 1]?.close || 0
        await trendExit(price, "系统关闭")
      } catch (e) {}
    }
    gridStop(); closeDb()
    const stats = getStats(); const gs = getSummary()
    console.log(`\n===== 最终 =====`)
    console.log(`趋势: ${dailyPnL.toFixed(2)}U | 网格: ${gs.totalProfit.toFixed(2)}U | 合计: ${(dailyPnL+gs.totalProfit).toFixed(2)}U | ${stats.tradeCount}笔`)
    process.exit(0)
  }
  process.on("SIGINT", shutdown)
  process.on("SIGTERM", shutdown)
}

main().catch(e => { console.error("FATAL:", e.message); process.exit(1) })
