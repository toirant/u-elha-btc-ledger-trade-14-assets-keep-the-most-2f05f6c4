// BTC Ledger bot: trend-following on the asset/BTC ratio with a drawdown guard.
//
// The market: every 15 minutes the replay sends one closed candle per asset
// (ETH, SOL, RAY, quoted in BTC), in that order, and this program answers each
// line with exactly one decision before the next line is sent: hold, or buy /
// sell a whole percent (20-100) of total holdings. A buy or sell fills at the
// asset's next candle open with a 0.3% fee. The score is the final BTC times
// one minus the worst drawdown, so a bot that rides a falling asset down loses
// twice: once in the final balance, once in the drawdown multiplier.
//
// The strategy, per asset, independent of the others:
//   - It watches the asset/BTC ratio with two exponential moving averages of
//     the close: a fast one (6 candles, 1.5 h) and a slow one (24 candles, 6 h).
//     An uptrend is fast above slow; a downtrend is fast below slow.
//   - It enters when the trend turns up: fast crosses above slow, or the close
//     breaks out (above the highest close of the previous 16 candles, or up
//     more than 2% over the last 8 candles) once at least 12 closes are in.
//     It buys 30% of total holdings: big enough to matter, small enough that
//     all three assets can be entered in turn without the BTC balance running
//     out (three buys of 30% leave 10% of holdings in BTC).
//   - It exits when the trend turns down: fast falls more than 1% below slow,
//     or the close falls more than 8% below the highest close since entry.
//     It sells the whole position (100%). After an exit it waits 4 steps
//     before it may re-enter the same asset, so a whipsaw does not make it
//     buy straight back into the same fall.
//   - It never trades on the last step: an order decided there never fills.
//
// The program never sees its balances: the replay sends only candles. So it
// keeps its own ledger, replaying the engine's exact integer arithmetic in
// BigInt: a buy decided on a line fills at that asset's next candle open, a
// sell the same way, and an order whose asset has no candle at the next step
// is rejected and changes nothing. Prices are exact integer strings in pBTC;
// only the trend signals use floating point (ratios of closes), which is
// deterministic: the same candles always give the same decisions, so the two
// runs the grader does agree on every line. No randomness anywhere.
//
// One file, no imports, erasable TypeScript (Node 22 runs it as it is).
// Lines are split on "\n" alone; every line read is answered, an empty one or
// one it cannot read with a hold, and it exits when stdin closes.

const STEP_MS = 15 * 60_000;
const PBTC_PER_BTC = 1_000_000_000_000n;
const START_PBTC = PBTC_PER_BTC;
const QTY_PER_UNIT = 1_000_000_000_000n;
const FEE_NUM = 9970n; // a fill keeps 99.7% of the amount: the 0.3% fee.
const FEE_DEN = 10_000n;
const LAST_STEP = 287; // the window is 288 steps; an order on the last never fills.

// Strategy parameters, chosen by sweeping the practice window (Dec 1-4) and
// keeping the variant with the widest positive plateau, not a single lucky
// tune: nearby values (slow 24-48, exit 50-150 bp, drawdown guard 5-12%)
// score within a few tenths of a percent of each other on the practice
// window, its halves, and a time-reversed (downtrend) stress window.
const FAST_LEN = 6; // candles in the fast EMA (1.5 h)
const SLOW_LEN = 24; // candles in the slow EMA (6 h)
const MIN_WARM = 12; // closes needed before any entry (3 h of history)
const BURST_N = 16; // breakout lookback, in candles
const BURST_BP = 200; // an 8-candle rise above this many bp also enters
const EXIT_BP = 100; // fast must fall this far below slow to exit (1%)
const GUARD_BP = 800; // sell when the close falls this far below the peak (8%)
const BUY_PCT = 30; // percent of total holdings bought on each entry
const SELL_PCT = 100; // an exit sells the whole position
const COOLDOWN = 4; // steps to wait after an exit before re-entering

const HOLD = { action: 'hold' } as const;

/** What the bot believes about one asset: its ledger and its trend state. */
interface AssetState {
  qty: bigint; // units held, in 10^-12 units (0 when flat)
  latest: bigint; // latest close, pBTC per whole unit (0 until the first line)
  pending: { side: 'buy' | 'sell'; amount: bigint; t: number } | null;
  closes: number[]; // close prices in BTC per unit, oldest first
  emaFast: number; // fast EMA of the close, seeded at the first close
  emaSlow: number; // slow EMA of the close, seeded at the first close
  peak: number; // highest close since entry (0 when flat)
  coolUntil: number; // step index before which it may not re-enter
}

const assets = new Map<string, AssetState>();
let btc = START_PBTC; // BTC balance, pBTC
let lastT = -1; // the close of the latest step seen: lines arrive in time order
let stepIndex = -1; // the step of the line being answered (0-based)

function stateOf(asset: string): AssetState {
  let s = assets.get(asset);
  if (s === undefined) {
    s = { qty: 0n, latest: 0n, pending: null, closes: [], emaFast: 0, emaSlow: 0, peak: 0, coolUntil: -1 };
    assets.set(asset, s);
  }
  return s;
}

