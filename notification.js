import { FEISHU_APP_ID, FEISHU_APP_SECRET, FEISHU_CHAT_ID } from "./config.js"

let cachedToken = null
let tokenExpires = 0

async function getToken() {
  if (cachedToken && Date.now() < tokenExpires) return cachedToken
  try {
    const r = await fetch("https://open.feishu.cn/open-apis/auth/v3/tenant_access_token/internal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app_id: FEISHU_APP_ID, app_secret: FEISHU_APP_SECRET }),
    })
    const d = await r.json()
    if (d.tenant_access_token) {
      cachedToken = d.tenant_access_token
      tokenExpires = Date.now() + (d.expire || 7200) * 1000 - 300000  // 提前5分钟刷新
    }
    return cachedToken
  } catch (e) {
    return null
  }
}

async function send(msg) {
  if (!FEISHU_APP_ID || !FEISHU_CHAT_ID) return
  try {
    const token = await getToken()
    if (!token) return
    await fetch("https://open.feishu.cn/open-apis/im/v1/messages?receive_id_type=chat_id", {
      method: "POST",
      headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        receive_id: FEISHU_CHAT_ID,
        msg_type: "interactive",
        content: JSON.stringify({
          header: { title: { tag: "plain_text", content: "交易机器人" }, template: "blue" },
          elements: [
            { tag: "markdown", content: msg },
            { tag: "hr" },
            { tag: "note", elements: [{ tag: "plain_text", content: new Date().toLocaleString() }] },
          ],
        }),
      }),
    })
  } catch (e) {
    // 通知失败不阻塞交易
  }
}

export async function notifyTrade(side, symbol, price, qty, margin, stop, tp) {
  const dir = side === "long" ? "做多" : "做空"
  const emoji = side === "long" ? "🟢" : "🔴"
  const coin = symbol.split("-")[0]
  await send(`${emoji} **开仓** ${dir} ${coin}\n价格: **${price}** | 数量: ${qty}\n保证金: ${margin}U | 止损: ${stop} | 止盈: ${tp}`)
}

export async function notifyClose(symbol, exitPrice, pnl, reason, balance, dailyPnl) {
  const coin = symbol.split("-")[0]
  const emoji = pnl > 0 ? "✅" : "❌"
  const sign = pnl > 0 ? "+" : ""
  await send(`${emoji} **平仓** ${coin}\n价格: **${exitPrice}** | 盈亏: **${sign}${pnl.toFixed(2)}U**\n原因: ${reason}\n余额: ${balance.toFixed(1)}U | 日累计: ${dailyPnl.toFixed(2)}U`)
}

export async function notifyDailySummary(pnl, trades, balance) {
  const emoji = pnl > 0 ? "📈" : pnl < 0 ? "📉" : "➡️"
  const sign = pnl > 0 ? "+" : ""
  await send(`${emoji} **每日汇总**\n盈亏: **${sign}${pnl.toFixed(2)}U**\n交易: ${trades} 笔 | 余额: ${balance.toFixed(1)}U`)
}

export async function notifyAlert(msg) {
  await send(`🚨 **告警**\n${msg}`)
}
