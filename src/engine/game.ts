import { fullDeck } from './cards.ts';
import { bestFive, describeScore } from './evaluator.ts';
import { computePots } from './pots.ts';
import { positionNames } from './positions.ts';
import { nextInt, randomSeed, seedRng, shuffleInPlace } from './rng.ts';
import type {
  BlindLevel,
  GameState,
  HandResult,
  LegalActions,
  LogKind,
  PlayerAction,
  PotResult,
  SeatState,
  ShownHand,
  Street,
  TableConfig,
} from './types.ts';

/**
 * No-limit Texas Hold'em rules engine.
 *
 * Every exported function is pure: it takes a GameState and returns a new one
 * (inputs are never mutated). The engine never decides *when* things happen —
 * a host (local today, a game server later) calls startHand / applyAction /
 * advance and controls pacing, so the exact same code can be authoritative on
 * a server.
 */

export class EngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineError';
  }
}

export const DEFAULT_CONFIG: TableConfig = {
  maxSeats: 6,
  startingStack: 2000,
  smallBlind: 10,
  bigBlind: 20,
  ante: 0,
  blindsUpEveryHands: 0,
};

const BLIND_MULTIPLIERS = [1, 1.5, 2, 3, 4, 6, 8, 10, 15, 20, 30, 40, 50, 75, 100, 150, 200, 300, 400, 500];

export function blindsForLevel(config: TableConfig, level: number): BlindLevel {
  const last = BLIND_MULTIPLIERS.length - 1;
  const m = level <= last ? BLIND_MULTIPLIERS[level] : BLIND_MULTIPLIERS[last] * 2 ** (level - last);
  return {
    smallBlind: Math.round(config.smallBlind * m),
    bigBlind: Math.round(config.bigBlind * m),
    ante: Math.round(config.ante * m),
  };
}

const BETTING_PHASES = new Set(['preflop', 'flop', 'turn', 'river']);

export function isHandInProgress(s: GameState): boolean {
  return BETTING_PHASES.has(s.phase);
}

export function createGame(config: Partial<TableConfig> = {}, seed: number | string = randomSeed()): GameState {
  const cfg: TableConfig = { ...DEFAULT_CONFIG, ...config };
  if (!Number.isInteger(cfg.maxSeats) || cfg.maxSeats < 2 || cfg.maxSeats > 10) throw new EngineError('maxSeats must be 2-10');
  if (cfg.bigBlind <= 0 || cfg.smallBlind <= 0 || cfg.smallBlind > cfg.bigBlind) throw new EngineError('Invalid blinds');
  if (cfg.startingStack <= 0) throw new EngineError('Invalid starting stack');
  return {
    config: cfg,
    seats: Array.from({ length: cfg.maxSeats }, () => null),
    phase: 'waiting',
    handNumber: 0,
    level: 0,
    blinds: blindsForLevel(cfg, 0),
    button: -1,
    sbSeat: -1,
    bbSeat: -1,
    dealtIn: [],
    positions: {},
    board: [],
    deck: [],
    rng: seedRng(seed),
    currentBet: 0,
    minRaise: cfg.bigBlind,
    lastAggressor: -1,
    toAct: -1,
    awaitingAdvance: false,
    log: [],
    result: null,
  };
}

export interface NewPlayer {
  id: string;
  name: string;
  isBot?: boolean;
  stack?: number;
}

export function addPlayer(prev: GameState, player: NewPlayer, seat?: number): GameState {
  if (isHandInProgress(prev)) throw new EngineError('Players can only sit down between hands');
  if (prev.seats.some((p) => p?.id === player.id)) throw new EngineError('Player already seated');
  const s = clone(prev);
  const idx = seat ?? s.seats.findIndex((p) => p === null);
  if (idx < 0 || idx >= s.seats.length) throw new EngineError('Table is full');
  if (s.seats[idx]) throw new EngineError(`Seat ${idx} is taken`);
  s.seats[idx] = {
    seat: idx,
    id: player.id,
    name: player.name,
    isBot: player.isBot ?? false,
    stack: player.stack ?? s.config.startingStack,
    status: 'active',
    hole: [],
    bet: 0,
    committed: 0,
    hasActed: false,
    actedAtLevel: 0,
    lastAction: null,
    revealed: false,
  };
  return s;
}

