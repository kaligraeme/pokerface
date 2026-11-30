import { type Card, makeCard, RANK_NAMES, RANK_PLURALS, rankOf, SUIT_SYMBOLS, suitOf } from '../engine/cards.ts';
import { describeScore, evaluate, STRAIGHT_HIGH } from '../engine/evaluator.ts';

/**
 * Hand-reading helpers: what you have *relative to the board* (top pair,
 * overpair, set, nut flush …), what you're drawing to, and how coordinated
 * ("wet") the board is. Used for explanations, opponent range modelling and
 * the strategy playbook.
 */

export type Tier = 'air' | 'weak' | 'draw' | 'medium' | 'strong' | 'monster';
export const TIER_ORDER: Record<Tier, number> = { air: 0, weak: 1, draw: 2, medium: 3, strong: 4, monster: 5 };
export const TIER_LABEL: Record<Tier, string> = {
  air: 'Nothing yet',
  weak: 'Weak',
  draw: 'Drawing',
  medium: 'Medium strength',
  strong: 'Strong',
  monster: 'Monster',
};

export interface DrawInfo {
  flushDraw: boolean;
  nutFlushDraw: boolean;
  oesd: boolean;
  gutshot: boolean;
  backdoorFlush: boolean;
  /** Hole cards higher than every board card (only counted with no pair). */
  overcards: number;
  /** Cards that complete a straight or flush for you. */
  outs: number;
  outCards: Card[];
  labels: string[];
}

export interface MadeHand {
  score: number;
  category: number;
  tier: Tier;
  /** Relative description: "Top pair, good kicker", "Set of Sevens", "Nut flush" … */
  label: string;
  /** Absolute description: "Pair of Kings". */
  handName: string;
  draws: DrawInfo;
}

const NO_DRAWS: DrawInfo = {
  flushDraw: false,
  nutFlushDraw: false,
  oesd: false,
  gutshot: false,
  backdoorFlush: false,
  overcards: 0,
  outs: 0,
  outCards: [],
  labels: [],
};

function rankMask(cards: readonly Card[]): number {
  let m = 0;
  for (const c of cards) m |= 1 << rankOf(c);
  return m;
}

export function findDraws(hole: readonly Card[], board: readonly Card[], score = evaluate([...hole, ...board])): DrawInfo {
  if (board.length < 3 || board.length >= 5) return { ...NO_DRAWS, labels: [] };
  const cat = score >> 20;
  const all = [...hole, ...board];
  const seen = new Set(all);
  const out = new Set<Card>();
  const labels: string[] = [];
  let flushDraw = false;
  let nutFlushDraw = false;
  let backdoorFlush = false;

  for (let s = 0; s < 4; s++) {
    const allCount = all.filter((c) => suitOf(c) === s).length;
    const holeCount = hole.filter((c) => suitOf(c) === s).length;
    if (cat < 5 && allCount === 4 && holeCount >= 1) {
      flushDraw = true;
      let nutRank = 12;
      while (nutRank >= 0 && board.includes(makeCard(nutRank, s))) nutRank--;
      nutFlushDraw = hole.includes(makeCard(nutRank, s));
      for (let r = 0; r < 13; r++) {
        const c = makeCard(r, s);
        if (!seen.has(c)) out.add(c);
      }
    }
    if (board.length === 3 && allCount === 3 && holeCount === 2) backdoorFlush = true;
  }

  let oesd = false;
  let gutshot = false;
  if (cat < 4) {
    const mask = rankMask(all);
    const bmask = rankMask(board);
    const straightRanks: number[] = [];
    for (let r = 0; r < 13; r++) {
      if (mask & (1 << r)) continue;
      if (STRAIGHT_HIGH[mask | (1 << r)] >= 0 && STRAIGHT_HIGH[bmask | (1 << r)] < 0) straightRanks.push(r);
    }
    if (straightRanks.length >= 2) oesd = true;
    else if (straightRanks.length === 1) gutshot = true;
    for (const r of straightRanks)
      for (let s = 0; s < 4; s++) {
        const c = makeCard(r, s);
        if (!seen.has(c)) out.add(c);
      }
  }

  const topBoard = Math.max(...board.map(rankOf));
  const overcards = cat === 0 ? hole.filter((c) => rankOf(c) > topBoard).length : 0;

  if (flushDraw && (oesd || gutshot)) labels.push(`Combo draw: ${nutFlushDraw ? 'nut ' : ''}flush + ${oesd ? 'open-ended' : 'gutshot'} straight`);
  else if (flushDraw) labels.push(nutFlushDraw ? 'Nut flush draw' : 'Flush draw');
  else if (oesd) labels.push('Open-ended straight draw');
  else if (gutshot) labels.push('Gutshot straight draw');
  if (backdoorFlush && !flushDraw) labels.push('Backdoor flush draw');
  if (overcards === 2) labels.push('Two overcards');
  else if (overcards === 1 && labels.length === 0) labels.push('One overcard');

  return {
    flushDraw,
    nutFlushDraw,
    oesd,
    gutshot,
    backdoorFlush,
    overcards,
    outs: out.size,
    outCards: [...out],
    labels,
  };
}

