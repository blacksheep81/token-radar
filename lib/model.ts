// Token Radar, model radar-2: one sealed snapshot in, one ranked board out.
//
// The board ranks every protocol that records no token and is not a wrapped,
// staked or bridged product of a token that already trades (the house rule in
// input/README.md). That is the whole pre-token universe in the snapshot:
// the 40 watchlist protocols at or above the $50M floor, the pre-token
// protocols at or above the floor the watchlist does not name, and every
// pre-token protocol below the floor. Live-token protocols are never ranked;
// they are the peer set the model prices against, and the dashboard shows
// the largest of them on their own tab.
//
// Implied value, one function of the snapshot's own figures only, no
// protocol name ever special-cased:
//
//   peer     = the category's peer multiple (see peerTable)
//   size     = (100,000,000 / max(tvl_usd, 100,000,000)) ^ 0.15, in [0.35, 1.15]
//   growth   = 1 + clamp(change_7d, -60, 120) / 100 * 0.5   (null counts as 0)
//   maturity = 0.6 + min(age_days, 1095) / 1095 * 0.4        (unlisted age: 365)
//   chains   = 1 + 0.03 * min(chains - 1, 5)
//   implied  = round(tvl_usd * peer * size * growth * maturity * chains)
//
// peer: for each category, the median market-cap-per-TVL of the live-token
// protocols in that category, each peer's ratio capped at 2.00 before the
// median, then shrunk toward the global median 0.2293 with prior weight 4,
// then clamped to [0.02, 2.00]. A category with no live peer takes 0.2293.
// A live peer must record a positive market cap: a $0 market cap is a
// token with no traded value, not a price, so it is not a peer. (That one
// reading is what puts Veda 5th at $149M; including the $0-cap peer would
// put it 7th at $127M. See README.md.)

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

export const MODEL_VERSION = 'radar-2';
export const GLOBAL_MEDIAN = 0.2293;
export const PRIOR_WEIGHT = 4;
export const PEER_MIN = 0.02;
export const PEER_MAX = 2.0;
export const RATIO_CAP = 2.0;
export const LIVE_ROWS = 24;

export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** The house pre-token rule: records no token, and is not a wrapped, staked or bridged product. */
export function isPreToken(p: SnapshotProtocol): boolean {
  if (p.gecko_id !== null || p.symbol !== null || p.mcap_usd !== null) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((x) => p.name.startsWith(x))) return false;
  return true;
}

/** Whole days from `listedAt` to `asOf`; null when the protocol was never listed. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

export interface PeerInfo {
  category: string;
  peer_count: number;
  median: number;
  multiple: number;
}

/** Median of a non-empty sorted list (the mean of the two middles when even). */
function medianOf(sorted: number[]): number {
  const n = sorted.length;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Every category's peer multiple. Peers are the protocols that record a
 * positive market cap (mcap_usd > 0) and a positive TVL; each peer's
 * market-cap-per-TVL is capped at 2.00 before the median, the median is
 * shrunk toward GLOBAL_MEDIAN with PRIOR_WEIGHT, and the result is
 * clamped to [PEER_MIN, PEER_MAX].
 */
export function peerTable(snapshot: Snapshot): PeerInfo[] {
  const byCategory = new Map<string, number[]>();
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.mcap_usd <= 0 || p.tvl_usd <= 0) continue;
    const ratio = Math.min(p.mcap_usd / p.tvl_usd, RATIO_CAP);
    const key = p.category ?? 'Uncategorised';
    const list = byCategory.get(key) ?? [];
    list.push(ratio);
    byCategory.set(key, list);
  }
  const out: PeerInfo[] = [];
  for (const [category, ratios] of [...byCategory.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    ratios.sort((a, b) => a - b);
    const med = medianOf(ratios);
    const shrunk = (ratios.length * med + PRIOR_WEIGHT * GLOBAL_MEDIAN) / (ratios.length + PRIOR_WEIGHT);
    // No rounding here: the board and the page must recompute the same
    // implied value from the same multiple, to the dollar.
    out.push({ category, peer_count: ratios.length, median: med, multiple: Math.min(PEER_MAX, Math.max(PEER_MIN, shrunk)) });
  }
  return out;
}

/** The peer multiple for one category, or the global median when it has no live peer. */
export function peerFor(peers: PeerInfo[], category: string | null): number {
  const key = category ?? 'Uncategorised';
  const hit = peers.find((p) => p.category === key);
  return hit === undefined ? GLOBAL_MEDIAN : hit.multiple;
}

export interface ImpliedBreakdown {
  peer: number;
  size_multiplier: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  chains_multiplier: number;
  age_days: number | null;
}