export function removePlayer(prev: GameState, seat: number): GameState {
  if (isHandInProgress(prev)) throw new EngineError('Players can only leave between hands');
  const s = clone(prev);
  s.seats[seat] = null;
  return s;
}

export function playersWithChips(s: GameState): SeatState[] {
  return s.seats.filter((p): p is SeatState => p !== null && p.stack > 0);
}

// ─── Hand lifecycle ─────────────────────────────────────────────────────────

export function startHand(prev: GameState): GameState {
  if (prev.phase !== 'waiting' && prev.phase !== 'complete') throw new EngineError('A hand is already in progress');
  const s = clone(prev);

  for (const p of s.seats) {
    if (!p) continue;
    p.hole = [];
    p.bet = 0;
    p.committed = 0;
    p.hasActed = false;
    p.actedAtLevel = 0;
    p.lastAction = null;
    p.revealed = false;
    p.status = p.stack > 0 ? 'active' : 'out';
  }
  const live = s.seats.filter((p): p is SeatState => p !== null && p.status === 'active');
  if (live.length < 2) {
    s.phase = 'gameover';
    s.toAct = -1;
    s.awaitingAdvance = false;
    return s;
  }

  s.handNumber += 1;
  s.level = s.config.blindsUpEveryHands > 0 ? Math.floor((s.handNumber - 1) / s.config.blindsUpEveryHands) : 0;
  s.blinds = blindsForLevel(s.config, s.level);

  s.button = s.button < 0 ? live[nextInt(s.rng, live.length)].seat : nextSeat(s, s.button, (p) => p.status === 'active');
  const order = [s.button, ...clockwiseAfter(s, s.button).filter((i) => seatAt(s, i).status === 'active')];
  const n = order.length;
  s.dealtIn = order;
  s.positions = positionNames(order);
  s.sbSeat = n === 2 ? order[0] : order[1];
  s.bbSeat = n === 2 ? order[1] : order[2];

  s.deck = shuffleInPlace(fullDeck(), s.rng);
  s.board = [];
  s.log = [];
  s.result = null;
  s.phase = 'preflop';
  s.awaitingAdvance = false;
  s.currentBet = 0;
  s.minRaise = s.blinds.bigBlind;
  s.lastAggressor = -1;
  s.toAct = -1;

  if (s.blinds.ante > 0) {
    for (const i of order) {
      const p = seatAt(s, i);
      const a = Math.min(s.blinds.ante, p.stack);
      p.stack -= a;
      p.committed += a;
      if (p.stack === 0) p.status = 'allin';
      record(s, i, 'ante', a);
    }
  }
  postBlind(s, s.sbSeat, s.blinds.smallBlind, 'smallBlind');
  postBlind(s, s.bbSeat, s.blinds.bigBlind, 'bigBlind');
  // A short big blind still sets the full bet to call.
  s.currentBet = s.blinds.bigBlind;

  // Deal two cards each, one at a time, starting left of the button.
  for (let round = 0; round < 2; round++) {
    for (let k = 1; k <= n; k++) seatAt(s, order[k % n]).hole.push(s.deck.pop()!);
  }

  setNextToAct(s, s.bbSeat);
  return s;
}

function postBlind(s: GameState, seat: number, amount: number, kind: LogKind): void {
  const p = seatAt(s, seat);
  const a = Math.min(amount, p.stack);
  putChips(p, a);
  record(s, seat, kind, a);
  p.lastAction = kind;
}

