import type { Card } from '../engine/cards.ts';
import { evaluate } from '../engine/evaluator.ts';
import { COMBO_A, COMBO_B, COMBO_INDEX, NUM_COMBOS } from './combos.ts';

/**
 * Monte Carlo equity: deal out the unknown cards thousands of times, sampling
 * each opponent's hole cards from their weighted range, and count how often
 * each player wins (ties split). Players who are yet to act pre-flop only
 * join the pot with their `participation` probability, so the result is a
 * realistic "chance to win this pot".
 */

export interface SimOpponent {
  seat: number;
  /** Face-up cards (e.g. tabled in an all-in); overrides the range. */
  known?: readonly Card[] | null;
  /** Weight per combo (length 1326). Omit for a uniformly random hand. */
  weights?: Float64Array | null;
  participation?: number;
}

export interface SimResult {
  iterations: number;
  /** Hero's share of the pot on average (wins + split shares). */
  equity: number;
  win: number;
  tie: number;
  /** Equity when at least one opponent contests the pot. */
  equityContested: number;
  /** Share of runs where nobody else continued (pre-flop only). */
  uncontested: number;
  opponents: { seat: number; equity: number }[];
  /** Distribution of hero's final hand category (index = category). */
  finalCategories: number[];
  /** Per-run detail (only with recordSamples) for re-weighting, e.g. "equity when called". */
  samples?: SimSamples;
}

export interface SimSamples {
  runs: number;
  /** Hero's share of the pot in each run. */
  share: Float32Array;
  /** combos[run * opponents + o] = sampled combo index, -1 = not in the pot, -2 = known cards. */
  combos: Int16Array;
  opponents: number;
}

interface Sampler {
  seat: number;
  known: Card[] | null;
  idx: Int16Array;
  cum: Float64Array;
  total: number;
  participation: number;
}

function makeRng(seed: number): () => number {
  let x = seed >>> 0 || 0x9e3779b9;
  return () => {
    x ^= x << 13;
    x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5;
    x >>>= 0;
    return x / 4294967296;
  };
}

const now = (): number => (typeof performance !== 'undefined' ? performance.now() : Date.now());