function pairLabel(pr: number, kicker: number, uniqDesc: number[], board: readonly Card[]): { tier: Tier; label: string } {
  const top = uniqDesc[0];
  const second = uniqDesc[1] ?? -1;
  if (pr === top) {
    let topKicker = 12;
    while (topKicker >= 0 && (topKicker === pr || board.some((c) => rankOf(c) === topKicker))) topKicker--;
    if (kicker === topKicker) return { tier: 'strong', label: 'Top pair, top kicker' };
    if (kicker >= 9 || kicker >= topKicker - 2) return { tier: 'strong', label: 'Top pair, good kicker' };
    return { tier: 'medium', label: 'Top pair, weak kicker' };
  }
  if (pr === second) return { tier: 'medium', label: 'Middle pair' };
  return { tier: 'weak', label: 'Bottom pair' };
}

export function analyzeHand(hole: readonly Card[], board: readonly Card[]): MadeHand {
  const all = [...hole, ...board];
  const score = evaluate(all);
  const category = score >> 20;
  const handName = describeScore(score);
  if (board.length < 3) {
    return { score, category, tier: category >= 1 ? 'strong' : 'medium', label: handName, handName, draws: { ...NO_DRAWS, labels: [] } };
  }
  const draws = findDraws(hole, board, score);
  const boardRanks = board.map(rankOf);
  const uniqDesc = [...new Set(boardRanks)].sort((a, b) => b - a);
  const top = uniqDesc[0];
  const second = uniqDesc[1] ?? -1;
  const lowest = uniqDesc[uniqDesc.length - 1];
  const [h1, h2] = hole.map(rankOf).sort((a, b) => b - a);
  const pocket = h1 === h2;
  const countOnBoard = (r: number) => boardRanks.filter((x) => x === r).length;
  const boardSuitMax = Math.max(...[0, 1, 2, 3].map((s) => board.filter((c) => suitOf(c) === s).length));
  const flushPossible = boardSuitMax >= 3;

  let tier: Tier;
  let label: string;

  if (board.length === 5 && evaluate(board) === score) {
    tier = category >= 4 ? 'medium' : 'weak';
    label = `Playing the board (${handName})`;
  } else {
    switch (category) {
      case 8:
      case 7:
      case 6:
        tier = 'monster';
        label = handName;
        break;
      case 5: {
        const suit = [0, 1, 2, 3].find((s) => all.filter((c) => suitOf(c) === s).length >= 5)!;
        let nutRank = 12;
        while (nutRank >= 0 && board.includes(makeCard(nutRank, suit))) nutRank--;
        const heroHigh = Math.max(...hole.filter((c) => suitOf(c) === suit).map(rankOf));
        const onBoard = board.filter((c) => suitOf(c) === suit).length;
        if (heroHigh === nutRank) {
          tier = 'monster';
          label = 'Nut flush';
        } else {
          tier = onBoard >= 4 && heroHigh < 10 ? 'medium' : 'strong';
          label = `Flush, ${RANK_NAMES[heroHigh]}-high ${SUIT_SYMBOLS[suit]}`;
        }
        break;
      }
      case 4:
        tier = flushPossible ? 'strong' : 'monster';
        label = handName;
        break;
      case 3: {
        const tr = (score >> 16) & 15;
        if (pocket && h1 === tr) {
          tier = 'monster';
          label = `Set of ${RANK_PLURALS[tr]}`;
        } else if (countOnBoard(tr) === 3) {
          tier = 'weak';
          label = 'Trips on the board';
        } else {
          const kicker = h1 === tr ? h2 : h1;
          tier = 'strong';
          label = `Trips (${RANK_PLURALS[tr]}), ${RANK_NAMES[kicker]} kicker`;
        }
        break;
      }
      case 2: {
        const p1 = (score >> 16) & 15;
        const p2 = (score >> 12) & 15;
        const boardPairs = uniqDesc.filter((r) => countOnBoard(r) >= 2);
        if (pocket && h1 !== p1 && h1 !== p2) {
          // Pocket pair didn't make the two pair — board has two pair.
          tier = h1 > top ? 'medium' : 'weak';
          label = h1 > top ? 'Overpair on a double-paired board' : 'Board two pair';
        } else if (pocket) {
          if (h1 > top) {
            tier = 'strong';
            label = `Overpair (${RANK_PLURALS[h1]}) on a paired board`;
          } else {
            tier = h1 > second ? 'medium' : 'weak';
            label = `${RANK_PLURALS[h1]} on a paired board`;
          }
        } else if ([h1, h2].includes(p1) && [h1, h2].includes(p2) && !boardPairs.includes(p1) && !boardPairs.includes(p2)) {
          const topTwo = p1 === top && p2 === second;
          tier = topTwo && !flushPossible && boardPairs.length === 0 ? 'monster' : 'strong';
          label = topTwo ? 'Top two pair' : `Two pair, ${RANK_PLURALS[p1]} and ${RANK_PLURALS[p2]}`;
        } else {
          const mine = [h1, h2].find((r) => boardRanks.includes(r) && !boardPairs.includes(r));
          if (mine === undefined) {
            tier = 'weak';
            label = 'Board two pair (kicker plays)';
          } else {
            const kicker = mine === h1 ? h2 : h1;
            const pl = pairLabel(mine, kicker, uniqDesc, board);
            tier = pl.tier === 'strong' ? 'strong' : pl.tier;
            label = `${pl.label} (paired board)`;
          }
        }
        break;
      }
      case 1: {
        const pr = (score >> 16) & 15;
        if (pocket) {
          if (h1 > top) {
            tier = 'strong';
            label = `Overpair (${RANK_PLURALS[h1]})`;
          } else if (h1 < lowest) {
            tier = 'weak';
            label = `Underpair (${RANK_PLURALS[h1]})`;
          } else {
            tier = h1 > second ? 'medium' : 'weak';
            label = `${RANK_PLURALS[h1]} below the top card`;
          }
        } else if (h1 !== pr && h2 !== pr) {
          tier = h1 === 12 ? 'weak' : 'air';
          label = `Board pair, ${RANK_NAMES[h1]} high`;
        } else {
          const kicker = h1 === pr ? h2 : h1;
          const pl = pairLabel(pr, kicker, uniqDesc, board);
          tier = pl.tier;
          label = pl.label;
        }
        break;
      }
      default: {
        tier = h1 === 12 ? 'weak' : 'air';
        label = draws.overcards === 2 ? `Two overcards (${RANK_NAMES[h1]} high)` : h1 > top ? `${RANK_NAMES[h1]} high` : 'No pair';
      }
    }
  }

  const strongDraw = draws.outs >= 8;
  if (strongDraw && TIER_ORDER[tier] < TIER_ORDER.draw) tier = 'draw';
  if (draws.labels.length && (draws.flushDraw || draws.oesd || draws.gutshot)) label = `${label} + ${draws.labels[0].replace(/^Combo draw: /, 'combo draw ')}`;
  return { score, category, tier, label, handName, draws };
}