/** The five multipliers and the implied value one protocol gets. */
export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  peers: PeerInfo[],
): { implied: number; breakdown: ImpliedBreakdown } {
  const peer = peerFor(peers, p.category);
  const size = Math.min(1.15, Math.max(0.35, (100_000_000 / Math.max(p.tvl_usd, 100_000_000)) ** 0.15));
  const change = p.change_7d === null || !Number.isFinite(p.change_7d) ? 0 : Math.min(120, Math.max(-60, p.change_7d));
  const growth = 1 + (change / 100) * 0.5;
  const age = ageDays(asOf, p.listed_at);
  const ageForModel = age ?? 365;
  const maturity = 0.6 + (Math.min(ageForModel, 1095) / 1095) * 0.4;
  const chains = 1 + 0.03 * Math.min(p.chains.length - 1, 5);
  const implied = Math.max(1, Math.round(p.tvl_usd * peer * size * growth * maturity * chains));
  return {
    implied,
    breakdown: {
      peer,
      size_multiplier: size,
      growth_multiplier: growth,
      maturity_multiplier: maturity,
      chains_multiplier: chains,
      age_days: age,
    },
  };
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  peer_multiple: number;
  model: ImpliedBreakdown;
  farm_steps: string[];
}

/** A live-token protocol, shown on its own tab at its market value, never ranked. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number;
  change_7d: number | null;
}

/** Everything the dashboard renders, from the snapshot. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  live_size: number;
  peers: PeerInfo[];
  rows: BoardRow[];
  live: LiveRow[];
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** Farm capital, $50-$250, scaled by the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** Hold, 30-60 days, scaled by age: younger protocols get the longer window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 45;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The main position for the protocol's category, in words a farmer can follow. */
function mainActionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('onchain capital')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy`;
  if (c.includes('liquid')) return `Deposit $${capital} of the liquid asset into ${name} on ${chain} and keep the receipt`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open`;
}

/** A second, different feature of the same protocol, so the farm is not one click. */
function secondActionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  const small = Math.max(10, Math.round(capital / 5));
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Borrow $${small} against the supplied collateral on ${name} and repay it within a week, so the account shows both sides of the market`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Swap $${small} through ${name} on ${chain} in a separate transaction, so the wallet shows trading as well as liquidity`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Close the hedge on ${name} and open one more small position the following week, so the account shows repeat use`;
  if (c.includes('prediction')) return `Settle one market on ${name} and place a second, smaller position on a different outcome`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('onchain capital')) return `Move $${small} into a second ${name} vault on a different chain, so the farm spans two of its vaults`;
  if (c.includes('stable')) return `Swap $${small} of the stable asset back to USDC through ${name} on ${chain}, so the wallet shows both directions`;
  if (c.includes('bridge')) return `Bridge $${small} back to the starting chain through ${name}, so the wallet shows a round trip`;
  if (c.includes('staking') || c.includes('restak')) return `Claim or restake the staking rewards ${name} shows for the position, even if the amount is small`;
  if (c.includes('rwa')) return `Check ${name}'s yield report for the position and add $${small} to the same asset a week later`;
  if (c.includes('insurance')) return `Read ${name}'s cover terms for the policy and file the policy number in the farm log`;
  return `Use a second feature of ${name} on ${chain} for $${small}, such as its swap, vote or rewards page, so the wallet is not a single deposit`;
}

export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One step as a single string: action, cost, time; kept inside 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text}. Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/**
 * A protocol's farm plan: 7 steps, each stating its cost and its time,
 * derived from the protocol's own record (category, chains, TVL, age).
 * A template, not a live check: it does not verify the protocol runs a
 * points program, and it never promises a token.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const gas = capital >= 150 ? 8 : 4;
  return [
    { text: 'Open a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
    { text: mainActionFor(p, capital, chain), cost: `$${capital} of capital and about $${gas} of gas`, time: '15 minutes to set up' },
    { text: secondActionFor(p, capital, chain), cost: `about $${Math.max(10, Math.round(capital / 5))} of capital and about $3 of gas`, time: '15 minutes' },
    { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote', cost: 'about $2 of gas a week', time: '10 minutes a week' },
    { text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot`, cost: `the $${capital} stays in the position`, time: `${hold} days` },
    { text: `Before you withdraw, open ${p.name}'s own points or rewards page and claim only from the link it publishes`, cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
    { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it', cost: 'nothing but the log', time: '5 minutes' },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token tab. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains, tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd!, change_7d: p.change_7d }));
}

/** Every pre-token protocol, scored and ranked 1..N by implied value. */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const peers = peerTable(snapshot);
  const scored = snapshot.protocols
    .filter(isPreToken)
    .map((p) => {
      const { implied, breakdown } = impliedValue(p, snapshot.as_of, peers);
      return { p, implied, breakdown };
    });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.breakdown.age_days,
    implied_value_usd: s.implied,
    peer_multiple: s.breakdown.peer,
    model: s.breakdown,
    farm_steps: farmSteps(s.p, s.breakdown.age_days).map(stepText),
  }));
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot);
  const peers = peerTable(snapshot);
  const live = liveRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    live_size: live.length,
    peers,
    rows: board,
    live,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** Why a board is not one the gate will take, or null. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'the board repeats a slug';
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > 100_000_000_000_000) {
      return `${r.slug} has implied value ${r.implied_value_usd}`;
    }
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}

/** The dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
