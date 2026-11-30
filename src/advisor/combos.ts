import { type Card, RANK_CHARS, makeCard, rankOf, suitOf } from '../engine/cards.ts';

/**
 * The 1326 two-card starting combos and the 169 "hand classes" (AA, AKs, AKo …)
 * they collapse into. Class ids use the classic 13×13 chart layout:
 *   pair      → hi*13 + hi
 *   suited    → hi*13 + lo   (hi > lo)
 *   offsuit   → lo*13 + hi   (lo < hi)
 */

export const NUM_COMBOS = 1326;
export const NUM_CLASSES = 169;

export const COMBO_A = new Uint8Array(NUM_COMBOS);
export const COMBO_B = new Uint8Array(NUM_COMBOS);
export const COMBO_CLASS = new Uint8Array(NUM_COMBOS);
/** COMBO_INDEX[a * 52 + b] → combo index (both orders filled). */
export const COMBO_INDEX = new Int16Array(52 * 52).fill(-1);

export function classIdOf(a: Card, b: Card): number {
  const ra = rankOf(a);
  const rb = rankOf(b);
  const hi = Math.max(ra, rb);
  const lo = Math.min(ra, rb);
  if (hi === lo) return hi * 13 + hi;
  if (suitOf(a) === suitOf(b)) return hi * 13 + lo;
  return lo * 13 + hi;
}

{
  let i = 0;
  for (let a = 51; a >= 0; a--) {
    for (let b = a - 1; b >= 0; b--) {
      COMBO_A[i] = a;
      COMBO_B[i] = b;
      COMBO_CLASS[i] = classIdOf(a, b);
      COMBO_INDEX[a * 52 + b] = i;
      COMBO_INDEX[b * 52 + a] = i;
      i++;
    }
  }
}

export interface ClassInfo {
  id: number;
  key: string; // "AKs"
  hi: number;
  lo: number;
  pair: boolean;
  suited: boolean;
  combos: number; // 6 / 4 / 12
}

export function classInfo(id: number): ClassInfo {
  const r1 = Math.floor(id / 13);
  const r2 = id % 13;
  if (r1 === r2) return { id, key: RANK_CHARS[r1] + RANK_CHARS[r1], hi: r1, lo: r1, pair: true, suited: false, combos: 6 };
  if (r1 > r2) return { id, key: RANK_CHARS[r1] + RANK_CHARS[r2] + 's', hi: r1, lo: r2, pair: false, suited: true, combos: 4 };
  return { id, key: RANK_CHARS[r2] + RANK_CHARS[r1] + 'o', hi: r2, lo: r1, pair: false, suited: false, combos: 12 };
}

export const CLASS_INFO: ClassInfo[] = Array.from({ length: NUM_CLASSES }, (_, id) => classInfo(id));

const KEY_TO_ID = new Map(CLASS_INFO.map((c) => [c.key, c.id]));

export function classIdFromKey(key: string): number {
  const id = KEY_TO_ID.get(key);
  if (id === undefined) throw new Error(`Unknown hand class ${key}`);
  return id;
}

/** A concrete pair of cards for a class (used for simulations and examples). */
export function representativeCards(id: number): [Card, Card] {
  const c = CLASS_INFO[id];
  if (c.pair) return [makeCard(c.hi, 3), makeCard(c.lo, 2)];
  if (c.suited) return [makeCard(c.hi, 3), makeCard(c.lo, 3)];
  return [makeCard(c.hi, 3), makeCard(c.lo, 2)];
}

/** Friendly name: "Pocket Aces", "Ace-King suited", "Seven-Six offsuit". */
const WORD = ['Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace'];
const PLURAL = ['Deuces', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings', 'Aces'];
export function className(id: number): string {
  const c = CLASS_INFO[id];
  if (c.pair) return `Pocket ${PLURAL[c.hi]}`;
  return `${WORD[c.hi]}-${WORD[c.lo]} ${c.suited ? 'suited' : 'offsuit'}`;
}