export interface Texture {
  label: 'Dry' | 'Semi-wet' | 'Wet' | 'Very wet';
  wetness: number;
  paired: boolean;
  monotone: boolean;
  flushPossible: boolean;
  flushDrawPossible: boolean;
  straightPossible: boolean;
  fourToStraight: boolean;
  highCard: number;
  notes: string[];
}

export function boardTexture(board: readonly Card[]): Texture | null {
  if (board.length < 3) return null;
  const ranks = board.map(rankOf);
  const uniq = [...new Set(ranks)];
  const paired = uniq.length < ranks.length;
  const suitCounts = [0, 1, 2, 3].map((s) => board.filter((c) => suitOf(c) === s).length);
  const maxSuit = Math.max(...suitCounts);
  const monotone = board.length === 3 && maxSuit === 3;
  const flushPossible = maxSuit >= 3;
  const flushDrawPossible = maxSuit === 2 && board.length < 5;

  // Most board ranks inside any 5-rank straight window (the ace also plays low).
  let bestWindow = 0;
  for (let low = -1; low <= 8; low++) {
    let cnt = 0;
    for (let r = low; r < low + 5; r++) {
      if (uniq.includes(r === -1 ? 12 : r)) cnt++;
    }
    bestWindow = Math.max(bestWindow, cnt);
  }
  const straightPossible = bestWindow >= 3;
  const fourToStraight = bestWindow >= 4;

  let wetness = 0;
  if (flushPossible) wetness += board.length === 3 ? 2 : 1.5;
  else if (flushDrawPossible) wetness += 1;
  if (fourToStraight) wetness += 2;
  else if (straightPossible) wetness += 1;
  if (paired) wetness -= 0.5;
  const label: Texture['label'] = wetness <= 0.5 ? 'Dry' : wetness <= 1.5 ? 'Semi-wet' : wetness <= 2.5 ? 'Wet' : 'Very wet';

  const notes: string[] = [];
  if (paired) notes.push('paired');
  if (monotone) notes.push('monotone');
  else if (flushPossible) notes.push('flush possible');
  else if (flushDrawPossible) notes.push('two-tone (flush draws)');
  else notes.push('rainbow');
  if (fourToStraight) notes.push('four to a straight');
  else if (straightPossible) notes.push('connected (straights possible)');

  return { label, wetness, paired, monotone, flushPossible, flushDrawPossible, straightPossible, fourToStraight, highCard: Math.max(...ranks), notes };
}

/** Probability that at least one of `outs` arrives in `cardsToCome` cards from `unseen`. */
export function hitProbability(outs: number, unseen: number, cardsToCome: number): number {
  if (outs <= 0 || cardsToCome <= 0) return 0;
  let miss = 1;
  for (let i = 0; i < cardsToCome; i++) miss *= (unseen - outs - i) / (unseen - i);
  return 1 - miss;
}
