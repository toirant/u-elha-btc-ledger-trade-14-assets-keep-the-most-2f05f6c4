[![Bounty](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/toirant/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/toirant/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

# BTC Ledger: Trade 14 Assets, Keep the Most BTC

Entry for the [make.fun bounty "BTC Ledger: Trade 14 Assets, Keep the Most BTC"](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4).

A trend-following bot that starts with 1 BTC of paper money and trades ETH,
SOL and RAY against BTC on 15-minute candles. It enters on a confirmed
uptrend (fast EMA above slow EMA, or a breakout), buys 30% of total
holdings, and exits the whole position when the trend turns down or the
asset falls more than 8% below its peak since entry. See
[STRATEGY.md](STRATEGY.md) for the full rules.

## Run

```sh
node main.ts
```

It reads one JSON candle per line on stdin and answers each line with
exactly one JSON decision line on stdout, then exits when stdin closes.
Node 22 or later, no dependencies, no network.

## Local practice grade

On the practice window (Dec 1–4, 2026), graded with the kit:

- **Score: 1.0553 BTC** (final 1.0795 BTC, worst drawdown 2.24%)
- 3 trades, 0 rejected decisions, both executions identical
