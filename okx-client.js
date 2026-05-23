import crypto from "node:crypto"
import https from "node:https"
import { SocksProxyAgent } from "socks-proxy-agent"
import { API_KEY, API_SECRET, API_PASSPHRASE, DRY_RUN, LEVERAGE, PROXY } from "./config.js"

const BASE = "https://www.okx.com"

// ---- SOCKS5 代理（兼容 xray mixed 端口） ----
function proxyFetch(url, options = {}) {
  if (!PROXY) return fetch(url, options)
  return new Promise((resolve, reject) => {
    const u = new URL(url)
    const method = options.method || "GET"
    const headers = options.headers || {}
    const body = options.body || null
    const proxyUrl = PROXY.replace(/^http/, "socks5h")
    const agent = new SocksProxyAgent(proxyUrl, { timeout: 15000 })

    const reqOpts = {
      host: u.hostname, path: u.pathname + u.search,
      agent, headers, port: u.port || 443,
      method,
    }
    const hreq = https.request(reqOpts, (resp) => {
      let buf = ""
      resp.on("data", c => buf += c)
      resp.on("end", () => {
        resolve({
          ok: resp.statusCode >= 200 && resp.statusCode < 300,
          status: resp.statusCode,
          json: () => Promise.resolve(JSON.parse(buf)),
          text: () => Promise.resolve(buf),
        })
      })
    })
    hreq.on("timeout", () => { hreq.destroy(); reject(new Error("代理超时")) })
    hreq.on("error", reject)
    if (body) hreq.write(body)
    hreq.end()
  })
}

export { proxyFetch }

// ---- 重试包装 ----
async function withRetry(fn, maxRetries = 3) {
  for (let i = 0; i <= maxRetries; i++) {
    try { return await fn() } catch (e) {
      if (i === maxRetries) throw e
      await new Promise(r => setTimeout(r, 2000 * (i + 1))) // 2s, 4s, 6s 退避
    }
  }
}

// ---- HMAC 签名 ----
function sign(timestamp, method, path, body = "") {
  const raw = timestamp + method + path + body
  return crypto.createHmac("sha256", API_SECRET).update(raw).digest("base64")
}

async function request(method, path, body = null) {
  if (DRY_RUN) return null
  if (!API_KEY || !API_SECRET) {
    throw new Error("请先在 config.js 填入 API_KEY / API_SECRET / API_PASSPHRASE")
  }
  const timestamp = new Date().toISOString()
  const bodyStr = body ? JSON.stringify(body) : ""
  const sig = sign(timestamp, method, path, bodyStr)
  const headers = {
    "OK-ACCESS-KEY": API_KEY,
    "OK-ACCESS-SIGN": sig,
    "OK-ACCESS-TIMESTAMP": timestamp,
    "OK-ACCESS-PASSPHRASE": API_PASSPHRASE,
    "Content-Type": "application/json",
  }
  const opts = { method, headers }
  if (body) opts.body = bodyStr
  const res = await withRetry(() => proxyFetch(BASE + path, opts))
  const data = await res.json()
  if (data.code !== "0") {
    throw new Error(`OKX 错误 [${data.code}]: ${data.msg}`)
  }
  return data.data
}

// ---- 公开接口 ----

async function publicRequest(path) {
  const res = await withRetry(() => proxyFetch(BASE + path))
  const data = await res.json()
  if (data.code !== "0") {
    throw new Error(`OKX 行情错误 [${data.code}]: ${data.msg}`)
  }
  return data.data
}

export async function getCandles(symbol, bar = "5m", limit = 60) {
  const path = `/api/v5/market/candles?instId=${symbol}&bar=${bar}&limit=${limit}`
  const data = await publicRequest(path)
  return data.map(c => ({
    ts: parseInt(c[0]),
    open: parseFloat(c[1]),
    high: parseFloat(c[2]),
    low: parseFloat(c[3]),
    close: parseFloat(c[4]),
    vol: parseFloat(c[5]),     // 成交量(张)
    volCcy: parseFloat(c[6]),  // 成交量(币)
  })).reverse()
}

// ---- 合约私有接口 ----

export async function setLeverage(symbol, leverage) {
  if (DRY_RUN) return true
  const body = { instId: symbol, lever: String(leverage), mgnMode: "cross" }
  await request("POST", "/api/v5/account/set-leverage", body)
  return true
}

export async function getPositions(symbol) {
  if (DRY_RUN) return SIM_POSITION ? [SIM_POSITION] : []
  return await request("GET", `/api/v5/account/positions?instId=${symbol}`)
}

