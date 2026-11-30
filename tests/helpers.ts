import { type Card, parseCards } from '../src/engine/cards.ts';
import { addPlayer, createGame, startHand } from '../src/engine/game.ts';
import type { GameState, TableConfig } from '../src/engine/types.ts';

/** Build a table with the given stacks; seat 0 gets the button on the first hand. */
export function table(stacks: number[], config: Partial<TableConfig> = {}): GameState {
  let s = createGame({ maxSeats: Math.max(stacks.length, 2), smallBlind: 10, bigBlind: 20, ...config }, 42);
  stacks.forEach((stack, i) => {
    s = addPlayer(s, { id: `p${i}`, name: `P${i}`, stack }, i);
  });
  s.button = stacks.length - 1; // next button = seat 0
  return s;
}

export function deal(s: GameState): GameState {
  return startHand(s);
}

/**
 * Overwrite hole cards and arrange the deck so the next streets produce `board`
 * (5 cards). Burn cards are taken from the unused part of the deck.
 */
export function rig(s: GameState, holes: Record<number, string>, board: string): GameState {
  const out = structuredClone(s);
  const used = new Set<Card>();
  for (const [seat, cards] of Object.entries(holes)) {
    const hc = parseCards(cards);
    out.seats[Number(seat)]!.hole = hc;
    hc.forEach((c) => used.add(c));
  }
  const b = parseCards(board);
  b.forEach((c) => used.add(c));
  // other dealt players keep random-but-unique cards
  for (const p of out.seats) {
    if (!p || holes[p.seat] !== undefined || p.hole.length === 0) continue;
    p.hole = [];
  }
  const rest: Card[] = [];
  for (let c = 0; c < 52; c++) if (!used.has(c)) rest.push(c);
  for (const p of out.seats) {
    if (!p || holes[p.seat] !== undefined || !out.dealtIn.includes(p.seat)) continue;
    p.hole = [rest.pop()!, rest.pop()!];
  }
  const burns = [rest.pop()!, rest.pop()!, rest.pop()!];
  out.deck = [...rest, b[4], burns[2], b[3], burns[1], b[2], b[1], b[0], burns[0]];
  return out;
}

export function chipsOf(s: GameState): number {
  return s.seats.reduce((t, p) => t + (p ? p.stack + (s.phase === 'complete' || s.phase === 'gameover' || s.phase === 'waiting' ? 0 : p.committed) : 0), 0);
}