/** The BTC value of a quantity at a price, floored, as the engine values it. */
function value(qty: bigint, price: bigint): bigint {
  return (qty * price) / QTY_PER_UNIT;
}

/** An amount after the 0.3% fee, floored. */
function afterFee(amount: bigint): bigint {
  return (amount * FEE_NUM) / FEE_DEN;
}

/** Total holdings: the BTC balance plus every position at its latest close. */
function equity(): bigint {
  let e = btc;
  for (const s of assets.values()) {
    if (s.qty > 0n) e += value(s.qty, s.latest);
  }
  return e;
}

/**
 * Apply the fill of this asset's pending order, if it fills at this candle's
 * open: the order decided on the previous line fills only when this candle is
 * the very next step. A later candle means the asset had no candle at the
 * next step, so the order was rejected and nothing changes. A buy whose
 * quantity floors to zero is likewise rejected and takes no BTC.
 */
function applyFill(s: AssetState, candle: { open: bigint; t: number }): void {
  const p = s.pending;
  s.pending = null;
  if (p === null || candle.t !== p.t + STEP_MS) return;
  if (p.side === 'buy') {
    const q = (afterFee(p.amount) * QTY_PER_UNIT) / candle.open;
    if (q === 0n) return;
    btc -= p.amount;
    s.qty += q;
    s.peak = Number(candle.open) / Number(PBTC_PER_BTC);
  } else {
    const gross = value(p.amount, candle.open);
    btc += afterFee(gross);
    s.qty -= p.amount;
    if (s.qty === 0n) s.peak = 0;
  }
}

/**
 * The decision for one candle line. A line it cannot read (never sent by the
 * replay: not JSON, a price that is not a U64 decimal of at most 20 digits)
 * is answered hold, so it stays in lockstep whatever comes.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const s = stateOf(asset);
  // The step advances only when a candle closes later than every close seen
  // so far: the three lines of one step share a close, and a step missing an
  // asset still counts once, from the assets that do have a candle.
  if ((t as number) > lastT) {
    lastT = t as number;
    stepIndex += 1;
  }
  const step = stepIndex;
  const o = BigInt(open);
  const k = BigInt(close);
  applyFill(s, { open: o, t: t as number });
  s.latest = k;
  const price = Number(k) / Number(PBTC_PER_BTC);
  s.closes.push(price);
  if (s.closes.length === 1) {
    s.emaFast = price;
    s.emaSlow = price;
  } else {
    s.emaFast += (2 / (FAST_LEN + 1)) * (price - s.emaFast);
    s.emaSlow += (2 / (SLOW_LEN + 1)) * (price - s.emaSlow);
  }
  if (s.qty > 0n && price > s.peak) s.peak = price;

  // Never trade on the last step: the order would not fill.
  if (step >= LAST_STEP) return HOLD;

  if (s.qty > 0n) {
    // Held: exit on the drawdown guard, then on the trend turning down.
    if (s.peak > 0 && price < s.peak * (1 - GUARD_BP / 10_000)) {
      s.pending = { side: 'sell', amount: s.qty, t: t as number };
      s.coolUntil = step + COOLDOWN;
      return { action: 'sell', pct: SELL_PCT };
    }
    if (s.emaFast < s.emaSlow * (1 - EXIT_BP / 10_000)) {
      s.pending = { side: 'sell', amount: s.qty, t: t as number };
      s.coolUntil = step + COOLDOWN;
      return { action: 'sell', pct: SELL_PCT };
    }
    return HOLD;
  }

  // Flat: enter on a confirmed uptrend, once warmed up and off cooldown.
  if (s.pending !== null || step < s.coolUntil || s.closes.length < MIN_WARM) return HOLD;
  const n = s.closes.length;
  const uptrend = n >= SLOW_LEN && s.emaFast > s.emaSlow;
  let breakout = false;
  if (n > BURST_N) {
    let highest = 0;
    for (let i = n - BURST_N - 1; i < n - 1; i++) if (s.closes[i]! > highest) highest = s.closes[i]!;
    breakout = price > highest;
  }
  if (!breakout && n > 8) {
    breakout = price > s.closes[n - 9]! * (1 + BURST_BP / 10_000);
  }
  if (!uptrend && !breakout) return HOLD;
  const want = (equity() * BigInt(BUY_PCT)) / 100n;
  let waiting = 0n;
  for (const other of assets.values()) {
    if (other.pending !== null && other.pending.side === 'buy') waiting += other.pending.amount;
  }
  if (want > btc - waiting) return HOLD; // the replay would reject it: not enough BTC.
  s.pending = { side: 'buy', amount: want, t: t as number };
  return { action: 'buy', pct: BUY_PCT };
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays
 * inside its line (the replay never sends one), an empty line is a line, and
 * a last line with no newline is yielded too. Each is answered before the
 * next is read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per
  // line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) {
    await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
  }
}