export function simulate(
  hero: readonly Card[],
  board: readonly Card[],
  opponents: readonly SimOpponent[],
  opts: { iterations?: number; timeBudgetMs?: number; seed?: number; recordSamples?: boolean } = {},
): SimResult {
  const maxIter = opts.iterations ?? 4000;
  const k = opponents.length;
  const recShare = opts.recordSamples ? new Float32Array(maxIter) : null;
  const recCombo = opts.recordSamples ? new Int16Array(maxIter * k) : null;
  const budget = opts.timeBudgetMs ?? 120;
  const rand = makeRng(opts.seed ?? (Math.random() * 2 ** 32) >>> 0);

  const dead = new Uint8Array(52);
  for (const c of hero) dead[c] = 1;
  for (const c of board) dead[c] = 1;
  for (const o of opponents) if (o.known) for (const c of o.known) dead[c] = 1;

  const samplers: Sampler[] = opponents.map((o) => {
    if (o.known && o.known.length === 2) {
      return { seat: o.seat, known: [...o.known], idx: new Int16Array(0), cum: new Float64Array(0), total: 0, participation: 1 };
    }
    const idx: number[] = [];
    const cumArr: number[] = [];
    let total = 0;
    for (let i = 0; i < NUM_COMBOS; i++) {
      if (dead[COMBO_A[i]] || dead[COMBO_B[i]]) continue;
      const w = o.weights ? o.weights[i] : 1;
      if (w <= 0) continue;
      total += w;
      idx.push(i);
      cumArr.push(total);
    }
    if (total <= 0) {
      for (let i = 0; i < NUM_COMBOS; i++) {
        if (dead[COMBO_A[i]] || dead[COMBO_B[i]]) continue;
        total += 1;
        idx.push(i);
        cumArr.push(total);
      }
    }
    return {
      seat: o.seat,
      known: null,
      idx: Int16Array.from(idx),
      cum: Float64Array.from(cumArr),
      total,
      participation: o.participation ?? 1,
    };
  });

  const deck: Card[] = [];
  for (let c = 0; c < 52; c++) if (!dead[c]) deck.push(c);

  const used = new Uint32Array(52);
  let stamp = 0;
  const need = 5 - board.length;
  const runBoard = new Array<Card>(5);
  for (let i = 0; i < board.length; i++) runBoard[i] = board[i];
  const hand = new Array<Card>(7);
  const oppCards = new Array<Card>(opponents.length * 2);
  const inPot = new Uint8Array(opponents.length);
  const oppShare = new Float64Array(opponents.length);
  const oppScore = new Float64Array(opponents.length);
  const cats = new Array<number>(9).fill(0);

  let heroShare = 0;
  let wins = 0;
  let ties = 0;
  let contestedRuns = 0;
  let contestedShare = 0;
  let iter = 0;
  const start = now();

  for (; iter < maxIter; iter++) {
    if ((iter & 255) === 255 && now() - start > budget) break;
    stamp++;

    // Opponent hole cards
    let contested = 0;
    for (let o = 0; o < samplers.length; o++) {
      const sp = samplers[o];
      if (sp.known) {
        oppCards[2 * o] = sp.known[0];
        oppCards[2 * o + 1] = sp.known[1];
        inPot[o] = 1;
        contested++;
        if (recCombo) recCombo[iter * k + o] = -2;
        continue;
      }
      if (sp.participation < 1 && rand() >= sp.participation) {
        inPot[o] = 0;
        if (recCombo) recCombo[iter * k + o] = -1;
        continue;
      }
      inPot[o] = 1;
      contested++;
      let a = -1;
      let b = -1;
      let picked = -1;
      for (let tries = 0; tries < 40; tries++) {
        const r = rand() * sp.total;
        let lo = 0;
        let hi = sp.cum.length - 1;
        while (lo < hi) {
          const mid = (lo + hi) >> 1;
          if (sp.cum[mid] < r) lo = mid + 1;
          else hi = mid;
        }
        const ci = sp.idx[lo];
        const ca = COMBO_A[ci];
        const cb = COMBO_B[ci];
        if (used[ca] !== stamp && used[cb] !== stamp) {
          a = ca;
          b = cb;
          picked = ci;
          break;
        }
      }
      if (recCombo) recCombo[iter * k + o] = picked;
      if (a < 0) {
        // Range exhausted by other players' cards: fall back to any two live cards.
        do a = deck[(rand() * deck.length) | 0];
        while (used[a] === stamp);
        used[a] = stamp;
        do b = deck[(rand() * deck.length) | 0];
        while (used[b] === stamp);
        picked = COMBO_INDEX[a * 52 + b];
      }
      used[a] = stamp;
      used[b] = stamp;
      oppCards[2 * o] = a;
      oppCards[2 * o + 1] = b;
    }

    // Complete the board
    for (let k = 0; k < need; k++) {
      let c: Card;
      do c = deck[(rand() * deck.length) | 0];
      while (used[c] === stamp);
      used[c] = stamp;
      runBoard[board.length + k] = c;
    }
    for (let k = 0; k < 5; k++) hand[2 + k] = runBoard[k];

    hand[0] = hero[0];
    hand[1] = hero[1];
    const hs = evaluate(hand, 7);
    cats[hs >> 20]++;
    let best = hs;
    for (let o = 0; o < samplers.length; o++) {
      if (!inPot[o]) continue;
      hand[0] = oppCards[2 * o];
      hand[1] = oppCards[2 * o + 1];
      const s = evaluate(hand, 7);
      oppScore[o] = s;
      if (s > best) best = s;
    }
    let winners = hs === best ? 1 : 0;
    for (let o = 0; o < samplers.length; o++) if (inPot[o] && oppScore[o] === best) winners++;
    const share = 1 / winners;
    if (recShare) recShare[iter] = hs === best ? share : 0;
    if (hs === best) {
      heroShare += share;
      if (winners === 1) wins++;
      else ties++;
      if (contested) contestedShare += share;
    }
    if (contested) contestedRuns++;
    for (let o = 0; o < samplers.length; o++) if (inPot[o] && oppScore[o] === best) oppShare[o] += share;
  }

  const n = Math.max(iter, 1);
  return {
    iterations: iter,
    equity: heroShare / n,
    win: wins / n,
    tie: ties / n,
    equityContested: contestedRuns ? contestedShare / contestedRuns : heroShare / n,
    uncontested: 1 - contestedRuns / n,
    opponents: samplers.map((s, o) => ({ seat: s.seat, equity: oppShare[o] / n })),
    finalCategories: cats.map((c) => c / n),
    samples: recShare && recCombo ? { runs: iter, share: recShare, combos: recCombo, opponents: k } : undefined,
  };
}

/** Quick equity vs N uniformly random hands (the "raw" strength of your cards). */
export function equityVsRandom(hero: readonly Card[], board: readonly Card[], opponents: number, iterations = 1500): number {
  const opps: SimOpponent[] = Array.from({ length: Math.max(1, opponents) }, (_, i) => ({ seat: -1 - i }));
  return simulate(hero, board, opps, { iterations, timeBudgetMs: 40 }).equity;
}
