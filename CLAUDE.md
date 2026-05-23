# CLAUDE.md

Karpathy 4 principles — bias toward caution. For trivial tasks, use judgment.

## 1. Think Before Coding
- State assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them — don't pick silently.
- If a simpler approach exists, say so.
- If unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First
- No features beyond what was asked. No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If 200 lines could be 50, rewrite it.

## 3. Surgical Changes
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- Only remove imports/variables YOUR changes made unused.
- Test: every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution
- Define verifiable success criteria before coding.
- "Fix the bug" → "Write a test that reproduces it, then make it pass."
- "Add validation" → "Write tests for invalid inputs, then make them pass."
- Strong criteria = can loop independently. Weak criteria = constant clarification.

---

# OKX Grid Trading Bot

AI-driven trading bot: DeepSeek makes decisions, code executes, Feishu notifies.

**Running:** ai-runner.js | Dry run | Balance ~$100 | Started 2026-05-21

## Quick Ref

| Command | Purpose |
|---------|---------|
| `npm test` | Run 71 tests |
| `node ai-runner.js > /tmp/ai-bot-output.log 2>&1 &` | Start bot |
| `tail -30 /tmp/ai-bot-output.log` | View logs |
| `cat trades.csv` | View trades |
| `cat position.json` | View position |

## Architecture

| File | Role |
|------|------|
| `ai-runner.js` | **Main bot** — AI decides every 3 min |
| `ai-trader.js` | AI decision engine (DeepSeek) |
| `notification.js` | Feishu push on trade events |
| `indicators.js` | EMA/RSI/Bollinger/ATR |
| `okx-client.js` | OKX API + simulation mode |
| `bot.js` | Rule-based bot (deprecated) |

## Fixes Applied

1. BTC/ETH filtered when min contract > balance capacity
2. PEPE filtered (price < $0.01)
3. Dynamic single-loss: margin × 10% (was fixed $5)
4. Consecutive loss cooldown: 3 losses → pause 1hr
5. OKX API rate-limit: 300ms delay between coin fetches
6. Feishu integration via app API (not webhook)
7. DeepSeek API key in config.js
8. Karpathy 4 principles as behavioral guardrails

## Config

- Leverage: 10x | Margin: 50% | Daily loss limit: $15
- Single loss: margin × 10% | Coins: SOL/RENDER/WIF/SUI
- Proxy: 127.0.0.1:10808 | AI: deepseek-chat

## Known Issues

- Simulation fees not deducted (trades.csv fee = 0)
- ai-runner and bot.js each have own in-memory simBalance
- OKX API occasionally times out through proxy
