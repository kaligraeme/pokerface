import type { Card } from './cards.ts';
import type { RngState } from './rng.ts';

/**
 * Everything in GameState is plain JSON data (no classes, no functions), so the
 * same state can live in a browser today and on an authoritative game server
 * later, be persisted, sent over the wire, or replayed.
 */

export type Phase = 'waiting' | 'preflop' | 'flop' | 'turn' | 'river' | 'complete' | 'gameover';
export type Street = 'preflop' | 'flop' | 'turn' | 'river';
export const STREETS: readonly Street[] = ['preflop', 'flop', 'turn', 'river'];

export type PlayerStatus = 'active' | 'folded' | 'allin' | 'out';

export type ActionKind = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allin';
export type LogKind = ActionKind | 'ante' | 'smallBlind' | 'bigBlind';

/** What a client sends. For bet/raise, `amount` is the total street bet ("raise to"). */
export interface PlayerAction {
  kind: ActionKind;
  amount?: number;
}

export interface BlindLevel {
  smallBlind: number;
  bigBlind: number;
  ante: number;
}

export interface TableConfig {
  /** Number of seats at the table (2-10; the UI offers 4-8 players). */
  maxSeats: number;
  startingStack: number;
  smallBlind: number;
  bigBlind: number;
  ante: number;
  /** Tournament-style blind increase every N hands. 0 = blinds never change. */
  blindsUpEveryHands: number;
}

export interface SeatState {
  seat: number;
  id: string;
  name: string;
  isBot: boolean;
  stack: number;
  status: PlayerStatus;
  hole: Card[];
  /** Chips put in on the current street. */
  bet: number;
  /** Chips put in this hand (all streets, antes and blinds included). */
  committed: number;
  /** Has voluntarily acted on this street (posting a blind doesn't count). */
  hasActed: boolean;
  /** Street bet level when this player last acted (drives the re-raise rule). */
  actedAtLevel: number;
  lastAction: LogKind | null;
  /** Hole cards are face up (showdown or all-in with no betting left). */
  revealed: boolean;
}

export interface ActionRecord {
  hand: number;
  street: Street;
  seat: number;
  kind: LogKind;
  /** Chips added to the pot by this action. */
  added: number;
  /** Player's total street bet after the action. */
  betTo: number;
  allIn: boolean;
  /** Total pot (all committed chips) after the action. */
  pot: number;
}

export interface PotResult {
  amount: number;
  eligible: number[];
  winners: number[];
  /** Chips each winner received from this pot. */
  shares: Record<number, number>;
  /** Hand that won it (null when uncontested). */
  handName: string | null;
  /** An uncalled bet handed back to the only player who put it in. */
  uncalled: boolean;
}

export interface ShownHand {
  seat: number;
  hole: Card[];
  score: number;
  handName: string;
  bestFive: Card[];
}

export interface HandResult {
  handNumber: number;
  showdown: boolean;
  pots: PotResult[];
  /** Hands revealed at showdown, in showing order. */
  shown: ShownHand[];
  /** Chips paid out to each seat (refunds included). */
  payouts: Record<number, number>;
  /** payout − committed for every seat dealt in. */
  net: Record<number, number>;
  /** Seats that won at least one contested pot (or the uncontested pot). */
  winners: number[];
  summary: string;
}

export interface LegalActions {
  seat: number;
  canFold: boolean;
  canCheck: boolean;
  canCall: boolean;
  /** Chips needed to call (capped at the stack: calling for less is an all-in). */
  callAmount: number;
  canRaise: boolean;
  /** 'bet' when nobody has bet this street yet, otherwise 'raise'. */
  raiseKind: 'bet' | 'raise';
  /** Smallest legal total street bet for a bet/raise (an all-in may be smaller). */
  minRaiseTo: number;
  /** Largest legal total street bet (all-in). */
  maxRaiseTo: number;
  currentBet: number;
  playerBet: number;
  stack: number;
}

export interface GameState {
  config: TableConfig;
  seats: (SeatState | null)[];
  phase: Phase;
  handNumber: number;
  level: number;
  blinds: BlindLevel;
  button: number;
  sbSeat: number;
  bbSeat: number;
  /** Seats dealt into this hand, clockwise starting from the button. */
  dealtIn: number[];
  /** Position names (BTN, SB, BB, UTG, …) for seats dealt in. */
  positions: Record<number, string>;
  board: Card[];
  deck: Card[];
  rng: RngState;
  /** Highest total street bet. */
  currentBet: number;
  /** Size of the last full bet/raise increment (minimum next raise). */
  minRaise: number;
  /** Last player to bet or raise on the current street, -1 if none. */
  lastAggressor: number;
  /** Seat whose turn it is, -1 when nobody can act. */
  toAct: number;
  /** Betting round finished; the host should deal the next street / showdown. */
  awaitingAdvance: boolean;
  log: ActionRecord[];
  result: HandResult | null;
}
