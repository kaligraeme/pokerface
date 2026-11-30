import type { Card } from './cards.ts';
import { blindsForLevel, getLegalActions } from './game.ts';
import type {
  ActionRecord,
  BlindLevel,
  GameState,
  HandResult,
  LegalActions,
  LogKind,
  Phase,
  PlayerStatus,
  TableConfig,
} from './types.ts';

/**
 * What one player is allowed to know. This is the ONLY thing clients (the UI,
 * bots, the coach) ever receive — opponents' hole cards are stripped unless
 * they were shown down. On a future game server the same projection is what
 * gets sent to each socket, so hidden information never leaves the server.
 */
export interface SeatView {
  seat: number;
  id: string;
  name: string;
  isBot: boolean;
  stack: number;
  status: PlayerStatus;
  bet: number;
  committed: number;
  /** Still holding cards in this hand. */
  hasCards: boolean;
  /** Visible hole cards: your own, or an opponent's tabled cards. */
  hole: Card[] | null;
  revealed: boolean;
  lastAction: LogKind | null;
  position: string | null;
  isButton: boolean;
  isSmallBlind: boolean;
  isBigBlind: boolean;
}

export interface PlayerView {
  /** Seat of the viewer, or -1 for a spectator. */
  viewer: number;
  config: TableConfig;
  phase: Phase;
  handNumber: number;
  level: number;
  blinds: BlindLevel;
  nextBlinds: BlindLevel | null;
  /** Hands still to be played at the current level after this one (null = blinds fixed). */
  handsUntilNextLevel: number | null;
  button: number;
  sbSeat: number;
  bbSeat: number;
  dealtIn: number[];
  toAct: number;
  awaitingAdvance: boolean;
  board: Card[];
  currentBet: number;
  minRaise: number;
  lastAggressor: number;
  /** All chips committed this hand (including bets in front of players). */
  pot: number;
  seats: (SeatView | null)[];
  log: ActionRecord[];
  result: HandResult | null;
  /** Your legal options when it's your turn, otherwise null. */
  legal: LegalActions | null;
}

export function projectView(s: GameState, viewer: number): PlayerView {
  const every = s.config.blindsUpEveryHands;
  const handsUntilNextLevel = every > 0 && s.handNumber > 0 ? every * (s.level + 1) - s.handNumber : null;
  let pot = 0;
  const seats = s.seats.map((p): SeatView | null => {
    if (!p) return null;
    pot += p.committed;
    const dealt = s.dealtIn.includes(p.seat) && p.hole.length === 2;
    const canSee = p.seat === viewer || p.revealed;
    return {
      seat: p.seat,
      id: p.id,
      name: p.name,
      isBot: p.isBot,
      stack: p.stack,
      status: p.status,
      bet: p.bet,
      committed: p.committed,
      hasCards: dealt && (p.status === 'active' || p.status === 'allin' || (s.phase === 'complete' && p.revealed)),
      hole: dealt && canSee ? [...p.hole] : null,
      revealed: p.revealed,
      lastAction: p.lastAction,
      position: s.positions[p.seat] ?? null,
      isButton: p.seat === s.button,
      isSmallBlind: p.seat === s.sbSeat,
      isBigBlind: p.seat === s.bbSeat,
    };
  });
  return {
    viewer,
    config: { ...s.config },
    phase: s.phase,
    handNumber: s.handNumber,
    level: s.level,
    blinds: { ...s.blinds },
    nextBlinds: every > 0 ? blindsForLevel(s.config, s.level + 1) : null,
    handsUntilNextLevel,
    button: s.button,
    sbSeat: s.sbSeat,
    bbSeat: s.bbSeat,
    dealtIn: [...s.dealtIn],
    toAct: s.toAct,
    awaitingAdvance: s.awaitingAdvance,
    board: [...s.board],
    currentBet: s.currentBet,
    minRaise: s.minRaise,
    lastAggressor: s.lastAggressor,
    pot: s.phase === 'complete' ? 0 : pot,
    seats,
    log: s.log.map((r) => ({ ...r })),
    result: s.result ? structuredClone(s.result) : null,
    legal: viewer >= 0 ? getLegalActions(s, viewer) : null,
  };
}
