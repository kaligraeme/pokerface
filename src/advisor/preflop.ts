import { type Card, RANK_CHARS } from '../engine/cards.ts';
import { CLASS_INFO, classIdFromKey, classIdOf, className, NUM_CLASSES } from './combos.ts';
import { PREFLOP_ORDER } from './preflopRanks.ts';

/** 0 = best class. */
export const CLASS_RANK = new Int16Array(NUM_CLASSES);
/** Fraction of all combos at least as strong as this class ("top X%"). */
export const CLASS_TOP = new Float64Array(NUM_CLASSES);
/** Midpoint of the class's percentile band (used for smooth range edges). */
export const CLASS_MID = new Float64Array(NUM_CLASSES);
/** Heads-up all-in equity vs a random hand. */
export const CLASS_EQ_HU = new Float64Array(NUM_CLASSES);

{
  let cum = 0;
  PREFLOP_ORDER.forEach(([key, hu], i) => {
    const id = classIdFromKey(key);
    const c = CLASS_INFO[id].combos;
    CLASS_RANK[id] = i;
    CLASS_MID[id] = (cum + c / 2) / 1326;
    cum += c;
    CLASS_TOP[id] = cum / 1326;
    CLASS_EQ_HU[id] = hu;
  });
}

export interface StartingHand {
  id: number;
  key: string;
  name: string;
  /** Top X of all starting hands (0-1). */
  top: number;
  mid: number;
  rank: number;
  pair: boolean;
  suited: boolean;
  connected: boolean;
  hi: number;
  lo: number;
}

export function startingHand(hole: readonly Card[]): StartingHand {
  const id = classIdOf(hole[0], hole[1]);
  const c = CLASS_INFO[id];
  return {
    id,
    key: c.key,
    name: className(id),
    top: CLASS_TOP[id],
    mid: CLASS_MID[id],
    rank: CLASS_RANK[id],
    pair: c.pair,
    suited: c.suited,
    connected: !c.pair && (c.hi - c.lo === 1 || (c.hi === 12 && c.lo === 0)),
    hi: c.hi,
    lo: c.lo,
  };
}

/** Speculative hands that rely on implied odds: small/medium pairs, suited connectors, suited aces. */
export function isSpeculative(h: StartingHand): boolean {
  if (h.pair) return h.hi <= 8; // 22-TT
  if (!h.suited) return false;
  if (h.hi === 12) return true; // suited aces
  return h.hi - h.lo <= 2 && h.lo >= 2; // 43s+ connectors / one-gappers
}

/**
 * Compress a set of hand classes into standard range notation,
 * e.g. "77+, A9s+, KTs+, QJs, AJo+, KQo".
 */
export function rangeShorthand(included: (classId: number) => boolean, maxParts = 12): string {
  const parts: string[] = [];
  const R = RANK_CHARS;

  // Pairs
  let r = 12;
  while (r >= 0) {
    if (!included(r * 13 + r)) {
      r--;
      continue;
    }
    const start = r;
    while (r - 1 >= 0 && included((r - 1) * 13 + (r - 1))) r--;
    const end = r;
    if (start === 12 && end < 12) parts.push(`${R[end]}${R[end]}+`);
    else if (start === end) parts.push(`${R[start]}${R[start]}`);
    else parts.push(`${R[start]}${R[start]}-${R[end]}${R[end]}`);
    r--;
  }

  for (const suited of [true, false]) {
    const sfx = suited ? 's' : 'o';
    for (let hi = 12; hi >= 1; hi--) {
      const id = (lo: number) => (suited ? hi * 13 + lo : lo * 13 + hi);
      let lo = hi - 1;
      while (lo >= 0) {
        if (!included(id(lo))) {
          lo--;
          continue;
        }
        const start = lo;
        while (lo - 1 >= 0 && included(id(lo - 1))) lo--;
        const end = lo;
        if (start === hi - 1 && end < start) parts.push(`${R[hi]}${R[end]}${sfx}+`);
        else if (start === end) parts.push(`${R[hi]}${R[start]}${sfx}`);
        else parts.push(`${R[hi]}${R[start]}${sfx}-${R[hi]}${R[end]}${sfx}`);
        lo--;
      }
    }
  }
  if (parts.length === 0) return '—';
  if (parts.length > maxParts) return parts.slice(0, maxParts).join(', ') + ', …';
  return parts.join(', ');
}

/** Shorthand for "the top `fraction` of hands". */
export function topRangeShorthand(fraction: number, maxParts = 12): string {
  return rangeShorthand((id) => CLASS_TOP[id] <= fraction + 1e-9, maxParts);
}

export function pct(x: number, digits = 0): string {
  return `${(x * 100).toFixed(digits)}%`;
}
