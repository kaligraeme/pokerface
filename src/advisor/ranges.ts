import { type Card, rankOf, suitOf } from '../engine/cards.ts';
import { CATEGORY_NAMES, evaluate, STRAIGHT_HIGH } from '../engine/evaluator.ts';
import type { Street } from '../engine/types.ts';
import type { PlayerView } from '../engine/view.ts';
import { analyzeHand, TIER_ORDER } from './analysis.ts';
import { openRange, shoveRange } from './charts.ts';
import { CLASS_INFO, COMBO_A, COMBO_B, COMBO_CLASS, NUM_CLASSES, NUM_COMBOS } from './combos.ts';
import { type AnnotatedAction, streetLine, type StreetLine } from './history.ts';
import { playersBehindPreflop } from './order.ts';
import { CLASS_MID, pct, rangeShorthand } from './preflop.ts';
import type { OpponentProfile } from './tracker.ts';

/**
 * Opponent range modelling — a Bayesian-style read built ONLY from public
 * information: position, pre-flop action, the betting line on each street and
 * observed tendencies. Each of the 1326 possible hole-card combos gets a
 * weight; hands that don't fit the story get down-weighted.
 */

export type PreflopKind =
  | 'unacted'
  | 'blind-check'
  | 'complete'
  | 'limp'
  | 'open'
  | 'iso'
  | 'call'
  | 'call3bet'
  | '3bet'
  | '4bet'
  | 'shove';

export interface PreflopRead {
  kind: PreflopKind;
  /** Approximate top-X fraction of hands. */
  width: number;
  /** Probability this player ends up contesting the pot (only < 1 for players yet to act pre-flop). */
  participation: number;
  label: string;
  premiumCut: number;
  premiumFactor: number;
}

export interface RangeModel {
  seat: number;
  weights: Float64Array;
  participation: number;
  preflop: PreflopRead;
  lines: Partial<Record<Street, StreetLine>>;
  /** e.g. "Opened from CO (top 29%); bet flop, called turn" */
  description: string;
  /** Pre-flop range in chart notation. */
  shorthand: string;
}

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export function readPreflop(acts: readonly AnnotatedAction[], view: PlayerView, seat: number, profile?: OpponentProfile): PreflopRead {
  const sv = view.seats[seat];
  const pos = sv?.position ?? 'MP';
  // Only trust tendencies once there is a reasonable sample.
  const known = profile && profile.hands >= 8 ? profile : undefined;
  const vAdj = known ? clamp(known.vpip / 0.26, 0.5, 2.4) : 1;
  const rAdj = known ? clamp(known.pfr / 0.17, 0.4, 2.6) : 1;
  const pre = acts.filter((a) => a.street === 'preflop');
  const mine = pre.filter((a) => a.seat === seat && a.voluntary);
  const read = (kind: PreflopKind, width: number, label: string, participation = 1, premiumCut = 0, premiumFactor = 1): PreflopRead => ({
    kind,
    width: clamp(width, 0.01, 1),
    participation,
    label,
    premiumCut,
    premiumFactor,
  });

  if (mine.length === 0) {
    if (view.phase !== 'preflop') return read('blind-check', 1, 'Saw the flop for free (blind)', 1, 0.08, 0.35);
    const base = pos === 'BB' ? 0.33 : pos === 'SB' ? 0.14 : 0.11;
    const w = clamp(base * vAdj, 0.04, 0.9);
    return read('unacted', w, `Yet to act — likely continues with ~${pct(w)} of hands`, w);
  }

  const aggs = mine.filter((a) => a.aggressive);
  const last = mine[mine.length - 1];
  const stackBB = ((sv?.stack ?? 0) + (sv?.committed ?? 0)) / view.blinds.bigBlind;

  if (aggs.length) {
    const agg = aggs[aggs.length - 1];
    if (last !== agg && !last.aggressive && (last.kind === 'call' || last.kind === 'allin')) {
      return read('call3bet', 0.07 * rAdj, 'Raised, then called a re-raise', 1, 0.02, 0.5);
    }
    if (agg.kind === 'allin' && stackBB <= 18 && agg.raisesBefore <= 1) {
      const w = shoveRange(stackBB, pos, 3) * (agg.raisesBefore === 0 ? 1 : 0.5);
      return read('shove', w, `Shoved ${Math.round(stackBB)} BB all-in`);
    }
    if (agg.raisesBefore === 0) {
      const limped = pre.some((a) => a.voluntary && a.kind === 'call' && a.raisesBefore === 0 && a.seat !== seat && pre.indexOf(a) < pre.indexOf(agg));
      const w = openRange(playersBehindPreflop(view, seat), view.dealtIn.length === 2) * rAdj * (limped ? 0.75 : 1);
      return read(limped ? 'iso' : 'open', w, limped ? `Raised over limpers from ${pos}` : `Opened from ${pos}`);
    }
    if (agg.raisesBefore === 1) return read('3bet', 0.055 * rAdj, 'Re-raised (3-bet) pre-flop');
    return read('4bet', 0.025 * Math.sqrt(rAdj), 'Made a 4-bet or more pre-flop');
  }

  if (last.kind === 'check') return read('blind-check', 1, 'Checked the big blind', 1, 0.08, 0.35);
  if (last.raisesBefore === 0) {
    if (pos === 'SB') return read('complete', 0.6 * vAdj, 'Completed the small blind', 1, 0.06, 0.3);
    return read('limp', 0.3 * vAdj, `Limped from ${pos}`, 1, 0.04, 0.3);
  }
  if (last.raisesBefore === 1) {
    const w = (pos === 'BB' ? 0.34 : pos === 'SB' ? 0.13 : 0.15) * vAdj;
    return read('call', w, pos === 'BB' ? 'Defended the big blind' : `Called a raise from ${pos}`, 1, 0.025, 0.45);
  }
  return read('call3bet', 0.07 * vAdj, 'Called a 3-bet', 1, 0.015, 0.5);
}

