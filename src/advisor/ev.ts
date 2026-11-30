import type { Card } from '../engine/cards.ts';
import type { LegalActions } from '../engine/types.ts';
import type { SimSamples } from './equity.ts';
import { boardStrength } from './ranges.ts';
import type { OpponentProfile } from './tracker.ts';

/**
 * Expected value of each post-flop option, the way a strong player reasons:
 *   EV(bet) = P(everyone folds) × pot + P(called) × (equity-when-called × final pot − cost)
 * "Equity when called" matters more than raw equity: opponents fold their
 * weak hands and continue with the better part of their range, so a bet is
 * only a value bet if you are still ahead of the hands that call.
 */

export interface BetOption {
  /** Total street bet ("bet 60" / "raise to 180"). */
  to: number;
  sizing: string;
  /** Probability everyone folds. */
  foldEquity: number;
  /** Your equity against the hands that continue. */
  equityCalled: number;
  ev: number;
  allIn: boolean;
}

export interface PostflopOptions {
  equityNow: number;
  check: number | null;
  call: number | null;
  bets: BetOption[];
}

export interface Responder {
  /** Can still act (not all-in). */
  canRespond: boolean;
  bet: number;
  weights: Float64Array | null;
  /** Shift of the calling threshold: negative = calls lighter (stations). */
  callShift: number;
}

/** Hands this strong (percentile on the board) tend to re-raise rather than just call. */
const RERAISE_STRENGTH = 0.93;

/** Defending cutoff: hands stronger than `eff` continue; hands exactly at it continue with `fraction`. */
interface Cut {
  eff: number;
  fraction: number;
}

function continues(eff: number, cut: Cut): number {
  if (eff < 0) return 0;
  if (eff > cut.eff) return 1;
  return eff === cut.eff ? cut.fraction : 0;
}

interface SortedRange {
  eff: number[];
  cum: number[];
  total: number;
}

function sortRange(weights: Float64Array, eff: Float64Array): SortedRange {
  const idx: number[] = [];
  for (let c = 0; c < weights.length; c++) if (weights[c] > 0 && eff[c] >= 0) idx.push(c);
  idx.sort((a, b) => eff[b] - eff[a]);
  const effs: number[] = [];
  const cum: number[] = [];
  let t = 0;
  for (const c of idx) {
    t += weights[c];
    effs.push(eff[c]);
    cum.push(t);
  }
  return { eff: effs, cum, total: t };
}

/** Cutoff so that exactly the top `share` (by weight) of a range continues, splitting ties. */
function cutoff(r: SortedRange, share: number): Cut {
  if (r.total <= 0) return { eff: 2, fraction: 0 };
  const target = share * r.total;
  let lo = 0;
  let hi = r.cum.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (r.cum[mid] < target) lo = mid + 1;
    else hi = mid;
  }
  const e = r.eff[lo];
  // weight strictly stronger than e, and weight exactly at e
  let first = lo;
  while (first > 0 && r.eff[first - 1] === e) first--;
  let last = lo;
  while (last + 1 < r.eff.length && r.eff[last + 1] === e) last++;
  const above = first > 0 ? r.cum[first - 1] : 0;
  const atTie = r.cum[last] - above;
  return { eff: e, fraction: atTie > 0 ? Math.max(0, Math.min(1, (target - above) / atTie)) : 1 };
}

/**
 * How much of its range an opponent continues with against a bet: the
 * minimum-defence frequency (pot ÷ (pot + bet)). Without a read we assume
 * they defend correctly, so pure bluffs are roughly break-even; reads shift it
 * (rocks over-fold, calling stations under-fold), and a player who already
 * bet this street is a little more committed. In a multi-way pot each player
 * defends less, so the group as a whole defends about MDF.
 */
function defendShare(pot: number, heroAdd: number, need: number, callShift: number, responders: number, alreadyBet: boolean): number {
  const mdf = Math.max(0.1, Math.min(0.95, 1 - need / Math.max(1, pot + heroAdd)));
  const tendency = Math.max(0.7, Math.min(1.25, 1 - callShift * 2 + (alreadyBet ? 0.05 : 0)));
  const group = Math.min(0.95, mdf * tendency);
  return 1 - Math.pow(1 - group, 1 / Math.max(1, responders));
}

export function callShiftFor(profile?: OpponentProfile): number {
  if (!profile || profile.hands < 6) return 0;
  if (profile.vpip > 0.38 && profile.aggression < 1.1) return -0.12;
  if (profile.vpip > 0.33) return -0.06;
  if (profile.vpip < 0.18) return 0.05;
  return 0;
}

function potLabel(f: number): string {
  if (f <= 0.36) return '⅓ pot';
  if (f <= 0.55) return '½ pot';
  if (f <= 0.7) return '⅔ pot';
  if (f <= 0.85) return '¾ pot';
  if (f <= 1.1) return 'pot';
  return `${f.toFixed(1)}× pot`;
}

