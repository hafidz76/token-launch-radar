# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/hafidz76/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/hafidz76/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Entry for the [make.fun Token Launch Radar bounty](https://make.fun/bounty/token-radar-01).


Entry for the make.fun bounty **Build the best token launch radar**
(`token-radar-01`). A Node 22 program (standard library only, no network)
that reads the sealed DefiLlama snapshot, ranks pre-token protocols by
implied launch value, and writes a static dashboard with a farm plan for
every protocol on the board.

## The model

```
implied value = TVL × category multiple × growth × maturity × chain breadth
```

- **Family multiple** — the median market-cap/TVL of protocols in the
  same snapshot whose token already trades (TVL ≥ $20M, ratios winsorized
  to 0.005–3), per category, shrunk toward the global median with 8
  pseudo-observations, clamped to 0.03–0.80×. The market prices launches
  like these already; the radar borrows that price instead of inventing one.
- **Growth** — 7-day TVL change, damped to ±15% (`1 + clamp(change, −30, 30)/200`).
- **Maturity** — age since DefiLlama listed the protocol with no token
  recorded: `0.88 + 0.27 × (1 − exp(−age_years/1.8))`.
- **Chain breadth** — +2% per extra chain, capped at +10%.

Nothing is keyed to a protocol name. The board holds all 40 watchlist
protocols plus the strongest pre-token protocols below the $50M floor
(197 rows), excluding wrapped/staked/bridged products and versioned
deployments with the same rules the watchlist uses. Protocols whose token
already trades are shown separately as calibration comparators, never
ranked as pre-token.

"Records no token" is DefiLlama's record, not proof none exists. Implied
value is a claim about what a token would be worth *if* one launched at
today's record — not a prediction that one will.

## Farm plans

Each row carries 7 concrete steps shaped by category (LP for a DEX,
supply/borrow for lending, vault shares for curators, KYC for RWA, …),
sized by TVL tier, with gas/time estimates for the cheapest chain the
protocol runs on, a hold period, a growth-aware sizing note, and an exit
rule. No step promises an airdrop.

## Run

```sh
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
# writes out/board.json, out/data.js, out/dashboard/, out/screenshots/, out/dossier.json
```

In the grader, `main.ts` reads `/input/snapshot.json` and writes `/output`.
The run is deterministic: same snapshot, same bytes.

## Layout

- `main.ts` — entrypoint: snapshot in, board + dashboard + dossier out
- `lib/model.ts` — multiples, scoring, farm plans, board assembly, gate self-check
- `dashboard/` — static page (index.html + app.css + app.js, renders offline)
- `screenshots/` — board, detail, and filtered views of the dashboard
- `vendor/makefun-board.ts` — make.fun's dossier library, from the kit

## License

MIT — see `LICENSE`.