export function classWeights(r: PreflopRead): Float64Array {
  const w = new Float64Array(NUM_CLASSES);
  for (let id = 0; id < NUM_CLASSES; id++) {
    const m = CLASS_MID[id];
    let x = m <= r.width ? 1 : m <= r.width * 1.35 ? 1 - (m - r.width) / (0.35 * r.width) : 0;
    if (m <= r.premiumCut) x *= r.premiumFactor;
    w[id] = x;
  }
  return w;
}

// ─── Board strength cache ───────────────────────────────────────────────────

export interface BoardStrength {
  /** Raw evaluator score per combo (-1 = blocked by the board). */
  score: Float64Array;
  /** Effective strength 0-1: percentile among all combos, raised for good draws. */
  eff: Float64Array;
  /** Made-hand tier per combo (index into TIER_ORDER), computed lazily. */
  tier: Int8Array | null;
}

const strengthCache = new Map<string, BoardStrength>();

export function boardStrength(board: readonly Card[]): BoardStrength {
  const key = board.join(',');
  const hit = strengthCache.get(key);
  if (hit) return hit;
  const score = new Float64Array(NUM_COMBOS).fill(-1);
  const eff = new Float64Array(NUM_COMBOS).fill(-1);
  const boardSet = new Set(board);
  const buf = new Array<number>(2 + board.length);
  board.forEach((c, i) => (buf[2 + i] = c));
  const valid: number[] = [];
  for (let i = 0; i < NUM_COMBOS; i++) {
    const a = COMBO_A[i];
    const b = COMBO_B[i];
    if (boardSet.has(a) || boardSet.has(b)) continue;
    buf[0] = a;
    buf[1] = b;
    score[i] = evaluate(buf, buf.length);
    valid.push(i);
  }
  valid.sort((x, y) => score[x] - score[y]);
  const n = valid.length;
  for (let k = 0; k < n; ) {
    let j = k;
    while (j + 1 < n && score[valid[j + 1]] === score[valid[k]]) j++;
    const p = n > 1 ? (k + j) / 2 / (n - 1) : 1;
    for (let t = k; t <= j; t++) eff[valid[t]] = p;
    k = j + 1;
  }

  if (board.length < 5) {
    const suitCount = [0, 0, 0, 0];
    let bmask = 0;
    for (const c of board) {
      suitCount[suitOf(c)]++;
      bmask |= 1 << rankOf(c);
    }
    for (const i of valid) {
      const a = COMBO_A[i];
      const b = COMBO_B[i];
      const sa = suitOf(a);
      const sb = suitOf(b);
      const fa = suitCount[sa] + 1 + (sb === sa ? 1 : 0);
      const fb = sb === sa ? fa : suitCount[sb] + 1;
      const fd = fa === 4 || fb === 4;
      const mask = bmask | (1 << rankOf(a)) | (1 << rankOf(b));
      let k = 0;
      if (STRAIGHT_HIGH[mask] < 0) {
        for (let r = 0; r < 13; r++) {
          if (mask & (1 << r)) continue;
          if (STRAIGHT_HIGH[mask | (1 << r)] >= 0 && STRAIGHT_HIGH[bmask | (1 << r)] < 0) k++;
        }
      }
      let bonus = 0;
      if (fd && k >= 1) bonus = 0.85;
      else if (fd) bonus = 0.68;
      else if (k >= 2) bonus = 0.62;
      else if (k === 1) bonus = 0.42;
      if (board.length === 4) bonus *= 0.85; // one card to come
      if (bonus > eff[i]) eff[i] = bonus;
    }
  }

  const res: BoardStrength = { score, eff, tier: null };
  if (strengthCache.size > 24) strengthCache.clear();
  strengthCache.set(key, res);
  return res;
}

