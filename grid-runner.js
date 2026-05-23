import { initGrid, tick, stop, isRunning, getSummary } from "./grid-engine.js"
import { aiGuardCheck } from "./ai-guard.js"
import { SYMBOL, GRID_RANGE_PCT } from "./config.js"
import { execSync } from "node:child_process"

console.log("╔══════════════════════════════════╗")
console.log("║  网格交易机器人 v2.1             ║")
console.log("║  机械网格 + AI 风控 + 代理自愈  ║")
console.log("╚══════════════════════════════════╝")
console.log("")

let tickInterval = null
let guardInterval = null
let gridPaused = false
let gridLow, gridHigh
let consecutiveErrors = 0
const HEAL_THRESHOLD = 20  // 连续 20 次错误 → 重启代理（20×10s≈3.3分钟）

// ---- 代理自愈 ----
function healProxy() {
  try {
    console.log(`  [代理自愈] 连续 ${consecutiveErrors} 次错误，重启 xray...`)
    execSync("taskkill /f /im xray.exe 2>nul", { timeout: 5000, windowsHide: true })
    console.log("  [代理自愈] xray 已终止，等待 v2rayN 自动重启...")
  } catch (e) {
    // taskkill may fail if xray already dead
  }
  consecutiveErrors = 0
  gridPaused = true
  // 15 秒后尝试恢复
  setTimeout(() => { gridPaused = false; console.log("  [代理自愈] 恢复网格运行") }, 15000)
}

async function main() {
  await initGrid()
  const summary = getSummary()
  gridLow = summary.gridLow
  gridHigh = summary.gridHigh

  console.log(`  AI 风控: 每 2 分钟巡检一次`)
  console.log("")

  // AI 风控——每 2 分钟
  guardInterval = setInterval(async () => {
    try {
      const result = await aiGuardCheck(SYMBOL, gridLow, gridHigh)
      const icon = result.risk === "high" ? "🔴" : result.risk === "medium" ? "🟡" : "🟢"
      console.log(`[AI守门] ${icon} ${result.reason}`)

      if (!result.safe && !gridPaused) {
        console.log(`  ⚠️ AI 建议暂停网格！原因: ${result.reason}`)
        gridPaused = true
        stop()
      } else if (result.safe && gridPaused) {
        console.log(`  ✅ AI 确认安全，恢复网格`)
        gridPaused = false
      }

      if (result.action === "widen" && result.newRangePct) {
        console.log(`  📐 AI 建议加宽网格至 ±${(result.newRangePct*100).toFixed(1)}%`)
      }
    } catch (e) {
      console.error(`  [AI守门] 巡检异常: ${e.message}`)
    }
  }, 120000)

  // 网格 tick——每 10 秒
  console.log("开始网格交易...\n")
  tickInterval = setInterval(async () => {
    if (!gridPaused) {
      try {
        await tick()
        consecutiveErrors = 0  // 成功则重置
      } catch (e) {
        consecutiveErrors++
        console.error(`[网格] tick异常(${consecutiveErrors}/${HEAL_THRESHOLD}): ${e.message}`)
        if (consecutiveErrors >= HEAL_THRESHOLD) healProxy()
      }
    }
  }, 10000)

  const shutdown = () => {
    clearInterval(tickInterval)
    clearInterval(guardInterval)
    stop()
    const s = getSummary()
    console.log(`\n===== 网格结束 =====`)
    console.log(`累计盈亏: ${s.totalProfit.toFixed(2)} USDT`)
    process.exit(0)
  }
  process.on("SIGINT", shutdown)
  process.on("SIGTERM", shutdown)
}

main().catch(e => { console.error("FATAL:", e.message); console.error(e.stack); process.exit(1) })
