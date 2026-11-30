# Token Radar — model radar-2

[![token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/blacksheep81/token-radar/rank.svg)](https://make.fun/bounty/token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/blacksheep81/token-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

A token launch radar: it reads a sealed DefiLlama snapshot, ranks every
protocol that records no token by an implied value, and shows a reader how
to farm each one. Built for the make.fun bounty "Build the best token
launch radar" (token-radar-01).

## How to run

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input /path/to/snapshot.json
```

Node 22.18+ (standard library only, no install). `main.ts` reads the
snapshot (default `/input`, or `--input <file|dir>`), writes `board.json`
and `data.js` to the output directory, copies `dashboard/` and
`screenshots/` there, and writes `dossier.json` last with `buildDossier`
from `vendor/makefun-board.ts`. It refuses a board the gate would refuse
instead of writing it, and it is deterministic: the same snapshot always
writes the same bytes. It prints a short run report (protocols, watchlist,
rows scored, top 3) and warns if the dashboard source exceeds its budget
or the dossier cuts it.

`data.js` sits beside `dashboard/` in the output (as the kit starter does),
not inside it, so the dossier's 65,536-byte text still shows the
dashboard's own source whole. The page loads it as `../data.js`.

## Methodology (radar-2)

**Pre-token rule.** A protocol counts as pre-token only when its record
carries no token (CoinGecko id, symbol and market cap all null) and it is
not a wrapped, staked or bridged product: category not Bridge, Canonical
Bridge, Liquid Staking, Liquid Restaking, Restaked BTC or CEX; name does
not end in a version marker (a space followed by V2, v2, 2.0 or similar);
name carries no whole word wrapped, staked or staking; name does not begin
with an exchange name (Binance, Coinbase, Bybit, Kraken, Bitget, OKX,
Bitfinex, Gemini). "Records no token" is the claim — a record is not
proof of no token.

**Board.** All 198 pre-token protocols in the snapshot: the 40 watchlist
protocols at or above the $50M floor, the pre-token protocols at or above
the floor the watchlist does not name, and every pre-token protocol below
the floor. The watchlist is the floor, never the ceiling. The 24 largest
live-token protocols sit on their own tab at their market values, never
ranked.

**Implied value** — one function of the snapshot's own figures, no protocol
name ever special-cased:

```
implied = round(tvl_usd × peer × size × growth × maturity × chains)
peer     = category peer multiple (below)
size     = (100,000,000 / max(tvl_usd, 100,000,000)) ^ 0.15, in [0.35, 1.15]
growth   = 1 + clamp(change_7d, -60, 120) / 100 × 0.5  (null counts as 0)
maturity = 0.6 + min(age_days, 1095) / 1095 × 0.4      (unlisted age: 365 days)
chains   = 1 + 0.03 × min(chains - 1, 5)
```

**Peer multiple.** For each category: the median market-cap-per-TVL of the
live-token protocols in that category, each peer's ratio capped at 2.00
before the median, then shrunk toward the global median 0.2293 with prior
weight 4, then clamped to [0.02, 2.00]. A category with no live peer takes
0.2293. A peer must record a positive market cap: a $0 market cap is a
token with no traded value, not a price.

**Farm plans.** 7 steps per row, each stating its cost and its time,
derived from the protocol's own record (category, chains, TVL, age):
(1) a fresh wallet; (2) the main position, $50–$250 of capital scaled by
TVL; (3) a second feature of the same protocol; (4) one qualifying action
a week; (5) a hold of 30–60 days scaled by age; (6) claim only from the
protocol's own published link; (7) keep a farm log.

**The page checks itself.** The dashboard recomputes every row's implied
value from the snapshot figures and the peer table, regenerates every
farm plan, and shows how many agree with the board. A mismatch is shown,
never hidden.

**Result on this snapshot:** 198 rows. Top 3: Steakhouse Financial
$887M, Sentora Curator $808M, Gauntlet $575M; then Polymarket
International $156M, Veda $149M.

## Gaps and risks

- **Thin peer bases.** Categories with one live peer (or none) lean almost
  entirely on the 0.2293 prior, so their multiples are guesses with numbers
  on them. The peer table flags every single-peer category.
- **The $0-cap peer reading.** Whether a protocol recording a $0 market
  cap counts as a live peer changes Veda from $149M (5th) to $127M (7th).
  This entry excludes $0 caps; the choice is stated in `lib/model.ts`.
- **"Records no token" is not proof of no token.** A protocol on the board
  may still have a token its DefiLlama record does not carry.
- **Farm plans are templates, not live checks.** They do not verify that a
  protocol runs a points program, and they never promise a token. Never pay
  to claim, and never trust a link that is not the protocol's own.
- **Implied value is this entry's claim**, not a price and not a prediction
  that a token is issued, or when.
- **Not graded yet.** This entry has not been run through make.fun's gate
  or judge; the local gate replication in this session is the only check
  so far.
