import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const STATE_FILE = path.join(__dirname, "state.json")
const TRADE_LOG = path.join(__dirname, "trades.csv")

export function loadState() {
  try {
    const raw = fs.readFileSync(STATE_FILE, "utf-8")
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export function saveState(state) {
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2))
}

export function logTrade(side, price, quantity, profit = 0, fee = 0) {
  const time = new Date().toISOString()
  const line = `${time},${side},${price},${quantity},${profit.toFixed(6)},${fee.toFixed(6)}\n`
  try {
    if (!fs.existsSync(TRADE_LOG)) {
      fs.writeFileSync(TRADE_LOG, "time,side,price,quantity,profit,fee\n")
    }
    fs.appendFileSync(TRADE_LOG, line)
  } catch { /* 不阻塞主流程 */ }
}

export function closeDb() {
  // JSON 模式无需关闭
}

export function getStats() {
  try {
    const lines = fs.readFileSync(TRADE_LOG, "utf-8").trim().split("\n").slice(1)
    let totalProfit = 0
    let tradeCount = 0
    for (const line of lines) {
      const parts = line.split(",")
      if (parts.length >= 5) {
        totalProfit += parseFloat(parts[4])
        tradeCount++
      }
    }
    return { totalProfit, tradeCount }
  } catch {
    return { totalProfit: 0, tradeCount: 0 }
  }
}