export function getLegalActions(s: GameState, seat: number): LegalActions | null {
  if (!isHandInProgress(s) || s.awaitingAdvance || s.toAct !== seat) return null;
  const p = s.seats[seat];
  if (!p || p.status !== 'active') return null;
  const toCall = Math.max(0, s.currentBet - p.bet);
  const callAmount = Math.min(toCall, p.stack);
  const othersCanAct = contenders(s).some((q) => q.seat !== seat && q.status === 'active');
  // Re-raise rule: an all-in for less than a full raise doesn't reopen betting
  // for someone who already acted, unless the increments add up to a full raise.
  const reopened = !p.hasActed || s.currentBet - p.actedAtLevel >= s.minRaise;
  const maxRaiseTo = p.bet + p.stack;
  const canRaise = othersCanAct && p.stack > toCall && reopened;
  return {
    seat,
    canFold: true,
    canCheck: toCall === 0,
    canCall: toCall > 0,
    callAmount,
    canRaise,
    raiseKind: s.currentBet === 0 ? 'bet' : 'raise',
    minRaiseTo: Math.min(s.currentBet + s.minRaise, maxRaiseTo),
    maxRaiseTo,
    currentBet: s.currentBet,
    playerBet: p.bet,
    stack: p.stack,
  };
}

export function applyAction(prev: GameState, seat: number, action: PlayerAction): GameState {
  if (!isHandInProgress(prev) || prev.awaitingAdvance) throw new EngineError('No betting is open right now');
  if (prev.toAct !== seat) throw new EngineError('It is not your turn');
  const legal = getLegalActions(prev, seat);
  if (!legal) throw new EngineError('You cannot act right now');

  const s = clone(prev);
  const p = seatAt(s, seat);
  const toCall = Math.max(0, s.currentBet - p.bet);

  switch (action.kind) {
    case 'fold': {
      p.status = 'folded';
      record(s, seat, 'fold', 0);
      break;
    }
    case 'check': {
      if (toCall > 0) throw new EngineError(`You must call ${toCall}, raise or fold`);
      record(s, seat, 'check', 0);
      break;
    }
    case 'call': {
      if (toCall === 0) throw new EngineError('Nothing to call — check instead');
      const amount = Math.min(toCall, p.stack);
      putChips(p, amount);
      record(s, seat, 'call', amount);
      break;
    }
    case 'bet':
    case 'raise':
    case 'allin': {
      const to = action.kind === 'allin' ? legal.maxRaiseTo : Math.floor(Number(action.amount));
      if (!Number.isFinite(to)) throw new EngineError('Bet amount is required');
      if (to > legal.maxRaiseTo) throw new EngineError(`You only have ${legal.maxRaiseTo} available`);
      if (to <= s.currentBet) {
        // All-in that doesn't exceed the current bet is a call for less.
        if (action.kind === 'allin' && toCall > 0) {
          const amount = p.stack;
          putChips(p, amount);
          record(s, seat, 'allin', amount);
          break;
        }
        throw new EngineError(`A ${legal.raiseKind} must be more than ${s.currentBet}`);
      }
      if (!legal.canRaise) throw new EngineError('Raising is not allowed here (betting was not reopened)');
      const isAllIn = to === legal.maxRaiseTo;
      if (to < legal.minRaiseTo && !isAllIn) throw new EngineError(`Minimum ${legal.raiseKind} is to ${legal.minRaiseTo}`);
      const increment = to - s.currentBet;
      if (increment >= s.minRaise) s.minRaise = increment; // full raise
      const kind: LogKind = isAllIn ? 'allin' : s.currentBet === 0 ? 'bet' : 'raise';
      const added = to - p.bet;
      s.currentBet = to;
      s.lastAggressor = seat;
      putChips(p, added);
      record(s, seat, kind, added);
      break;
    }
    default:
      throw new EngineError(`Unknown action ${(action as PlayerAction).kind}`);
  }

  if (p.status !== 'folded') {
    p.hasActed = true;
    p.actedAtLevel = s.currentBet;
  }

  if (contenders(s).length === 1) return finishHand(s, false);
  setNextToAct(s, seat);
  return s;
}

