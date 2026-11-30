import type { Card } from '../engine/cards.ts';
import { type Street, STREETS } from '../engine/types.ts';
import type { PlayerView, SeatView } from '../engine/view.ts';
import { analyzeHand, boardTexture, type MadeHand, type Texture } from './analysis.ts';
import { type SimResult, simulate } from './equity.ts';
import { callShiftFor, evaluateOptions } from './ev.ts';
import { type AnnotatedAction, annotate, lastAggressorOn } from './history.ts';
import type { DecisionContext } from './playbook.ts';
import { postflopOrder, preflopOrder } from './order.ts';
import { startingHand, type StartingHand } from './preflop.ts';
import { modelRange, type RangeModel } from './ranges.ts';
import type { OpponentTracker } from './tracker.ts';

/**
 * Everything the coach (or a bot) can work out from ONE player's view.
 * Nothing here ever touches hidden state — the input is a PlayerView.
 */
export interface Analysis {
  view: PlayerView;
  seat: number;
  me: SeatView;
  hole: Card[];
  board: Card[];
  street: Street | null;
  acts: AnnotatedAction[];
  /** Opponents still in the hand. */
  opponents: SeatView[];
  /** Range models for opponents whose cards are hidden. */
  models: Map<number, RangeModel>;
  /** Opponents whose cards are face up (all-in run-outs). */
  known: Map<number, Card[]>;
  sim: SimResult;
  hand: StartingHand;
  made: MadeHand | null;
  texture: Texture | null;
  postflopOrder: number[];
  ctx: DecisionContext | null;
}

export interface AnalyzeOptions {
  tracker?: OpponentTracker;
  iterations?: number;
  timeBudgetMs?: number;
}

const isStreet = (p: string): p is Street => (STREETS as readonly string[]).includes(p);

export function analyzeView(view: PlayerView, opts: AnalyzeOptions = {}): Analysis | null {
  const seat = view.viewer;
  const me = seat >= 0 ? view.seats[seat] : null;
  if (!me || !me.hole || me.hole.length !== 2) return null;
  if (me.status !== 'active' && me.status !== 'allin') return null;
  if (!view.dealtIn.includes(seat)) return null;

  const hole = me.hole;
  const board = view.board;
  const street = isStreet(view.phase) ? view.phase : null;
  const acts = annotate(view.log);
  const opponents = view.dealtIn
    .filter((i) => i !== seat)
    .map((i) => view.seats[i])
    .filter((s): s is SeatView => !!s && (s.status === 'active' || s.status === 'allin' || (view.phase === 'complete' && s.revealed && s.status !== 'folded')));

  const known = new Map<number, Card[]>();
  for (const o of opponents) if (o.hole && o.hole.length === 2) known.set(o.seat, o.hole);
  const dead = [...hole, ...board, ...[...known.values()].flat()];
  const models = new Map<number, RangeModel>();
  for (const o of opponents) {
    if (known.has(o.seat)) continue;
    models.set(o.seat, modelRange(view, o.seat, acts, dead, opts.tracker?.profile(o.id)));
  }

  const needOptions = !!view.legal && !!street && street !== 'preflop';
  const sim = simulate(
    hole,
    board,
    opponents.map((o) => ({
      seat: o.seat,
      known: known.get(o.seat) ?? null,
      weights: models.get(o.seat)?.weights ?? null,
      participation: models.get(o.seat)?.participation ?? 1,
    })),
    { iterations: opts.iterations ?? 5000, timeBudgetMs: opts.timeBudgetMs ?? 150, recordSamples: needOptions },
  );

  const hand = startingHand(hole);
  const made = board.length >= 3 ? analyzeHand(hole, board) : null;
  const texture = boardTexture(board);
  const order = postflopOrder(view);

  let ctx: DecisionContext | null = null;
  const legal = view.legal;
  if (legal && street) {
    const position = me.position ?? 'MP';
    const streetActs = acts.filter((a) => a.street === street);
    const raisesBefore = streetActs.filter((a) => a.aggressive).length;
    const pre = acts.filter((a) => a.street === 'preflop' && a.voluntary);
    const firstRaise = pre.find((a) => a.aggressive);
    const lastAgg = [...streetActs].reverse().find((a) => a.aggressive);
    const callersAfterRaise = lastAgg ? streetActs.filter((a) => a.seat !== seat && a.kind === 'call' && streetActs.indexOf(a) > streetActs.indexOf(lastAgg)).length : 0;
    const limpers = pre.filter((a) => a.seat !== seat && a.kind === 'call' && a.raisesBefore === 0).length;

    const myIdx = order.indexOf(seat);
    let inPosition: boolean;
    if (street === 'preflop') {
      const openerSeat = firstRaise && firstRaise.seat !== seat ? firstRaise.seat : -1;
      inPosition = openerSeat >= 0 ? myIdx > order.indexOf(openerSeat) : position === 'BTN';
    } else {
      inPosition = opponents.filter((o) => o.status === 'active').every((o) => order.indexOf(o.seat) < myIdx);
    }

    let initiativeSeat = -1;
    for (const st of STREETS) {
      if (st === street) break;
      const s = lastAggressorOn(acts, st);
      if (s >= 0) initiativeSeat = s;
    }

    const pOrder = preflopOrder(view);
    const playersBehind = street === 'preflop' ? pOrder.slice(pOrder.indexOf(seat) + 1).filter((i) => opponents.some((o) => o.seat === i && o.status === 'active')).length : 0;

    const maxOther = Math.max(0, ...opponents.map((o) => o.stack + o.bet - me.bet));
    const effectiveStack = Math.max(0, Math.min(me.stack, maxOther));
    const pot = view.pot;

    let expectedOpps: number;
    if (street === 'preflop') {
      expectedOpps = opponents.reduce((t, o) => t + (models.get(o.seat)?.participation ?? 1), 0);
      expectedOpps = Math.max(1, Math.round(expectedOpps));
    } else {
      expectedOpps = opponents.length;
    }

    const options = needOptions
      ? evaluateOptions({
          board,
          pot,
          legal,
          equityNow: sim.equity,
          inPosition,
          unit: Math.max(1, view.blinds.smallBlind),
          samples: sim.samples,
          responders: opponents.map((o) => ({
            canRespond: o.status === 'active',
            bet: o.bet,
            weights: models.get(o.seat)?.weights ?? null,
            callShift: callShiftFor(opts.tracker?.profile(o.id)),
          })),
        })
      : null;

    ctx = {
      options,
      street,
      legal,
      bb: view.blinds.bigBlind,
      smallBlind: view.blinds.smallBlind,
      pot,
      toCall: legal.callAmount,
      stack: me.stack,
      effectiveStack,
      spr: effectiveStack / Math.max(pot, 1),
      position,
      playersDealt: view.dealtIn.length,
      opponents: expectedOpps,
      inPosition,
      initiative: initiativeSeat === seat,
      hand,
      made,
      texture,
      equity: sim.equityContested,
      raisesBefore,
      limpers,
      heroOpened: !!firstRaise && firstRaise.seat === seat,
      openerPosition: firstRaise ? (view.seats[firstRaise.seat]?.position ?? null) : null,
      callersAfterRaise,
      playersBehind,
      facingAllIn: !!lastAgg && lastAgg.seat !== seat && lastAgg.allIn && legal.callAmount > 0,
    };
  }

  return { view, seat, me, hole, board, street, acts, opponents, models, known, sim, hand, made, texture, postflopOrder: order, ctx };
}
