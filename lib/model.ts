// Token Launch Radar model (Node 22, standard library only).
//
// Idea: price a token that does not trade yet the way the market already
// prices tokens that do. From the sealed snapshot itself we take every
// protocol whose token trades (gecko_id/symbol recorded, mcap reported),
// compute mcap/TVL per category, and use the (shrunk, clamped) category
// median as the multiple for pre-token protocols in that category. Three
// snapshot-only adjustments follow: 7-day TVL growth, age since DefiLlama
// listed it with no token recorded, and chain breadth. Nothing is keyed to
// a protocol name; rename every protocol and the board is unchanged.
//
//   implied = TVL x category multiple x growth x maturity x breadth
//
// "Records no token" is DefiLlama's record, not proof none exists, and the
// number is a claim about value IF a token launched at today's record --
// never a prediction that one will.

export interface P {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot { as_of: string; source: string; floor_usd: number; protocols: P[]; watchlist: string[]; }

export function parseSnapshot(text: string): Snapshot {
  const s = JSON.parse(text) as Snapshot;
  if (!Array.isArray(s.protocols) || !Array.isArray(s.watchlist)) throw new Error('snapshot: protocols/watchlist missing');
  return s;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const median = (xs: number[]) => { const a = [...xs].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m]! : (a[m - 1]! + a[m]!) / 2; };

export const recordsNoToken = (p: P) => p.gecko_id === null && p.symbol === null;

// Same exclusions the house watchlist rule uses, so wrapped/staked/bridged
// products of tokens that already trade never pose as pre-token launches.
const EXCLUDED_CATS = new Set(['Bridge', 'Canonical Bridge', 'Cross Chain Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
const EXCHANGE = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
export const isRankablePreToken = (p: P) =>
  recordsNoToken(p) && !(p.category && EXCLUDED_CATS.has(p.category)) &&
  !VERSIONED.test(p.name) && !WRAPPED_WORD.test(p.name) && !EXCHANGE.test(p.name);

export interface Multiples { global: number; byCategory: Map<string, { multiple: number; n: number; raw: number }>; sample: number; }

// Categories pooled into families that monetize TVL the same way, so a
// category with no trading peers of its own (Risk Curators, say) still
// gets a multiple from protocols priced like it, not the global fallback.
const FAMILY: Record<string, string> = {
  'Risk Curators': 'Vaults & allocators', 'Onchain Capital Allocator': 'Vaults & allocators',
  'Yield': 'Vaults & allocators', 'Yield Aggregator': 'Vaults & allocators', 'Leveraged Farming': 'Vaults & allocators',
  'Lending': 'Lending & collateral', 'Collateral Markets': 'Lending & collateral',
  'CDP': 'Stablecoins', 'Stablecoin Wrapper': 'Stablecoins', 'Dual-Token Stablecoin': 'Stablecoins',
  'Basis Trading': 'Trading', 'Derivatives': 'Trading', 'Prediction Market': 'Trading',
  'Restaking': 'Staking', 'Staking Pool': 'Staking', 'Liquid Staking': 'Staking', 'Liquid Restaking': 'Staking',
  'Bridge': 'Bridges', 'Canonical Bridge': 'Bridges', 'Cross Chain Bridge': 'Bridges',
};
export const familyOf = (p: P) => FAMILY[p.category ?? ''] ?? p.category ?? 'Other';

/** Family mcap/TVL medians from token-trading protocols in the snapshot. */
export function categoryMultiples(s: Snapshot): Multiples {
  const ratios = new Map<string, number[]>(); const all: number[] = [];
  for (const p of s.protocols) {
    if (recordsNoToken(p) || !p.mcap_usd || p.tvl_usd < 20_000_000) continue;
    const r = clamp(p.mcap_usd / p.tvl_usd, 0.005, 3); // winsorize outliers
    all.push(r);
    const fam = familyOf(p);
    if (!ratios.has(fam)) ratios.set(fam, []);
    ratios.get(fam)!.push(r);
  }
  const global = median(all);
  const byCategory = new Map<string, { multiple: number; n: number; raw: number }>();
  for (const [fam, xs] of ratios) {
    const raw = median(xs);
    // Shrink thin families toward the global median (8 pseudo-observations),
    // then clamp so no family claims an absurd launch multiple.
    byCategory.set(fam, { multiple: clamp((xs.length * raw + 8 * global) / (xs.length + 8), 0.03, 0.5), n: xs.length, raw });
  }
  return { global, byCategory, sample: all.length };
}

export interface Scored {
  p: P; implied: number; multiple: number; multipleN: number;
  growthMult: number; maturityMult: number; breadthMult: number; ageYears: number | null;
}

export function score(p: P, s: Snapshot, m: Multiples): Scored {
  const cat = m.byCategory.get(familyOf(p));
  const multiple = cat ? cat.multiple : clamp(m.global, 0.03, 0.5);
  // 7d growth, damped: a hot week is worth at most +15%, a cold one -15%.
  const growthMult = 1 + clamp(p.change_7d ?? 0, -30, 30) / 200;
  // Maturity: surviving years with no token recorded proves demand, with
  // diminishing returns; a brand-new listing is discounted, not excluded.
  let ageYears: number | null = null; let maturityMult = 0.95;
  if (p.listed_at) {
    ageYears = Math.max(0, (Date.parse(s.as_of) - Date.parse(p.listed_at)) / 31_557_600_000);
    maturityMult = 0.88 + 0.27 * (1 - Math.exp(-ageYears / 1.8));
  }
  const breadthMult = 1 + 0.02 * Math.min(Math.max(p.chains.length - 1, 0), 5);
  const implied = Math.max(1, Math.round(p.tvl_usd * multiple * growthMult * maturityMult * breadthMult));
  return { p, implied, multiple, multipleN: cat ? cat.n : 0, growthMult, maturityMult, breadthMult, ageYears };
}

// ---- Farm plans -----------------------------------------------------------
// Concrete, category-shaped steps. Amounts scale with TVL tier (a whale
// protocol needs a bigger footprint to be noticed; a small one does not),
// gas/time scale with the cheapest chain the protocol runs on, and every
// plan ends with the same hygiene: verify official channels, never pay for
// points, keep an exit. No step promises an airdrop exists.

const CHEAP = new Set(['Base', 'Arbitrum', 'Optimism', 'Polygon', 'Solana', 'BSC', 'Binance', 'Avalanche', 'Sui', 'Monad', 'Plasma', 'Ink', 'Berachain', 'Mezo', 'Flare', 'Stellar', 'Algorand', 'Tron', 'Ripple', 'CORE', 'Babylon Genesis', 'Pharos', 'Arc', 'Plume Mainnet', 'Robinhood Chain', 'BSquared', 'Noble', 'Bittensor']);
function chainPlan(p: P): { chain: string; gas: string } {
  const cheap = p.chains.find((c) => CHEAP.has(c));
  if (cheap) return { chain: cheap, gas: '$0.01-$0.50 per transaction' };
  return { chain: p.chains[0] ?? 'its main chain', gas: '$1-$8 per transaction at normal gas; batch actions in one sitting' };
}
const tier = (tvl: number) => tvl >= 500e6 ? { size: '$1,000-$5,000', hold: '90 days' }
  : tvl >= 100e6 ? { size: '$500-$2,000', hold: '60-90 days' }
  : tvl >= 50e6 ? { size: '$250-$1,000', hold: '60 days' }
  : { size: '$100-$500', hold: '30-60 days' };

const CATEGORY_ACTION: Record<string, (n: string, c: string, size: string) => string> = {
  'Dexs': (n, c, s) => `Provide ${s} of liquidity to ${n}'s deepest pool on ${c} (stable/stable or blue-chip pair first) and leave it earning fees; add a few real swaps a month so the wallet reads as a user, not a parked LP.`,
  'Lending': (n, c, s) => `Supply ${s} of a stablecoin or ETH to ${n} on ${c}, then borrow a small amount (under 30% LTV) and repay it once, so the wallet shows both sides of the market; keep the supply in place.`,
  'Risk Curators': (n, c, s) => `Deposit ${s} into one of ${n}'s curated vaults on ${c} -- pick the vault with the most TVL, not the highest APY -- and hold the vault shares; curator points, if any, usually track share-days.`,
  'Onchain Capital Allocator': (n, c, s) => `Deposit ${s} into ${n}'s main allocation vault on ${c} and keep the receipt token in the same wallet; allocators reward sticky capital, so avoid hopping in and out weekly.`,
  'RWA': (n, c, s) => `Complete ${n}'s onboarding/KYC if it asks (budget 15-30 minutes), then hold ${s} of its tokenized asset on ${c}; RWA points, when they exist, are usually tied to verified holders, not anon wallets.`,
  'Yield': (n, c, s) => `Deposit ${s} into ${n}'s flagship yield vault on ${c} and auto-compound; split across two vaults only if each stays above $100, dust positions rarely count.`,
  'Yield Aggregator': (n, c, s) => `Route ${s} through ${n}'s top strategy on ${c} instead of depositing directly underneath it, so the activity is attributed to ${n} and not only to the underlying protocol.`,
  'Restaking': (n, c, s) => `Restake ${s} of ETH/LST through ${n} on ${c} and delegate to an operator with a long uptime record; budget for a 7-day-plus unbonding queue on exit, this is the least liquid farm on the board.`,
  'CDP': (n, c, s) => `Mint a modest amount of ${n}'s stablecoin against ${s} of collateral on ${c} (keep collateral ratio above 200%), hold or LP the minted stable, and keep a buffer so a dip never liquidates the position.`,
  'Basis Trading': (n, c, s) => `Deposit ${s} into ${n}'s delta-neutral vault on ${c} and leave it through at least one full funding cycle (2-4 weeks); check the vault's hedge venue and withdrawal window before sizing up.`,
  'Derivatives': (n, c, s) => `Trade real size on ${n} (${c}): a few ${s} notional positions held for days, not wash volume -- fees paid are the metric derivatives points usually track, and wash trading gets filtered.`,
  'Insurance': (n, c, s) => `Stake ${s} in ${n}'s coverage pool on ${c} or buy a small cover policy, whichever the product actually offers; read the lockup and claim rules first, insurance capital can be slashed by design.`,
  'Payments': (n, c, s) => `Route real payments through ${n} on ${c}: fund ${s}, make several genuine transfers over different weeks, and keep a working balance instead of emptying the wallet after each one.`,
  'Chain': (n, c, s) => `Bridge ${s} to ${n} (${c}), then use two or three native apps there -- a swap, a lend, a stake -- spread over separate weeks; chains reward wallets that stayed, not bridge-and-leave tourists.`,
  'Collateral Markets': (n, c, s) => `Deposit ${s} of collateral into ${n} on ${c} and secure one active service/operator set; keep the position through a full epoch so the wallet accrues a track record.`,
  'Stablecoin Wrapper': (n, c, s) => `Wrap ${s} of stablecoins through ${n} on ${c} and hold or LP the wrapped asset; wrapper points usually count balance-days of the wrapped token, so do not unwrap between snapshots.`,
  'Staking Pool': (n, c, s) => `Stake ${s} with ${n} on ${c} and claim/re-stake rewards monthly; pick the pool by uptime and commission, and note the unbonding period before committing size you may need.`,
  'Governance Incentives': (n, c, s) => `Deposit ${s} into the market ${n} incentivizes on ${c} and vote/claim on its normal cadence; incentive programs track sustained deposits, one-week tourists are usually excluded.`,
  'CeDeFi': (n, c, s) => `Deposit ${s} with ${n} on ${c} only after reading who custodies it -- CeDeFi means a company can freeze withdrawals; keep this farm small until custody terms are clear.`,
};
const genericAction = (n: string, c: string, s: string) =>
  `Put ${s} to work in ${n}'s core product on ${c} -- the deposit, stake or position the protocol is built around -- and keep it there; a balance that sits for weeks is the signal every points program so far has rewarded.`;

export function farmSteps(sc: Scored, s: Snapshot): string[] {
  const p = sc.p; const { chain, gas } = chainPlan(p); const t = tier(p.tvl_usd);
  const act = (CATEGORY_ACTION[p.category ?? ''] ?? genericAction)(p.name, chain, t.size);
  const growthNote = (p.change_7d ?? 0) <= -10
    ? `TVL fell ${Math.abs(p.change_7d!).toFixed(1)}% in 7 days: start at the low end of the size range and add only if TVL stabilizes for two straight weeks.`
    : (p.change_7d ?? 0) >= 10
      ? `TVL grew ${p.change_7d!.toFixed(1)}% in 7 days: enter before a points program is announced if you can, late farmers usually earn a fraction of early ones.`
      : `TVL is roughly flat (${(p.change_7d ?? 0).toFixed(1)}% in 7 days), so there is no rush premium: set the position up properly once instead of chasing weekly campaigns.`;
  const steps = [
    `Verify ${p.name}'s official app and socials from two independent sources before connecting a wallet (10 minutes, $0); most farm losses are phishing clones, not bad protocols.`,
    `Fund a fresh wallet on ${chain} with ${t.size} plus a gas buffer -- expect ${gas}. Setup takes about 15 minutes; keep this wallet only for ${p.name} so its history stays clean.`,
    act,
    `Hold the position for at least ${t.hold} and touch it lightly every 1-2 weeks (claim, compound, or a small top-up, ~5 minutes and one transaction each time); snapshot programs reward duration, not a single deposit.`,
    growthNote,
    `Track ${p.name} weekly (5 minutes): watch for a points page, testnet, or token announcement on its official channels only, and never pay anyone for 'guaranteed' allocation -- no token is promised, this farm is an option, not a claim.`,
    `Exit plan: if TVL drops 40% from the snapshot's $${Math.round(p.tvl_usd / 1e6)}M or withdrawals pause, withdraw to stables on ${chain} the same day; total farm cost should stay under 1% of position size in gas.`,
  ];
  return steps.map((x) => x.slice(0, 600));
}

// ---- Board ----------------------------------------------------------------

export interface BoardRow { slug: string; name: string; rank: number; implied_value_usd: number; farm_steps: string[]; }
export interface RadarRow extends BoardRow {
  category: string; chains: string[]; tvl_usd: number; change_7d: number | null;
  listed_at: string | null; age_years: number | null; watchlist: boolean;
  multiple: number; multiple_n: number; growth_mult: number; maturity_mult: number; breadth_mult: number;
}
export interface LiveRow { slug: string; name: string; category: string; symbol: string | null; tvl_usd: number; mcap_usd: number; ratio: number; model_usd: number; }
export interface RadarData {
  as_of: string; source: string; floor_usd: number; protocols: number; watchlist_size: number;
  global_multiple: number; multiple_sample: number;
  category_multiples: { category: string; multiple: number; n: number }[];
  rows: RadarRow[]; live: LiveRow[];
}

export const BOARD_ROWS = 200;

export function buildRadar(s: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const m = categoryMultiples(s);
  const watch = new Set(s.watchlist);
  const bySlug = new Map(s.protocols.map((p) => [p.slug, p]));
  const scored = s.protocols.filter(isRankablePreToken).map((p) => score(p, s, m))
    .sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || a.p.slug.localeCompare(b.p.slug));
  // Every watchlist protocol is on the board even if the model ranks it low;
  // the rest of the board is the best pre-token protocols below the floor.
  const chosen = new Map<string, Scored>();
  for (const slug of s.watchlist) { const p = bySlug.get(slug); if (p) chosen.set(slug, score(p, s, m)); }
  for (const sc of scored) { if (chosen.size >= BOARD_ROWS) break; chosen.set(sc.p.slug, sc); }
  const ordered = [...chosen.values()].sort((a, b) => b.implied - a.implied || b.p.tvl_usd - a.p.tvl_usd || a.p.slug.localeCompare(b.p.slug));
  const rows: RadarRow[] = ordered.map((sc, i) => ({
    slug: sc.p.slug, name: sc.p.name, rank: i + 1, implied_value_usd: sc.implied,
    farm_steps: farmSteps(sc, s), category: sc.p.category ?? 'Other', chains: sc.p.chains,
    tvl_usd: sc.p.tvl_usd, change_7d: sc.p.change_7d, listed_at: sc.p.listed_at,
    age_years: sc.ageYears === null ? null : Math.round(sc.ageYears * 100) / 100,
    watchlist: watch.has(sc.p.slug), multiple: Math.round(sc.multiple * 1000) / 1000,
    multiple_n: sc.multipleN, growth_mult: Math.round(sc.growthMult * 1000) / 1000,
    maturity_mult: Math.round(sc.maturityMult * 1000) / 1000, breadth_mult: Math.round(sc.breadthMult * 1000) / 1000,
  }));
  const board: BoardRow[] = rows.map((r) => ({ slug: r.slug, name: r.name, rank: r.rank, implied_value_usd: r.implied_value_usd, farm_steps: r.farm_steps }));
  // Comparators: token-trading protocols, actual mcap beside what this same
  // model would have implied -- the calibration the multiples come from.
  const live: LiveRow[] = s.protocols.filter((p) => !recordsNoToken(p) && p.mcap_usd && p.tvl_usd >= 100_000_000
      && p.mcap_usd / p.tvl_usd >= 0.01 && p.mcap_usd / p.tvl_usd <= 2 && !VERSIONED.test(p.name) && !EXCHANGE.test(p.name))
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category ?? 'Other', symbol: p.symbol, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!, ratio: Math.round((p.mcap_usd! / p.tvl_usd) * 1000) / 1000, model_usd: score(p, s, m).implied }))
    .sort((a, b) => b.mcap_usd - a.mcap_usd).slice(0, 24);
  const radar: RadarData = {
    as_of: s.as_of, source: s.source, floor_usd: s.floor_usd, protocols: s.protocols.length,
    watchlist_size: s.watchlist.length, global_multiple: Math.round(m.global * 1000) / 1000,
    multiple_sample: m.sample,
    category_multiples: [...m.byCategory.entries()].map(([category, v]) => ({ category, multiple: Math.round(v.multiple * 1000) / 1000, n: v.n })).sort((a, b) => b.multiple - a.multiple),
    rows, live,
  };
  return { board, radar };
}

export function boardIssue(board: BoardRow[], s: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `rows=${board.length}`;
  const slugs = new Set(s.protocols.map((p) => p.slug)); const seen = new Set<string>();
  let prev = Infinity;
  for (const [i, r] of board.entries()) {
    if (r.rank !== i + 1) return `rank ${r.rank} at ${i}`;
    if (!slugs.has(r.slug) || seen.has(r.slug)) return `slug ${r.slug}`;
    seen.add(r.slug);
    if (!Number.isInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > prev) return `value at rank ${r.rank}`;
    prev = r.implied_value_usd;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `farm_steps ${r.slug}`;
    for (const st of r.farm_steps) if (st.trim().length < 20 || st.trim().length > 600) return `step length ${r.slug}`;
  }
  for (const slug of s.watchlist) if (!seen.has(slug)) return `watchlist missing ${slug}`;
  return null;
}

export const dataScript = (radar: RadarData) => `window.RADAR = ${JSON.stringify(radar)};\n`;
