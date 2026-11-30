/**
 * Opening ranges (raise-first-in) as a fraction of all starting hands.
 * What matters is how many players are still to act behind you — each one is
 * a chance to run into a big hand — so the chart is keyed by that, which
 * works the same for 4-handed and 8-handed tables.
 */
const OPEN_BY_PLAYERS_BEHIND: Record<number, number> = {
  1: 0.4, // small blind vs big blind
  2: 0.45, // button
  3: 0.28, // cutoff
  4: 0.22, // hijack
  5: 0.18, // 6-max UTG / lojack
  6: 0.15,
  7: 0.13,
  8: 0.12,
  9: 0.11,
};

/** Heads-up the button (small blind) opens very wide. */
export const HEADS_UP_BUTTON_OPEN = 0.8;

export const EARLY_POSITIONS = new Set(['UTG', 'UTG+1', 'UTG+2', 'MP', 'LJ']);
export const LATE_POSITIONS = new Set(['CO', 'BTN']);

/** Raise-first-in range for a player with `playersBehind` opponents left to act. */
export function openRange(playersBehind: number, headsUp: boolean): number {
  if (headsUp) return HEADS_UP_BUTTON_OPEN;
  if (playersBehind <= 0) return 0.15; // big blind raising over limpers
  return OPEN_BY_PLAYERS_BEHIND[Math.min(9, playersBehind)];
}

/** Push/fold shove width for short stacks (effective stack in big blinds). */
export function shoveRange(stackBB: number, position: string, playersBehind: number): number {
  let base: number;
  if (stackBB <= 4) base = 0.6;
  else if (stackBB <= 6) base = 0.42;
  else if (stackBB <= 8) base = 0.32;
  else if (stackBB <= 10) base = 0.25;
  else base = 0.18;
  // Fewer players left to act → wider.
  const behindFactor = playersBehind <= 1 ? 1.5 : playersBehind <= 2 ? 1.25 : playersBehind <= 4 ? 1 : 0.8;
  const posFactor = position === 'BTN' || position === 'SB' ? 1.15 : 1;
  return Math.min(0.85, base * behindFactor * posFactor);
}