export function evaluateOptions(args: {
  board: readonly Card[];
  pot: number;
  legal: LegalActions;
  equityNow: number;
  inPosition: boolean;
  responders: Responder[];
  samples: SimSamples | undefined;
  unit: number;
}): PostflopOptions {
  const { board, pot, legal, equityNow, inPosition, responders, samples, unit } = args;
  const heroBet = legal.playerBet;
  // Equity realisation when checking: strong hands extract more later, weak hands
  // often get bet off their equity; being out of position realises less.
  const realise = (inPosition ? 0.85 : 0.75) + 0.3 * equityNow;
  const out: PostflopOptions = {
    equityNow,
    check: legal.canCheck ? equityNow * pot * realise : null,
    call: legal.canCall ? equityNow * (pot + legal.callAmount) - legal.callAmount : null,
    bets: [],
  };
  if (!legal.canRaise || !samples || board.length < 3) return out;
  const live = responders.filter((r) => r.canRespond);
  if (live.length === 0) return out;

  const eff = boardStrength(board).eff;
  const raw: { to: number; sizing: string }[] = legal.canCheck
    ? [0.33, 0.5, 0.75, 1].map((f) => ({ to: heroBet + f * pot, sizing: potLabel(f) }))
    : [2.5, 3.2].map((m) => ({ to: legal.currentBet * m, sizing: `${m}× their bet` }));
  if (legal.maxRaiseTo - heroBet <= 1.6 * pot) raw.push({ to: legal.maxRaiseTo, sizing: 'all-in' });

  const sorted = responders.map((r) => (r.canRespond && r.weights ? sortRange(r.weights, eff) : null));

  const seen = new Set<number>();
  for (const cand of raw) {
    let to = Math.round(cand.to / unit) * unit;
    to = Math.min(legal.maxRaiseTo, Math.max(legal.minRaiseTo, to));
    if (to >= legal.maxRaiseTo * 0.85) to = legal.maxRaiseTo;
    if (seen.has(to)) continue;
    seen.add(to);
    const heroAdd = to - heroBet;
    const cut = responders.map((r, i): Cut => {
      const sr = sorted[i];
      if (!sr) return { eff: -1, fraction: 1 };
      return cutoff(sr, defendShare(pot, heroAdd, Math.max(0, to - r.bet), r.callShift, live.length, r.bet > 0));
    });

    let allFold = 1;
    let expectedCallers = 0;
    let needSum = 0;
    responders.forEach((r, i) => {
      if (!r.canRespond) return;
      needSum += Math.max(0, to - r.bet);
      if (!r.weights) {
        allFold *= 0;
        expectedCallers += 1;
        return;
      }
      let tw = 0;
      let fw = 0;
      for (let c = 0; c < r.weights.length; c++) {
        const w = r.weights[c];
        if (w <= 0) continue;
        tw += w;
        fw += w * (1 - continues(eff[c], cut[i]));
      }
      const fe = tw > 0 ? fw / tw : 0;
      allFold *= fe;
      expectedCallers += 1 - fe;
    });

    // Equity vs the hands that continue: re-weight each simulated run by how likely those hands call.
    // The very top of the continuing range re-raises; track it separately (unless we are all-in).
    let sw = 0;
    let ss = 0;
    let rw = 0;
    let rs = 0;
    const allIn = to === legal.maxRaiseTo;
    const k = samples.opponents;
    for (let run = 0; run < samples.runs; run++) {
      let w = 1;
      let reraise = false;
      for (let i = 0; i < k; i++) {
        const r = responders[i];
        if (!r.canRespond) continue;
        const ci = samples.combos[run * k + i];
        if (ci < 0) continue;
        w *= r.weights ? continues(eff[ci], cut[i]) : 1;
        if (!allIn && eff[ci] >= RERAISE_STRENGTH) reraise = true;
      }
      sw += w;
      ss += w * samples.share[run];
      if (reraise) {
        rw += w;
        rs += w * samples.share[run];
      }
    }
    const equityCalled = sw > 1e-9 ? ss / sw : equityNow * 0.5;
    const callersIfCalled = allFold < 1 ? expectedCallers / (1 - allFold) : 1;
    const avgNeed = needSum / live.length;
    const potIfCalled = pot + heroAdd + Math.max(1, callersIfCalled) * avgNeed;
    let calledEV = equityCalled * potIfCalled - heroAdd;
    const reraiseShare = sw > 1e-9 ? rw / sw : 0;
    if (reraiseShare > 0 && rw > 1e-9) {
      const eqVsReraise = rs / rw;
      // If we'd have to fold to a re-raise, that slice of the calling range costs us our bet.
      if (eqVsReraise < 0.45) {
        const eqFlat = sw - rw > 1e-9 ? (ss - rs) / (sw - rw) : equityCalled;
        calledEV = (1 - reraiseShare) * (eqFlat * potIfCalled - heroAdd) - reraiseShare * heroAdd;
      }
    }
    const ev = allFold * pot + (1 - allFold) * calledEV;
    out.bets.push({ to, sizing: cand.sizing, foldEquity: allFold, equityCalled, ev, allIn });
  }
  return out;
}
