import { analyzeView } from '../advisor/context.ts';
import { decide, type Recommendation, type StrategyStyle } from '../advisor/playbook.ts';
import type { OpponentTracker } from '../advisor/tracker.ts';
import type { LegalActions, PlayerAction } from '../engine/types.ts';
import type { PlayerView } from '../engine/view.ts';

/**
 * A bot decides from its own PlayerView only — exactly the information a
 * human in that seat would have. It runs the playbook with its personality
 * and rolls dice for mixed strategies, so it is not perfectly predictable.
 */
export function chooseBotAction(
  view: PlayerView,
  style: StrategyStyle,
  tracker: OpponentTracker | undefined,
  rand: () => number = Math.random,
): PlayerAction {
  const legal = view.legal;
  if (!legal) throw new Error('Bot asked to act when it has no legal actions');
  const a = analyzeView(view, { tracker, iterations: 1500, timeBudgetMs: 40 });
  if (!a || !a.ctx) return legal.canCheck ? { kind: 'check' } : { kind: 'fold' };
  const rec = decide(a.ctx, style, (p) => rand() < p);
  let action = toAction(rec, legal);

  // Passive personalities limp instead of open-raising non-premium hands.
  if (
    (action.kind === 'raise' || action.kind === 'bet') &&
    view.phase === 'preflop' &&
    a.ctx.raisesBefore === 0 &&
    style.aggression < 0.35 &&
    a.hand.top > 0.04 &&
    legal.canCall &&
    rand() < 0.7
  ) {
    action = { kind: 'call' };
  }

  // Vary bet sizes a little so sizing doesn't give the hand away.
  if ((action.kind === 'raise' || action.kind === 'bet') && action.amount !== undefined && action.amount < legal.maxRaiseTo) {
    const unit = Math.max(1, view.blinds.smallBlind);
    const jittered = Math.round((action.amount * (0.88 + rand() * 0.24)) / unit) * unit;
    action = { ...action, amount: Math.max(legal.minRaiseTo, Math.min(legal.maxRaiseTo, jittered)) };
  }
  return action;
}

export function toAction(rec: Recommendation, legal: LegalActions): PlayerAction {
  switch (rec.action) {
    case 'fold':
      return legal.canCheck ? { kind: 'check' } : { kind: 'fold' };
    case 'check':
      return legal.canCheck ? { kind: 'check' } : { kind: 'fold' };
    case 'call':
      return legal.canCall ? { kind: 'call' } : { kind: 'check' };
    case 'allin':
      return { kind: 'allin' };
    case 'bet':
    case 'raise':
      if (!legal.canRaise) return legal.canCall ? { kind: 'call' } : { kind: 'check' };
      return { kind: legal.raiseKind, amount: rec.amount };
  }
}
