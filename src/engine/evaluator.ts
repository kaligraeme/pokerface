import { type Card, RANK_NAMES, RANK_PLURALS } from './cards.ts';

/**
 * Fast 5-to-7 card poker hand evaluator.
 *
 * evaluate() returns a single integer where a higher number is a better hand:
 *   bits 20-23  hand category (0 = high card … 8 = straight flush)
 *   bits 0-19   up to five 4-bit rank "kickers" in significance order
 * so comparing two hands is plain integer comparison.
 */

export const HandCategory = {
  HighCard: 0,
  Pair: 1,
  TwoPair: 2,
  Trips: 3,
  Straight: 4,
  Flush: 5,
  FullHouse: 6,
  Quads: 7,
  StraightFlush: 8,
} as const;

export const CATEGORY_NAMES = [
  'High Card',
  'One Pair',
  'Two Pair',
  'Three of a Kind',
  'Straight',
  'Flush',
  'Full House',
  'Four of a Kind',
  'Straight Flush',
] as const;

/** STRAIGHT_HIGH[rankMask] = top rank of the best straight in the mask, or -1. */
export const STRAIGHT_HIGH: Int8Array = (() => {
  const t = new Int8Array(8192);
  for (let m = 0; m < 8192; m++) {
    let hi = -1;
    for (let top = 12; top >= 4; top--) {
      const need = 0x1f << (top - 4);
      if ((m & need) === need) {
        hi = top;
        break;
      }
    }
    // Wheel: A-2-3-4-5 (ace bit 12 + bits 0..3), five-high.
    if (hi < 0 && (m & 0x100f) === 0x100f) hi = 3;
    t[m] = hi;
  }
  return t;
})();

const counts = new Uint8Array(13);
const suitCount = new Uint8Array(4);
const suitMask = new Uint16Array(4);

/** Pack the k highest set ranks of mask into nibbles starting at `shift`. */
function packTop(mask: number, k: number, shift: number): number {
  let out = 0;
  for (let r = 12; r >= 0 && k > 0; r--) {
    if (mask & (1 << r)) {
      out |= r << shift;
      shift -= 4;
      k--;
    }
  }
  return out;
}

/** Evaluate the first n cards (n = 5..7 for a full hand; fewer works for partial info). */
export function evaluate(cards: ArrayLike<Card>, n: number = cards.length): number {
  counts.fill(0);
  suitCount.fill(0);
  suitMask.fill(0);
  let rankMask = 0;
  for (let i = 0; i < n; i++) {
    const c = cards[i];
    const r = c >> 2;
    const s = c & 3;
    counts[r]++;
    suitCount[s]++;
    suitMask[s] |= 1 << r;
    rankMask |= 1 << r;
  }

  for (let s = 0; s < 4; s++) {
    if (suitCount[s] >= 5) {
      const fm = suitMask[s];
      const sf = STRAIGHT_HIGH[fm];
      if (sf >= 0) return (8 << 20) | (sf << 16);
      // With 7 cards a flush can't coexist with a full house or quads, but the
      // check keeps the evaluator correct for larger card sets too.
      const fh = pairedHand(rankMask);
      if (fh >= 6 << 20) return fh;
      return (5 << 20) | packTop(fm, 5, 16);
    }
  }
  return pairedHand(rankMask);
}

/** Ranks the non-flush part of the hand using the shared `counts` buffer. */
function pairedHand(rankMask: number): number {
  let quad = -1;
  let trip1 = -1;
  let trip2 = -1;
  let pair1 = -1;
  let pair2 = -1;
  for (let r = 12; r >= 0; r--) {
    const k = counts[r];
    if (k === 4) {
      if (quad < 0) quad = r;
    } else if (k === 3) {
      if (trip1 < 0) trip1 = r;
      else if (trip2 < 0) trip2 = r;
    } else if (k === 2) {
      if (pair1 < 0) pair1 = r;
      else if (pair2 < 0) pair2 = r;
    }
  }
  if (quad >= 0) return (7 << 20) | (quad << 16) | packTop(rankMask & ~(1 << quad), 1, 12);
  if (trip1 >= 0 && (trip2 >= 0 || pair1 >= 0)) {
    const p = Math.max(trip2, pair1);
    return (6 << 20) | (trip1 << 16) | (p << 12);
  }
  const sh = STRAIGHT_HIGH[rankMask];
  if (sh >= 0) return (4 << 20) | (sh << 16);
  if (trip1 >= 0) return (3 << 20) | (trip1 << 16) | packTop(rankMask & ~(1 << trip1), 2, 12);
  if (pair1 >= 0 && pair2 >= 0) {
    return (2 << 20) | (pair1 << 16) | (pair2 << 12) | packTop(rankMask & ~(1 << pair1) & ~(1 << pair2), 1, 8);
  }
  if (pair1 >= 0) return (1 << 20) | (pair1 << 16) | packTop(rankMask & ~(1 << pair1), 3, 12);
  return packTop(rankMask, 5, 16);
}

export const categoryOf = (score: number): number => score >> 20;

/** "Full House, Kings full of Sevens", "Flush, Ace high", … */
export function describeScore(score: number): string {
  const cat = score >> 20;
  const r1 = (score >> 16) & 15;
  const r2 = (score >> 12) & 15;
  switch (cat) {
    case 8:
      return r1 === 12 ? 'Royal Flush' : `Straight Flush, ${RANK_NAMES[r1]} high`;
    case 7:
      return `Four of a Kind, ${RANK_PLURALS[r1]}`;
    case 6:
      return `Full House, ${RANK_PLURALS[r1]} full of ${RANK_PLURALS[r2]}`;
    case 5:
      return `Flush, ${RANK_NAMES[r1]} high`;
    case 4:
      return `Straight, ${RANK_NAMES[r1]} high`;
    case 3:
      return `Three of a Kind, ${RANK_PLURALS[r1]}`;
    case 2:
      return `Two Pair, ${RANK_PLURALS[r1]} and ${RANK_PLURALS[r2]}`;
    case 1:
      return `Pair of ${RANK_PLURALS[r1]}`;
    default:
      return `${RANK_NAMES[r1]} High`;
  }
}

/** Best five-card subset of 5..7 cards, for showing the winning hand. */
export function bestFive(cards: readonly Card[]): { score: number; cards: Card[] } {
  const n = cards.length;
  if (n <= 5) return { score: evaluate(cards), cards: [...cards] };
  let best = -1;
  let bestCards: Card[] = [];
  const pick = new Array<Card>(5);
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++)
      for (let c = b + 1; c < n; c++)
        for (let d = c + 1; d < n; d++)
          for (let e = d + 1; e < n; e++) {
            pick[0] = cards[a];
            pick[1] = cards[b];
            pick[2] = cards[c];
            pick[3] = cards[d];
            pick[4] = cards[e];
            const s = evaluate(pick, 5);
            if (s > best) {
              best = s;
              bestCards = pick.slice();
            }
          }
  return { score: best, cards: bestCards };
}
