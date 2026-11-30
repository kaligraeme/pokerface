import type { ActionRecord, Street } from '../engine/types.ts';

export interface AnnotatedAction extends ActionRecord {
  /** Voluntary action (not an ante or blind post). */
  voluntary: boolean;
  /** Bet or raise that increased the street's highest bet. */
  aggressive: boolean;
  /** Number of bets/raises on this street before this action. */
  raisesBefore: number;
  /** Highest street bet this player was facing. */
  facing: number;
}

/** Replays the public action log and tags each action with betting context. */
export function annotate(log: readonly ActionRecord[]): AnnotatedAction[] {
  const out: AnnotatedAction[] = [];
  let street: Street | null = null;
  let maxBet = 0;
  let raises = 0;
  for (const r of log) {
    if (r.street !== street) {
      street = r.street;
      maxBet = 0;
      raises = 0;
    }
    if (r.kind === 'ante') {
      out.push({ ...r, voluntary: false, aggressive: false, raisesBefore: raises, facing: maxBet });
      continue;
    }
    if (r.kind === 'smallBlind' || r.kind === 'bigBlind') {
      out.push({ ...r, voluntary: false, aggressive: false, raisesBefore: raises, facing: maxBet });
      maxBet = Math.max(maxBet, r.betTo);
      continue;
    }
    const aggressive = (r.kind === 'bet' || r.kind === 'raise' || r.kind === 'allin') && r.betTo > maxBet;
    out.push({ ...r, voluntary: true, aggressive, raisesBefore: raises, facing: maxBet });
    if (aggressive) {
      raises++;
      maxBet = r.betTo;
    }
  }
  return out;
}

export type StreetLine = 'raise' | 'bet' | 'call' | 'check' | 'fold' | 'none';

/** Strongest thing a player did on a street. */
export function streetLine(actions: readonly AnnotatedAction[], seat: number, street: Street): StreetLine {
  const mine = actions.filter((a) => a.street === street && a.seat === seat && a.voluntary);
  if (mine.length === 0) return 'none';
  const agg = mine.filter((a) => a.aggressive);
  if (agg.length) return agg.some((a) => a.raisesBefore > 0) ? 'raise' : 'bet';
  if (mine.some((a) => a.kind === 'call' || a.kind === 'allin')) return 'call';
  if (mine.some((a) => a.kind === 'fold')) return 'fold';
  return 'check';
}

/** Seat of the last bet/raise on a street, or -1. */
export function lastAggressorOn(actions: readonly AnnotatedAction[], street: Street): number {
  let seat = -1;
  for (const a of actions) if (a.street === street && a.aggressive) seat = a.seat;
  return seat;
}

const VERB: Record<string, string> = {
  fold: 'folded',
  check: 'checked',
  call: 'called',
  bet: 'bet',
  raise: 'raised',
  allin: 'went all-in',
};

/** "raised to 60, called a 3-bet" style one-liner for a seat on a street. */
export function describeStreet(actions: readonly AnnotatedAction[], seat: number, street: Street): string {
  const mine = actions.filter((a) => a.street === street && a.seat === seat && a.voluntary);
  return mine
    .map((a) => {
      if (a.kind === 'raise' || a.kind === 'bet') return `${VERB[a.kind]} ${a.kind === 'raise' ? 'to ' : ''}${a.betTo.toLocaleString('en-US')}`;
      if (a.kind === 'allin') return `all-in (${a.betTo.toLocaleString('en-US')})`;
      if (a.kind === 'call') return `called ${a.added.toLocaleString('en-US')}`;
      return VERB[a.kind];
    })
    .join(', ');
}