/** Deal the next street, or settle the showdown after the river. */
export function advance(prev: GameState): GameState {
  if (!prev.awaitingAdvance) throw new EngineError('Nothing to advance');
  const s = clone(prev);
  s.awaitingAdvance = false;
  if (s.phase === 'river') return finishHand(s, true);

  for (const i of s.dealtIn) {
    const p = seatAt(s, i);
    p.bet = 0;
    p.hasActed = false;
    p.actedAtLevel = 0;
    if (p.status === 'active' || p.status === 'allin') p.lastAction = null;
  }
  s.currentBet = 0;
  s.minRaise = s.blinds.bigBlind;
  s.lastAggressor = -1;

  s.deck.pop(); // burn card
  if (s.phase === 'preflop') {
    s.board.push(s.deck.pop()!, s.deck.pop()!, s.deck.pop()!);
    s.phase = 'flop';
  } else if (s.phase === 'flop') {
    s.board.push(s.deck.pop()!);
    s.phase = 'turn';
  } else {
    s.board.push(s.deck.pop()!);
    s.phase = 'river';
  }
  setNextToAct(s, s.button);
  return s;
}

// ─── Internals ──────────────────────────────────────────────────────────────

function clone(s: GameState): GameState {
  return structuredClone(s);
}

function seatAt(s: GameState, i: number): SeatState {
  const p = s.seats[i];
  if (!p) throw new EngineError(`No player in seat ${i}`);
  return p;
}

/** Occupied seats clockwise, starting after `from` (excluding `from`). */
function clockwiseAfter(s: GameState, from: number): number[] {
  const n = s.seats.length;
  const out: number[] = [];
  for (let k = 1; k <= n; k++) {
    const i = (from + k) % n;
    if (s.seats[i] && i !== from) out.push(i);
  }
  return out;
}

function nextSeat(s: GameState, from: number, pred: (p: SeatState) => boolean): number {
  const n = s.seats.length;
  for (let k = 1; k <= n; k++) {
    const i = (from + k) % n;
    const p = s.seats[i];
    if (p && pred(p)) return i;
  }
  return -1;
}

/** Players still holding cards (active or all-in). */
function contenders(s: GameState): SeatState[] {
  return s.dealtIn.map((i) => seatAt(s, i)).filter((p) => p.status === 'active' || p.status === 'allin');
}

function potTotal(s: GameState): number {
  let t = 0;
  for (const p of s.seats) if (p) t += p.committed;
  return t;
}

function putChips(p: SeatState, amount: number): void {
  p.stack -= amount;
  p.bet += amount;
  p.committed += amount;
  if (p.stack === 0 && p.status === 'active') p.status = 'allin';
}

function record(s: GameState, seat: number, kind: LogKind, added: number): void {
  const p = seatAt(s, seat);
  p.lastAction = kind;
  s.log.push({
    hand: s.handNumber,
    street: s.phase as Street,
    seat,
    kind,
    added,
    betTo: p.bet,
    allIn: p.stack === 0,
    pot: potTotal(s),
  });
}

function needsToAct(s: GameState, p: SeatState): boolean {
  if (p.status !== 'active') return false;
  if (p.bet < s.currentBet) return true;
  if (p.hasActed) return false;
  // Unmatched option (e.g. checking around, the big blind's option) only
  // matters if someone else could still respond to a bet.
  return contenders(s).some((q) => q.seat !== p.seat && q.status === 'active');
}

function setNextToAct(s: GameState, from: number): void {
  const n = s.seats.length;
  for (let k = 1; k <= n; k++) {
    const i = (from + k) % n;
    const p = s.seats[i];
    if (p && s.dealtIn.includes(i) && needsToAct(s, p)) {
      s.toAct = i;
      return;
    }
  }
  // Betting round is over.
  s.toAct = -1;
  s.awaitingAdvance = true;
  const live = contenders(s);
  if (live.filter((p) => p.status === 'active').length <= 1) {
    // No more betting possible: hands are tabled for the run-out.
    for (const p of live) p.revealed = true;
  }
}

