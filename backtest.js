// 回测引擎——用历史 K 线验证策略
import { getCandles } from "./okx-client.js"
import { computeAll, calcEMA, calcATR } from "./indicators.js"
import { getRuleSignal } from "./ai-signal.js"
import { LEVERAGE, MARGIN_PCT, STOP_ATR_MULT, MIN_STOP_PCT, TAKE_PROFIT_RR, MAX_SINGLE_LOSS } from "./config.js"

const SYMBOLS = ["SOL-USDT-SWAP", "DOGE-USDT-SWAP", "SUI-USDT-SWAP", "WIF-USDT-SWAP", "RENDER-USDT-SWAP"]
const INITIAL_BALANCE = 100

export function run(symbol, candles) {
  let balance = INITIAL_BALANCE
  let position = null
  const trades = []

  // 需要足够历史数据计算指标
  const minBars = 30
  if (candles.length < minBars) {
    console.log(`  ⚠️ 数据不足 (${candles.length} 根)`)
    return null
  }

  for (let i = minBars; i < candles.length; i++) {
    const slice = candles.slice(0, i + 1)
    const m = computeAll(slice)
    const bar = candles[i]

    if (position) {
      // ---- 持仓管理（纯机械） ----
      const unrealizedPnl = position.side === "long"
        ? (bar.close - position.entryPrice) * position.quantity
        : (position.entryPrice - bar.close) * position.quantity

      let exitReason = null

      // 硬止损
      if (position.side === "long" && bar.low <= position.stopPrice) {
        exitReason = "止损"
      } else if (position.side === "short" && bar.high >= position.stopPrice) {
        exitReason = "止损"
      }
      // 硬止盈
      else if (position.side === "long" && bar.high >= position.tpPrice) {
        exitReason = "止盈"
      } else if (position.side === "short" && bar.low <= position.tpPrice) {
        exitReason = "止盈"
      }
      // 单笔亏损限制
      else if (unrealizedPnl <= -MAX_SINGLE_LOSS) {
        exitReason = "单笔止损"
      }

      if (exitReason) {
        const exitPrice = exitReason === "止损" ? position.stopPrice
          : exitReason === "止盈" ? position.tpPrice
          : bar.close
        const pnl = position.side === "long"
          ? (exitPrice - position.entryPrice) * position.quantity
          : (position.entryPrice - exitPrice) * position.quantity
        const fee = position.entryPrice * position.quantity * 0.001 // 0.1% 双边
        const netPnl = pnl - fee
        balance += netPnl
        trades.push({
          time: new Date(bar.ts).toISOString(),
          side: position.side,
          entry: position.entryPrice,
          exit: exitPrice,
          quantity: position.quantity,
          pnl: netPnl,
          reason: exitReason,
          holdBars: i - position.entryBar,
        })
        position = null
        continue
      }

      // 移动止损
      const atrStop = m.atr * STOP_ATR_MULT
      const pctStop = bar.close * MIN_STOP_PCT
      const stopDist = Math.max(atrStop, pctStop)
      const r = position.side === "long" ? bar.close - position.entryPrice : position.entryPrice - bar.close
      if (r >= stopDist * 2 && position.stopPrice !== position.entryPrice + stopDist) {
        position.stopPrice = position.side === "long" ? position.entryPrice + stopDist : position.entryPrice - stopDist
      } else if (r >= stopDist && position.stopPrice !== position.entryPrice) {
        position.stopPrice = position.entryPrice
      }
    } else {
      // ---- 开仓 ----
      const decision = getRuleSignal(m)
      if (decision.action === "WAIT" || decision.confidence < 30) continue

      const posPct = (decision.position_pct || MARGIN_PCT * 100) / 100
      const usedMargin = balance * posPct
      const posValue = usedMargin * LEVERAGE
      const qty = Math.max(0.1, parseFloat((posValue / bar.close).toFixed(1)))

      const atrStop = m.atr * STOP_ATR_MULT
      const pctStop = bar.close * MIN_STOP_PCT
      const stopDist = Math.max(atrStop, pctStop)

      position = {
        side: decision.action.toLowerCase(),
        entryPrice: bar.close,
        quantity: qty,
        stopPrice: decision.action === "LONG"
          ? bar.close - stopDist
          : bar.close + stopDist,
        tpPrice: decision.action === "LONG"
          ? bar.close + stopDist * TAKE_PROFIT_RR
          : bar.close - stopDist * TAKE_PROFIT_RR,
        entryBar: i,
      }
    }
  }

  // 强制平掉最后持仓
  if (position) {
    const lastBar = candles[candles.length - 1]
    const pnl = position.side === "long"
      ? (lastBar.close - position.entryPrice) * position.quantity
      : (position.entryPrice - lastBar.close) * position.quantity
    balance += pnl
    trades.push({
      time: new Date(lastBar.ts).toISOString(),
      side: position.side,
      entry: position.entryPrice,
      exit: lastBar.close,
      quantity: position.quantity,
      pnl,
      reason: "回测结束",
      holdBars: candles.length - 1 - position.entryBar,
    })
  }

  // 统计
  const wins = trades.filter(t => t.pnl > 0)
  const losses = trades.filter(t => t.pnl < 0)
  const totalPnl = trades.reduce((s, t) => s + t.pnl, 0)
  const avgWin = wins.length > 0 ? wins.reduce((s, t) => s + t.pnl, 0) / wins.length : 0
  const avgLoss = losses.length > 0 ? losses.reduce((s, t) => s + t.pnl, 0) / losses.length : 0
  const maxWin = wins.length > 0 ? Math.max(...wins.map(t => t.pnl)) : 0
  const maxLoss = losses.length > 0 ? Math.min(...losses.map(t => t.pnl)) : 0

  // 最大回撤
  let peak = INITIAL_BALANCE
  let maxDrawdown = 0
  let running = INITIAL_BALANCE
  for (const t of trades) {
    running += t.pnl
    if (running > peak) peak = running
    const dd = (peak - running) / peak * 100
    if (dd > maxDrawdown) maxDrawdown = dd
  }

  return {
    symbol,
    bars: candles.length,
    trades: trades.length,
    wins: wins.length,
    losses: losses.length,
    winRate: trades.length > 0 ? (wins.length / trades.length * 100) : 0,
    totalPnl,
    finalBalance: balance,
    returnPct: (balance / INITIAL_BALANCE - 1) * 100,
    avgWin,
    avgLoss,
    maxWin,
    maxLoss,
    profitFactor: losses.length > 0 ? Math.abs(wins.reduce((s, t) => s + t.pnl, 0) / losses.reduce((s, t) => s + t.pnl, 0)) : (wins.length > 0 ? Infinity : 0),
    maxDrawdown,
    avgHoldBars: trades.length > 0 ? trades.reduce((s, t) => s + t.holdBars, 0) / trades.length : 0,
  }
}