function tiers(board: readonly Card[], bs: BoardStrength): Int8Array {
  if (bs.tier) return bs.tier;
  const t = new Int8Array(NUM_COMBOS).fill(-1);
  for (let i = 0; i < NUM_COMBOS; i++) {
    if (bs.score[i] < 0) continue;
    t[i] = TIER_ORDER[analyzeHand([COMBO_A[i], COMBO_B[i]], board).tier];
  }
  bs.tier = t;
  return t;
}

function lineMultiplier(line: StreetLine, e: number, profile?: OpponentProfile): number {
  let m: number;
  switch (line) {
    case 'raise':
      m = 0.06 + 0.94 * e * e * e;
      break;
    case 'bet':
      m = 0.14 + 0.86 * e * e;
      break;
    case 'call':
      m = e < 0.2 ? 0.15 : e < 0.35 ? 0.5 : e > 0.93 ? 0.6 : 1;
      if (profile && profile.aggression < 0.8 && e < 0.35) m = Math.max(m, 0.45); // stations call light
      break;
    case 'check':
      m = e > 0.88 ? 0.45 : 1;
      break;
    default:
      m = 1;
  }
  if (profile && profile.aggression > 1.8 && (line === 'bet' || line === 'raise')) m = m * 0.7 + 0.3; // bluffs more
  return m;
}

const STREET_LEN: [Street, number][] = [
  ['flop', 3],
  ['turn', 4],
  ['river', 5],
];

export function modelRange(
  view: PlayerView,
  seat: number,
  acts: readonly AnnotatedAction[],
  dead: readonly Card[],
  profile?: OpponentProfile,
): RangeModel {
  const pre = readPreflop(acts, view, seat, profile);
  const cw = classWeights(pre);
  const w = new Float64Array(NUM_COMBOS);
  const deadSet = new Set(dead);
  for (let i = 0; i < NUM_COMBOS; i++) {
    if (deadSet.has(COMBO_A[i]) || deadSet.has(COMBO_B[i])) continue;
    w[i] = cw[COMBO_CLASS[i]];
  }
  const lines: Partial<Record<Street, StreetLine>> = {};
  const lineText: string[] = [];
  for (const [st, len] of STREET_LEN) {
    if (view.board.length < len) break;
    const line = streetLine(acts, seat, st);
    lines[st] = line;
    if (line === 'none' || line === 'fold') continue;
    lineText.push(`${line === 'raise' ? 'raised' : line === 'bet' ? 'bet' : line === 'call' ? 'called' : 'checked'} the ${st}`);
    const bs = boardStrength(view.board.slice(0, len));
    for (let i = 0; i < NUM_COMBOS; i++) {
      if (w[i] === 0) continue;
      const e = bs.eff[i];
      w[i] = e < 0 ? 0 : w[i] * lineMultiplier(line, e, profile);
    }
  }
  let total = 0;
  for (let i = 0; i < NUM_COMBOS; i++) total += w[i];
  if (total <= 1e-9) {
    for (let i = 0; i < NUM_COMBOS; i++) w[i] = deadSet.has(COMBO_A[i]) || deadSet.has(COMBO_B[i]) ? 0 : 1;
  }
  const widthText = pre.kind === 'blind-check' || pre.width >= 0.99 ? 'any two cards' : `~top ${pct(pre.width)}`;
  const description = `${pre.label} (${widthText})${lineText.length ? '; ' + lineText.join(', ') : ''}`;
  return {
    seat,
    weights: w,
    participation: pre.participation,
    preflop: pre,
    lines,
    description,
    shorthand: pre.width >= 0.99 ? 'Any two cards' : rangeShorthand((id) => cw[id] >= 0.5, 10),
  };
}

