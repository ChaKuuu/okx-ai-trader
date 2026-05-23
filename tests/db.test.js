import { describe, it, expect, beforeEach, afterEach } from "vitest"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { loadState, saveState, logTrade, closeDb, getStats } from "../db.js"

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const STATE_FILE = path.join(__dirname, "..", "state.json")
const TRADE_LOG = path.join(__dirname, "..", "trades.csv")

// 备份真实文件
function backupFiles() {
  const backup = {}
  try { backup.state = fs.readFileSync(STATE_FILE, "utf-8") } catch {}
  try { backup.trades = fs.readFileSync(TRADE_LOG, "utf-8") } catch {}
  return backup
}

function restoreFiles(backup) {
  if (backup.state !== undefined) {
    fs.writeFileSync(STATE_FILE, backup.state)
  }
  if (backup.trades !== undefined) {
    fs.writeFileSync(TRADE_LOG, backup.trades)
  }
}

describe("loadState / saveState", () => {
  let backup

  beforeEach(() => {
    backup = backupFiles()
  })

  afterEach(() => {
    restoreFiles(backup)
  })

  it("保存并加载 state", () => {
    const state = { test: 123, items: [1, 2, 3] }
    saveState(state)
    const loaded = loadState()
    expect(loaded).toEqual(state)
  })

  it("不存在的 state 文件返回 null", () => {
    try { fs.unlinkSync(STATE_FILE) } catch {}
    const loaded = loadState()
    expect(loaded).toBeNull()
    // 恢复
    if (backup.state) saveState(JSON.parse(backup.state))
  })

  it("保存 state 到磁盘文件", () => {
    saveState({ grid: [1, 2, 3], levels: {} })
    const exists = fs.existsSync(STATE_FILE)
    expect(exists).toBe(true)
  })
})

describe("logTrade / getStats", () => {
  let backup

  beforeEach(() => {
    backup = backupFiles()
  })

  afterEach(() => {
    restoreFiles(backup)
  })

  it("记录交易并统计数据", () => {
    // 清除旧日志
    try { fs.unlinkSync(TRADE_LOG) } catch {}

    logTrade("buy", 100, 10, 0, 0.05)
    logTrade("sell", 110, 10, 9.9, 0.055)
    logTrade("buy", 105, 5, 0, 0.026)

    const stats = getStats()
    expect(stats.tradeCount).toBe(3)

    // 总盈亏 = 0 + 9.9 + 0 = 9.9
    expect(stats.totalProfit).toBeCloseTo(9.9, 1)
  })

  it("空日志返回零统计", () => {
    try { fs.unlinkSync(TRADE_LOG) } catch {}
    const stats = getStats()
    expect(stats.tradeCount).toBe(0)
    expect(stats.totalProfit).toBe(0)
  })
})

describe("closeDb", () => {
  it("调用不抛出异常", () => {
    expect(() => closeDb()).not.toThrow()
  })
})
