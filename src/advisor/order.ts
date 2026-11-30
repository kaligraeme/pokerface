import type { PlayerView } from '../engine/view.ts';

/** Seats in post-flop acting order (first to act → button last). */
export function postflopOrder(view: PlayerView): number[] {
  const d = view.dealtIn; // clockwise from the button
  return d.length ? [...d.slice(1), d[0]] : [];
}

/** Seats in pre-flop acting order (UTG → … → button → blinds). */
export function preflopOrder(view: PlayerView): number[] {
  const d = view.dealtIn;
  if (d.length <= 2) return [...d];
  return [...d.slice(3), d[0], d[1], d[2]];
}

/** How many players act after `seat` pre-flop (all of them, folded or not). */
export function playersBehindPreflop(view: PlayerView, seat: number): number {
  const order = preflopOrder(view);
  const i = order.indexOf(seat);
  return i < 0 ? 0 : order.length - 1 - i;
}