function finishHand(s: GameState, showdown: boolean): GameState {
  const dealt = s.dealtIn.map((i) => seatAt(s, i));
  const live = dealt.filter((p) => p.status !== 'folded');
  const slices = computePots(dealt.map((p) => ({ seat: p.seat, committed: p.committed, folded: p.status === 'folded' })));

  // Showing order: last river aggressor first, otherwise first live player left of the button.
  const fromButton = [...clockwiseAfter(s, s.button), s.button];
  let showOrder = fromButton.filter((i) => live.some((p) => p.seat === i));
  if (s.lastAggressor >= 0 && showOrder.includes(s.lastAggressor)) {
    const k = showOrder.indexOf(s.lastAggressor);
    showOrder = [...showOrder.slice(k), ...showOrder.slice(0, k)];
  }

  const scores = new Map<number, number>();
  const shown: ShownHand[] = [];
  if (showdown) {
    for (const i of showOrder) {
      const p = seatAt(s, i);
      const { score, cards } = bestFive([...p.hole, ...s.board]);
      scores.set(i, score);
      p.revealed = true;
      shown.push({ seat: i, hole: [...p.hole], score, handName: describeScore(score), bestFive: cards });
    }
  }

  const payouts: Record<number, number> = {};
  const pots: PotResult[] = [];
  const potWinners = new Set<number>();
  const maxLiveCommit = Math.max(...live.map((p) => p.committed));

  for (const slice of slices) {
    let eligible = slice.eligible;
    if (eligible.length === 0) {
      // Everyone who matched this level folded — it goes to the deepest live player(s).
      eligible = live.filter((p) => p.committed === maxLiveCommit).map((p) => p.seat);
    }
    const uncalled = slice.contributors.length === 1 && eligible.length === 1 && slice.contributors[0] === eligible[0];
    let winners: number[];
    let handName: string | null = null;
    if (eligible.length === 1 || !showdown) {
      winners = [eligible[0]];
    } else {
      const best = Math.max(...eligible.map((i) => scores.get(i) ?? -1));
      winners = fromButton.filter((i) => eligible.includes(i) && scores.get(i) === best);
      handName = describeScore(best);
    }
    const shares: Record<number, number> = {};
    const base = Math.floor(slice.amount / winners.length);
    let odd = slice.amount - base * winners.length; // odd chips go to the first winners left of the button
    for (const w of winners) {
      const amt = base + (odd > 0 ? 1 : 0);
      if (odd > 0) odd--;
      shares[w] = amt;
      payouts[w] = (payouts[w] ?? 0) + amt;
      if (!uncalled) potWinners.add(w);
    }
    pots.push({ amount: slice.amount, eligible, winners, shares, handName: uncalled ? null : handName, uncalled });
  }

  for (const [seat, amt] of Object.entries(payouts)) seatAt(s, Number(seat)).stack += amt;
  const net: Record<number, number> = {};
  for (const p of dealt) net[p.seat] = (payouts[p.seat] ?? 0) - p.committed;

  s.result = {
    handNumber: s.handNumber,
    showdown,
    pots,
    shown,
    payouts,
    net,
    winners: [...potWinners],
    summary: summarize(s, pots, showdown),
  };
  s.phase = 'complete';
  s.toAct = -1;
  s.awaitingAdvance = false;
  for (const p of dealt) if (p.stack === 0) p.status = 'out';
  return s;
}

function fmt(n: number): string {
  return n.toLocaleString('en-US');
}

function joinNames(names: string[]): string {
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function summarize(s: GameState, pots: PotResult[], showdown: boolean): string {
  const name = (i: number) => s.seats[i]?.name ?? `Seat ${i + 1}`;
  const contested = pots.filter((p) => !p.uncalled);
  const parts: string[] = [];
  contested.forEach((pot, idx) => {
    const label = contested.length > 1 ? (idx === 0 ? 'main pot' : `side pot ${idx}`) : 'the pot';
    const who = joinNames(pot.winners.map(name));
    const verb = pot.winners.length > 1 ? `split ${label} of ${fmt(pot.amount)}` : `wins ${label} of ${fmt(pot.amount)}`;
    const how = showdown && pot.handName ? ` with ${pot.handName}` : showdown ? '' : ' — everyone else folded';
    parts.push(`${who} ${verb}${how}`);
  });
  const refunds = pots.filter((p) => p.uncalled);
  for (const r of refunds) parts.push(`${fmt(r.amount)} uncalled returned to ${name(r.winners[0])}`);
  return parts.join('. ') + '.';
}

export function totalChips(s: GameState): number {
  let t = 0;
  for (const p of s.seats) if (p) t += p.stack + (isHandInProgress(s) ? p.committed : 0);
  return t;
}

export type { HandResult };
