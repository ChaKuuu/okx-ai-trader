// ===== 网络代理 =====
export const PROXY = "http://127.0.0.1:10808"

// ===== OKX API =====
export const API_KEY = ""
export const API_SECRET = ""
export const API_PASSPHRASE = ""

// ===== 飞书通知 =====
export const FEISHU_APP_ID = process.env.FEISHU_APP_ID || ""
export const FEISHU_APP_SECRET = process.env.FEISHU_APP_SECRET || ""
export const FEISHU_CHAT_ID = process.env.FEISHU_CHAT_ID || ""

// ===== DeepSeek AI =====
export const DEEPSEEK_API_KEY = process.env.DEEPSEEK_API_KEY || ""
export const AI_ENABLED = true

// ===== 交易参数 =====
export const SYMBOL = "WIF-USDT-SWAP"
export const WATCHLIST = [
  "BTC-USDT-SWAP", "ETH-USDT-SWAP", "SOL-USDT-SWAP", "RENDER-USDT-SWAP",
  "WIF-USDT-SWAP", "SUI-USDT-SWAP", "APT-USDT-SWAP", "DOGE-USDT-SWAP", "PEPE-USDT-SWAP",
]
export const LEVERAGE = 10
export const MARGIN_PCT = 0.50
export const MIN_PRICE = 0.01

// ===== 策略参数 =====
export const EMA_FAST = 5
export const EMA_SLOW = 13
export const ATR_PERIOD = 10
export const STOP_ATR_MULT = 1.5
export const MIN_STOP_PCT = 0.015
export const TAKE_PROFIT_RR = 2.0
export const CANDLE_BAR = "15m"
export const CANDLE_LIMIT = 96

// ===== AI 参数 =====
export const AI_MODEL = "deepseek-chat"
export const AI_MAX_TOKENS = 300
export const AI_TEMP = 0.3
export const AI_GUARD_INTERVAL_MS = 300000
export const AI_MIN_CONFIDENCE = 40

// ===== 手续费 =====
export const TAKER_FEE = 0.0005

// ===== 风控 =====
export const MAX_DAILY_LOSS = 15
export const MAX_SINGLE_LOSS_PCT = 0.10
export const CONSECUTIVE_LOSS_COOLDOWN = 3
export const LOSS_COOLDOWN_MS = 3600000
export const TICK_INTERVAL_MS = 120000
export const DRY_RUN = true

// ===== 网格参数 =====
export const TOTAL_USDT = 100
export const GRID_LEVELS = 10
export const GRID_RANGE_PCT = 0.02
export const STOP_LOSS_PCT = 0.08
export const TAKE_PROFIT_USDT = 20