export interface Bucket {
  label: string;
  share: number;
}

const TIER_BUCKETS: { label: string; tiers: number[] }[] = [
  { label: 'Monster (two pair+, sets, straights, flushes)', tiers: [TIER_ORDER.monster] },
  { label: 'Strong (overpair / top pair good kicker)', tiers: [TIER_ORDER.strong] },
  { label: 'Medium pair', tiers: [TIER_ORDER.medium] },
  { label: 'Drawing', tiers: [TIER_ORDER.draw] },
  { label: 'Weak / nothing', tiers: [TIER_ORDER.weak, TIER_ORDER.air] },
];

/** What a weighted range looks like right now, grouped into readable buckets. */
export function holdingsBreakdown(weights: Float64Array, board: readonly Card[]): Bucket[] {
  const sums = new Map<string, number>();
  let total = 0;
  if (board.length >= 3) {
    const t = tiers(board, boardStrength(board));
    for (let i = 0; i < NUM_COMBOS; i++) {
      const w = weights[i];
      if (w <= 0 || t[i] < 0) continue;
      const b = TIER_BUCKETS.find((x) => x.tiers.includes(t[i]))!;
      sums.set(b.label, (sums.get(b.label) ?? 0) + w);
      total += w;
    }
  } else {
    for (let i = 0; i < NUM_COMBOS; i++) {
      const w = weights[i];
      if (w <= 0) continue;
      const c = CLASS_INFO[COMBO_CLASS[i]];
      const label =
        c.pair && c.hi >= 8
          ? 'Big pairs (TT+)'
          : c.pair
            ? 'Small & medium pairs'
            : c.lo >= 8
              ? 'Broadway cards (AK, KQ, QJ…)'
              : c.hi === 12
                ? 'Other aces'
                : c.suited
                  ? 'Suited connectors & suited hands'
                  : 'Other offsuit hands';
      sums.set(label, (sums.get(label) ?? 0) + w);
      total += w;
    }
  }
  if (total <= 0) return [];
  return [...sums.entries()].map(([label, s]) => ({ label, share: s / total })).sort((a, b) => b.share - a.share);
}

export interface ThreatSummary {
  /** Chance this range is currently ahead of `heroScore` (no more cards). */
  aheadNow: number;
  /** Categories in the range that currently beat you. */
  beatenBy: Bucket[];
}

export function threatsAgainst(heroScore: number, weights: Float64Array, board: readonly Card[]): ThreatSummary {
  const bs = boardStrength(board);
  let total = 0;
  let ahead = 0;
  const byCat = new Map<string, number>();
  for (let i = 0; i < NUM_COMBOS; i++) {
    const w = weights[i];
    const s = bs.score[i];
    if (w <= 0 || s < 0) continue;
    total += w;
    if (s > heroScore) {
      ahead += w;
      const cat = s >> 20;
      const label = cat === heroScore >> 20 ? `Better ${CATEGORY_NAMES[cat].toLowerCase()}` : CATEGORY_NAMES[cat];
      byCat.set(label, (byCat.get(label) ?? 0) + w);
    }
  }
  if (total <= 0) return { aheadNow: 0, beatenBy: [] };
  return {
    aheadNow: ahead / total,
    beatenBy: [...byCat.entries()].map(([label, s]) => ({ label, share: s / total })).sort((a, b) => b.share - a.share),
  };
}