export async function placeMarketOrder(symbol, side, posSide, sz, entryPx) {
  if (DRY_RUN) {
    SIM_POSITION = { instId: symbol, posSide, positionAmt: String(sz), markPx: String(entryPx), avgPx: String(entryPx), lever: String(LEVERAGE) }
    const coin = symbol.split("-")[0]
    console.log(`  [模拟] 开${side === "buy" ? "多" : "空"} ${sz} ${coin} @ ${entryPx}`)
    return { ordId: `sim-${Date.now()}`, posSide }
  }
  const body = { instId: symbol, tdMode: "cross", side, posSide, ordType: "market", sz: String(sz) }
  const data = await request("POST", "/api/v5/trade/order", body)
  return { ordId: data[0].ordId, posSide }
}

export async function closePosition(symbol, posSide) {
  if (DRY_RUN) {
    const qty = SIM_POSITION ? parseFloat(SIM_POSITION.positionAmt) : 0
    const entryPx = SIM_POSITION ? parseFloat(SIM_POSITION.avgPx) : 0
    console.log(`  [模拟] 平${posSide === "long" ? "多" : "空"} 量:${qty} 入场:${entryPx.toFixed(2)}`)
    SIM_POSITION = null
    return {}
  }
  const body = { instId: symbol, posSide, mgnMode: "cross" }
  const data = await request("POST", "/api/v5/trade/close-position", body)
  return { ordId: data[0]?.ordId }
}

// ---- 模拟持仓 + 余额 ----
let SIM_POSITION = null
let simBalance = 100

export function updateSimBalance(pnl) {
  simBalance += pnl
}

export async function getContractBalance() {
  if (DRY_RUN) return simBalance
  const data = await request("GET", "/api/v5/account/balance")
  const details = data[0].details
  return parseFloat(details.find(d => d.ccy === "USDT")?.availEq || "0")
}

// ---- 网格交易接口 ----

export async function getTicker(symbol) {
  const path = `/api/v5/market/ticker?instId=${symbol}`
  const data = await publicRequest(path)
  return { last: parseFloat(data[0].last), bid: parseFloat(data[0].bidPx), ask: parseFloat(data[0].askPx) }
}

export async function getInstrument(symbol) {
  // OKX 合约规格：tickSz = 最小价格变动, lotSz = 合约面值, minSz = 最小下单量
  const path = `/api/v5/public/instruments?instType=SWAP&instId=${symbol}`
  const data = await publicRequest(path)
  const inst = data[0]
  return {
    tickSz: parseFloat(inst.tickSz || "0.01"),
    lotSz: parseFloat(inst.ctVal || "1"),
    minSz: parseFloat(inst.minSz || "1"),
  }
}

// 模拟订单存储
const simOrders = new Map()
const simOrderHistory = []
let simOrderSeq = 0

export async function placeOrder(symbol, side, sz, price) {
  if (DRY_RUN) {
    const ordId = `sim-g-${++simOrderSeq}`
    simOrders.set(ordId, { ordId, side, sz: String(sz), price: String(price), state: "live" })
    return { ordId }
  }
  const body = { instId: symbol, tdMode: "cross", side, ordType: "limit", sz: String(sz), px: String(price) }
  const data = await request("POST", "/api/v5/trade/order", body)
  return { ordId: data[0].ordId }
}

export async function cancelOrder(symbol, ordId) {
  if (DRY_RUN) { simOrders.delete(ordId); return true }
  await request("POST", "/api/v5/trade/cancel-order", { instId: symbol, ordId })
  return true
}

export async function getPendingOrders(symbol) {
  if (DRY_RUN) return Array.from(simOrders.values()).filter(o => o.state === "live")
  return await request("GET", `/api/v5/trade/orders-pending?instId=${symbol}`) || []
}

export async function getOrderHistory(symbol) {
  if (DRY_RUN) return simOrderHistory
  return await request("GET", `/api/v5/trade/orders-history?instId=${symbol}&state=filled&limit=50`) || []
}

export function simulateFills(lastPrice) {
  // 当前价触及挂单价即视为成交
  const fills = []
  for (const [ordId, ord] of simOrders) {
    if (ord.state !== "live") continue
    const price = parseFloat(ord.price)
    if ((ord.side === "buy" && lastPrice <= price) || (ord.side === "sell" && lastPrice >= price)) {
      fills.push({ ordId, side: ord.side, price, quantity: parseFloat(ord.sz) })
      ord.state = "filled"
      simOrderHistory.push({ ...ord, state: "filled", avgPx: String(price), fillSz: ord.sz, fillPx: String(price) })
      simOrders.delete(ordId)
    }
  }
  return fills
}
