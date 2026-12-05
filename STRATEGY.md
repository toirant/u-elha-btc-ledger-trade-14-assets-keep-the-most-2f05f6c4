# Strategy: BTC Ledger trend follower

## The market

The bot starts with 1 BTC of paper money and trades ETH, SOL and RAY against
BTC on 15-minute candles. Each step sends one closed candle per asset, in the
order ETH, SOL, RAY, and the bot answers each line with exactly one decision
before the next line is sent: `hold`, or `buy` / `sell` a whole percent
(20–100) of total holdings. A buy or sell fills at the asset's next candle
open with a 0.3% fee. The score is the final BTC times one minus the worst
drawdown, floored once, so a bot that rides a falling asset down loses twice:
once in the final balance and once in the drawdown multiplier. At least one
filled trade is required to take a prize.

## How the bot decides

One independent trend follower per asset, over the asset/BTC ratio:

- **Trend.** Two exponential moving averages of the close: fast (6 candles,
  1.5 h) and slow (24 candles, 6 h). Fast above slow is an uptrend; fast
  below slow is a downtrend.
- **Entry.** Once at least 12 closes are in, it buys when the trend turns
  up: fast crosses above slow, or the close breaks out — above the highest
  close of the previous 16 candles, or up more than 2% over the last 8
  candles. It buys **30% of total holdings**: big enough to matter, small
  enough that all three assets can be entered in turn without the BTC
  balance running out (three buys of 30% leave 10% of holdings in BTC).
  It checks its own tracked BTC balance first, so it never asks for a buy
  the replay would reject for insufficient BTC.
- **Exit.** It sells the whole position (100%) when the trend turns down —
  fast falls more than 1% below slow — or when the close falls more than 8%
  below the highest close since entry (the drawdown guard). After an exit
  it waits 4 steps before it may re-enter the same asset, so a whipsaw does
  not make it buy straight back into the same fall.
- **Last step.** It never trades on the last step: an order decided there
  never fills.

## Bookkeeping

The replay sends only candles, never balances, so the bot keeps its own
ledger, replaying the engine's exact integer arithmetic in BigInt: a buy
decided on a line fills at that asset's next candle open, a sell the same
way, and an order whose asset has no candle at the next step is rejected
and changes nothing. Prices are exact integer strings in pBTC; only the
trend signals use floating point (ratios of closes). There is no randomness
anywhere, so the two runs the grader does give identical decisions on every
line.

## Why these parameters

They were chosen by sweeping the practice window (Dec 1–4, 2026) and keeping
the variant with the widest positive plateau, not a single lucky tune.
Nearby values (slow EMA 24–48 candles, exit 50–150 bp, drawdown guard
5–12%) score within a few tenths of a percent of each other on the practice
window, on its halves, and on a time-reversed (downtrend) stress window,
where the trend follower keeps about 0.95 BTC of score while buy-and-hold
falls to about 0.84 — the exit rules are what protect the score when the
market turns. The house momentum baseline (buy every up candle, sell every
down candle) scores about 0.62 on the practice window: it churns through
the 0.3% fee on every whipsaw.

## Local practice grade

Graded with the kit on the practice window (Dec 1 00:15Z – Dec 4 00:00Z),
`node cli/makefun.mjs grade-local --kit . --bot <repo> --driver process`:

- **Score: 1,055,276,766,656 pBTC (1.0553 BTC)**
- Final BTC: 1,079,476,081,804 pBTC (1.0795 BTC)
- Worst drawdown: 22,417 millionths (2.24%)
- Trades: 3 (one buy each of ETH, SOL, RAY, all filled, 0 rejected decisions)
- The two executions reproduced byte for byte.

The practice window was a strong uptrend (all three assets up 7–10% against
BTC), so the practice score is not a forecast for the final window — it
only shows the bot enters a real uptrend, holds it, and does not churn.