async function main() {
  console.log("═".repeat(60))
  console.log("  回测报告 —— 7 日 5m K 线 —— 纯机械出场")
  console.log("═".repeat(60))
  console.log()

  const allResults = []

  for (const symbol of SYMBOLS) {
    process.stdout.write(`${symbol.split("-")[0].padEnd(8)} 拉数据...`)
    try {
      const candles = await getCandles(symbol, "5m", 2016) // 7天 = 2016根5mK线
      process.stdout.write(` ${candles.length} 根 `)
      const result = run(symbol, candles)
      if (result) {
        allResults.push(result)
        console.log(`✓ ${result.trades}笔 W:${result.wins} L:${result.losses}`)
      }
    } catch (e) {
      console.log(`✗ ${e.message.slice(0, 50)}`)
    }
  }

  console.log()
  console.log("─".repeat(60))
  console.log("  汇总")
  console.log("─".repeat(60))

  // 排序
  allResults.sort((a, b) => b.totalPnl - a.totalPnl)

  for (const r of allResults) {
    const icon = r.totalPnl > 0 ? "✓" : "✗"
    console.log(`${icon} ${r.symbol.split("-")[0].padEnd(8)} ${r.trades.toString().padStart(3)}笔 `
      + `胜率${r.winRate.toFixed(0).padStart(2)}% `
      + `盈亏${r.totalPnl.toFixed(2).padStart(8)}U `
      + `PF:${r.profitFactor === Infinity ? "∞" : r.profitFactor.toFixed(2)} `
      + `回撤${r.maxDrawdown.toFixed(1).padStart(5)}% `
      + `持均${r.avgHoldBars.toFixed(0).padStart(4)}根`)
  }

  const total = {
    trades: allResults.reduce((s, r) => s + r.trades, 0),
    wins: allResults.reduce((s, r) => s + r.wins, 0),
    losses: allResults.reduce((s, r) => s + r.losses, 0),
    pnl: allResults.reduce((s, r) => s + r.totalPnl, 0),
    balance: allResults.reduce((s, r) => s + r.finalBalance, 0),
  }

  console.log("─".repeat(60))
  console.log(`合计: ${total.trades}笔 ${total.wins}赢/${total.losses}亏 `
    + `胜率${(total.wins/total.trades*100).toFixed(0)}% `
    + `盈亏${total.pnl.toFixed(2)}U `
    + `余额${total.balance.toFixed(1)}U`)

  const best = allResults[0]
  const worst = allResults[allResults.length - 1]
  console.log()
  console.log(`最佳: ${best.symbol.split("-")[0]} ${best.totalPnl.toFixed(2)}U ${best.winRate.toFixed(0)}%胜率`)
  console.log(`最差: ${worst.symbol.split("-")[0]} ${worst.totalPnl.toFixed(2)}U ${worst.winRate.toFixed(0)}%胜率`)
}

// 直接运行时执行回测，导入时不执行
const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())
if (isMain) {
  main().catch(e => { console.error(e.message); process.exit(1) })
}
