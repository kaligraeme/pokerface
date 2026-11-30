import { POSITION_LABELS } from '../engine/positions.ts';
import type { LegalActions, Street } from '../engine/types.ts';
import { type MadeHand, type Texture, TIER_ORDER } from './analysis.ts';
import { openRange, shoveRange } from './charts.ts';
import type { BetOption, PostflopOptions } from './ev.ts';
import { isSpeculative, pct, type StartingHand } from './preflop.ts';

/**
 * The master player's playbook: a tight-aggressive, position-aware strategy
 * built from well-established principles. The coach uses it (deterministic,
 * "pro" style) to recommend actions; bots use the same logic with their own
 * personality and randomised mixing.
 */

export const PRINCIPLES = {
  position: {
    title: 'Position is power',
    text: 'Acting last lets you see what everyone else does first. Play more hands on the button and cutoff, far fewer under the gun.',
  },
  openRaise: {
    title: 'Open with a raise, never limp',
    text: 'Enter unopened pots with a raise of 2.5–3× the big blind (+1 BB per limper) from a position-based range. Raising can win the blinds immediately and takes the initiative.',
  },
  threeBet: {
    title: '3-bet for value, flat in position',
    text: 'Re-raise premium hands (QQ+, AK) for value; call strong-but-not-premium hands in position; fold the rest. A few suited wheel aces make good 3-bet bluffs.',
  },
  setMine: {
    title: 'Set-mine with implied odds',
    text: 'Small pairs flop a set about 12% of the time (~7.5-to-1). Call a raise with them only when the stacks behind are at least ~15× the call.',
  },
  potOdds: {
    title: 'Respect pot odds',
    text: 'Call only when your chance of winning beats the price. Required equity = amount to call ÷ (pot after you call).',
  },
  impliedOdds: {
    title: 'Implied odds for draws',
    text: 'With a strong draw and deep stacks you may call slightly worse than the direct price, because you win extra chips when you hit.',
  },
  cbet: {
    title: 'Continuation-bet selectively',
    text: 'As the pre-flop raiser, bet small (about ⅓ pot) on dry, high-card boards heads-up. Check more often on wet, connected boards that hit the caller.',
  },
  valueBet: {
    title: 'Bet your strong hands',
    text: 'Strong hands build the pot: ½–¾ pot, bigger on wet boards to charge draws. Slow-playing is only for very dry boards.',
  },
  semiBluff: {
    title: 'Semi-bluff strong draws',
    text: 'Betting a flush draw or open-ended straight draw can win the pot right now, and you still have outs when called.',
  },
  potControl: {
    title: 'Pot control with medium hands',
    text: 'Middle pair or weak top pair want a small pot: check and call reasonable bets instead of building a big pot you can’t win.',
  },
  spr: {
    title: 'Mind the stack-to-pot ratio (SPR)',
    text: 'When the SPR is low (≤ 2–3), top pair or better is usually strong enough to commit your stack.',
  },
  riverPlay: {
    title: 'River: thin value and disciplined bluff-catching',
    text: 'No more cards are coming. Bet when worse hands will call; call a bet only when your hand beats enough of their range for the price.',
  },
  bigRaises: {
    title: 'Big late raises mean big hands',
    text: 'Most players rarely raise the turn or river without a strong hand. One-pair hands should usually fold to that pressure.',
  },
  shortStack: {
    title: 'Short stack: push or fold',
    text: 'With roughly 12 big blinds or fewer, skip small raises — move all-in with a position-based range or fold.',
  },
  discipline: {
    title: 'Disciplined folds save chips',
    text: 'Folding marginal hands out of position or against strong action is where solid players save most of their chips.',
  },
} as const;

export type PrincipleKey = keyof typeof PRINCIPLES;

export interface StrategyStyle {
  name: string;
  /** Multiplier on starting-hand ranges (1 = playbook). */
  looseness: number;
  /** 0-1: preference for betting/raising over checking/calling. */
  aggression: number;
  /** 0-1: frequency of pure bluffs in bluffing spots. */
  bluff: number;
  /** 0-1: willingness to call down with marginal hands (0.5 = neutral). */
  callDown: number;
}

export const PRO_STYLE: StrategyStyle = { name: 'Playbook', looseness: 1, aggression: 0.7, bluff: 0.3, callDown: 0.5 };

export type RecAction = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allin';

export interface Recommendation {
  action: RecAction;
  /** Total street bet for bet/raise/all-in; chips to call for a call; 0 otherwise. */
  amount: number;
  label: string;
  sizing?: string;
  confidence: 'clear' | 'standard' | 'close';
  reasons: string[];
  principles: PrincipleKey[];
  alternative?: { label: string; reason: string };
  /** Plan if an opponent raises after this action. */
  ifRaised?: string;
}

export interface DecisionContext {
  /** Expected value of each post-flop option (null pre-flop). */
  options: PostflopOptions | null;
  street: Street;
  legal: LegalActions;
  bb: number;
  smallBlind: number;
  /** All chips in the middle, including bets in front of players. */
  pot: number;
  toCall: number;
  stack: number;
  effectiveStack: number;
  spr: number;
  position: string;
  playersDealt: number;
  /** Opponents expected to contest the pot. */
  opponents: number;
  inPosition: boolean;
  initiative: boolean;
  hand: StartingHand;
  made: MadeHand | null;
  texture: Texture | null;
  /** Equity when the pot is contested (vs modelled ranges). */
  equity: number;
  /** Bets/raises made on the current street before this decision. */
  raisesBefore: number;
  /** Pre-flop situation */
  limpers: number;
  heroOpened: boolean;
  openerPosition: string | null;
  callersAfterRaise: number;
  playersBehind: number;
  facingAllIn: boolean;
}

/** p → should we take this mixed-strategy branch? The coach uses p ≥ 0.5; bots roll dice. */
export type Chooser = (p: number) => boolean;
export const deterministic: Chooser = (p) => p >= 0.5;

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

interface Draft {
  action: 'fold' | 'check' | 'call' | 'raise';
  to?: number;
  sizing?: string;
  confidence?: Recommendation['confidence'];
  reasons: string[];
  principles: PrincipleKey[];
  alternative?: Recommendation['alternative'];
  ifRaised?: string;
}

/** Turn a strategy draft into a legal, concrete recommendation. */
function finalize(d: Draft, ctx: DecisionContext): Recommendation {
  const L = ctx.legal;
  const base = {
    confidence: d.confidence ?? 'standard',
    reasons: d.reasons,
    principles: [...new Set(d.principles)],
    alternative: d.alternative,
    ifRaised: d.ifRaised,
    sizing: d.sizing,
  };
  if (d.action === 'raise' && L.canRaise && d.to !== undefined) {
    const unit = Math.max(1, ctx.smallBlind);
    let to = Math.round(d.to / unit) * unit;
    to = Math.max(to, L.minRaiseTo);
    to = Math.min(to, L.maxRaiseTo);
    if (to >= L.maxRaiseTo * 0.85) to = L.maxRaiseTo; // nearly all-in → just shove
    if (to === L.maxRaiseTo) return { ...base, action: 'allin', amount: to, label: `All-in (${fmt(to)})` };
    return { ...base, action: L.raiseKind, amount: to, label: L.raiseKind === 'bet' ? `Bet ${fmt(to)}` : `Raise to ${fmt(to)}` };
  }
  if (d.action === 'raise' || d.action === 'call') {
    if (L.canCall) {
      const allIn = L.callAmount >= L.stack;
      return { ...base, action: 'call', amount: L.callAmount, label: allIn ? `Call all-in (${fmt(L.callAmount)})` : `Call ${fmt(L.callAmount)}` };
    }
    return { ...base, action: 'check', amount: 0, label: 'Check' };
  }
  if (L.canCheck) return { ...base, action: 'check', amount: 0, label: d.action === 'fold' ? 'Check (it’s free)' : 'Check' };
  return { ...base, action: 'fold', amount: 0, label: 'Fold' };
}

export function decide(ctx: DecisionContext, style: StrategyStyle = PRO_STYLE, choose: Chooser = deterministic): Recommendation {
  const d = ctx.street === 'preflop' ? preflop(ctx, style, choose) : postflop(ctx, style, choose);
  return finalize(d, ctx);
}

export function requiredEquity(toCall: number, pot: number): number {
  return toCall <= 0 ? 0 : toCall / (pot + toCall);
}

function potOddsLine(ctx: DecisionContext): string {
  const req = requiredEquity(ctx.toCall, ctx.pot);
  const ev = ctx.equity * (ctx.pot + ctx.toCall) - ctx.toCall;
  return `Pot odds: call ${fmt(ctx.toCall)} to win ${fmt(ctx.pot)} → you need ${pct(req)}; your equity is ≈${pct(ctx.equity)} (EV of calling ≈ ${ev >= 0 ? '+' : '−'}${fmt(Math.abs(ev))}).`;
}

// ─── Pre-flop ───────────────────────────────────────────────────────────────

function preflop(ctx: DecisionContext, style: StrategyStyle, choose: Chooser): Draft {
  const h = ctx.hand;
  const top = h.mid;
  const L = style.looseness;
  const bb = ctx.bb;
  const effBB = (ctx.effectiveStack + ctx.legal.playerBet) / bb;
  const pos = ctx.position;
  const posName = POSITION_LABELS[pos] ?? pos;
  const handTxt = `${h.name} is in the top ${pct(h.top, h.top < 0.1 ? 1 : 0)} of starting hands.`;
  const req = requiredEquity(ctx.toCall, ctx.pot);

  // Facing an all-in (or a call that commits us): pure pot-odds decision vs their range.
  if (ctx.facingAllIn || (ctx.toCall > 0 && ctx.toCall >= ctx.stack)) {
    if (top <= 0.03 || ctx.equity >= req + 0.02) {
      return {
        action: 'call',
        confidence: ctx.equity >= req + 0.1 || top <= 0.03 ? 'clear' : 'close',
        reasons: [handTxt, potOddsLine(ctx)],
        principles: ['potOdds'],
      };
    }
    return {
      action: 'fold',
      confidence: ctx.equity < req - 0.08 ? 'clear' : 'close',
      reasons: [handTxt, potOddsLine(ctx), 'Their all-in range is strong; your hand doesn’t win often enough for this price.'],
      principles: ['potOdds', 'discipline'],
    };
  }

  // Short stack: push or fold.
  if (effBB <= 12 && ctx.raisesBefore <= 1) {
    const w = shoveRange(effBB, pos, ctx.playersBehind) * L * (ctx.raisesBefore === 0 ? 1 : 0.45);
    if (top <= w) {
      return {
        action: 'raise',
        to: ctx.legal.maxRaiseTo,
        confidence: top <= w * 0.6 ? 'clear' : 'standard',
        reasons: [
          handTxt,
          `With ${effBB.toFixed(1)} big blinds you are in push-or-fold mode: the playbook moves all-in with about the top ${pct(w)} ${ctx.raisesBefore ? 'over a raise' : `from ${pos}`}.`,
          'Shoving maximises fold equity — a small raise would leave you pot-committed anyway.',
        ],
        principles: ['shortStack'],
      };
    }
    return {
      action: 'fold',
      confidence: top > w * 1.4 ? 'clear' : 'close',
      reasons: [handTxt, `Short-stacked (${effBB.toFixed(1)} BB): only shove the top ~${pct(w)} here. Wait for a better spot.`],
      principles: ['shortStack', 'discipline'],
    };
  }

  // Unopened pot
  if (ctx.raisesBefore === 0) {
    const openW = openRange(ctx.playersBehind, ctx.playersDealt === 2) * L;
    if (ctx.limpers === 0) {
      // Every pocket pair is a profitable open from the hijack onward (set value + fold equity).
      const latePair = h.pair && ctx.playersBehind <= 4 && effBB >= 20;
      if (top <= openW || latePair) {
        const mult = ctx.playersBehind >= 4 || pos === 'SB' ? 3 : 2.5;
        return {
          action: 'raise',
          to: mult * bb,
          sizing: `${mult}× BB`,
          confidence: top <= openW * 0.6 ? 'clear' : 'standard',
          reasons: [
            handTxt,
            top <= openW
              ? `The playbook opens about the top ${pct(openW)} from the ${posName}; this hand qualifies.`
              : `Every pocket pair is an open from the ${posName}: you win the blinds often and flop a set ~12% of the time.`,
            'Raise rather than limp: you can win the blinds now and you take the betting lead into the flop.',
          ],
          principles: ['openRaise', 'position'],
          ifRaised: threeBetPlan(h.mid, ctx),
        };
      }
      return {
        action: 'fold',
        confidence: top > openW * 1.4 ? 'clear' : 'close',
        reasons: [handTxt, `From the ${posName} the playbook only opens about the top ${pct(openW)}. Fold and wait for a better hand or position.`],
        principles: ['position', 'discipline'],
      };
    }
    // Limpers in front
    const isoW = (pos === 'BB' ? 0.12 : Math.max(0.06, openW * 0.65)) * L;
    if (top <= isoW) {
      const to = (3 + ctx.limpers + (pos === 'SB' || pos === 'BB' ? 1 : 0)) * bb;
      return {
        action: 'raise',
        to,
        sizing: `${(to / bb).toFixed(0)}× BB (3 BB + 1 per limper)`,
        reasons: [handTxt, `${ctx.limpers} limper${ctx.limpers > 1 ? 's' : ''} showed weakness — isolate with a raise and play a bigger pot with the better hand.`],
        principles: ['openRaise'],
        ifRaised: threeBetPlan(h.mid, ctx),
      };
    }
    if (ctx.legal.canCheck) {
      return { action: 'check', reasons: [handTxt, 'Nobody raised — take the free flop from the big blind.'], principles: ['potControl'] };
    }
    if (isSpeculative(h) && top <= openW * 1.8 && effBB >= 30) {
      return {
        action: 'call',
        confidence: 'close',
        reasons: [handTxt, 'Speculative hand in a multi-way limped pot: cheap to see a flop and it can make a disguised big hand (implied odds).'],
        principles: ['impliedOdds'],
        alternative: { label: 'Fold', reason: 'Folding is also fine — limping is rarely a big winner.' },
      };
    }
    return { action: 'fold', reasons: [handTxt, `Not strong enough to raise over limpers from the ${posName}.`], principles: ['discipline'] };
  }

  // Facing a single raise
  if (ctx.raisesBefore === 1) {
    const late = ctx.openerPosition === 'CO' || ctx.openerPosition === 'BTN' || ctx.openerPosition === 'SB';
    const tbW = (late ? 0.06 : 0.035) * L * (0.75 + style.aggression * 0.35);
    let callW: number;
    if (pos === 'BB') callW = late ? 0.3 : 0.2;
    else if (pos === 'SB') callW = 0.07;
    else if (ctx.inPosition) callW = late ? 0.16 : 0.11;
    else callW = 0.08;
    callW *= L;
    const raiseBB = ctx.legal.currentBet / bb;
    if (raiseBB > 4) callW *= 0.7;
    if (ctx.callersAfterRaise > 0 && isSpeculative(h)) callW *= 1.25;
    const setMine = h.pair && h.hi <= 8 && ctx.effectiveStack >= 15 * ctx.toCall;
    const bluffCandidate = h.suited && ((h.hi === 12 && h.lo <= 3) || (h.connected && h.lo >= 3 && h.hi <= 8));

    if (top <= tbW) {
      const mult = ctx.inPosition ? 3 : 4;
      const to = ctx.legal.currentBet * mult + ctx.callersAfterRaise * ctx.legal.currentBet;
      return {
        action: 'raise',
        to,
        sizing: `${mult}× the raise${ctx.callersAfterRaise ? ' + 1× per caller' : ''}`,
        confidence: top <= tbW * 0.6 ? 'clear' : 'standard',
        reasons: [
          handTxt,
          `Against an open from ${ctx.openerPosition ?? 'that position'}, the playbook 3-bets about the top ${pct(tbW)} for value.`,
          ctx.inPosition ? 'You will have position after the flop — size ~3×.' : 'Out of position, size bigger (~4×) to discourage calls.',
        ],
        principles: ['threeBet'],
        ifRaised: h.mid <= 0.02 ? 'If they 4-bet, get all-in — this is the top of your range.' : 'If they 4-bet, fold unless you hold QQ+/AK.',
      };
    }
    if (top <= tbW + callW || setMine) {
      const reasons = [handTxt];
      if (setMine && top > tbW + callW)
        reasons.push(`Set-mining: you flop a set ~12% of the time, and the stacks behind (${fmt(ctx.effectiveStack)}) are over 15× the call — enough implied odds.`);
      else reasons.push(`Strong enough to continue, not strong enough to re-raise for value: call${ctx.inPosition ? ' and use your position after the flop' : ''}.`);
      if (pos === 'BB') reasons.push(`From the big blind you are getting a good price (${pct(req)} needed).`);
      return {
        action: 'call',
        confidence: 'standard',
        reasons,
        principles: setMine ? ['setMine', 'impliedOdds'] : ['threeBet', 'position'],
        alternative:
          bluffCandidate && style.aggression >= 0.6
            ? { label: '3-bet bluff', reason: 'Suited wheel aces / suited connectors make reasonable occasional 3-bet bluffs.' }
            : undefined,
        ifRaised: 'If someone re-raises behind you, fold unless you hold a premium hand.',
      };
    }
    if (bluffCandidate && ctx.callersAfterRaise === 0 && choose(style.bluff * style.aggression)) {
      const to = ctx.legal.currentBet * (ctx.inPosition ? 3 : 4);
      return {
        action: 'raise',
        to,
        confidence: 'close',
        reasons: [handTxt, 'A light 3-bet with a hand that blocks strong holdings and plays well when called.'],
        principles: ['threeBet'],
      };
    }
    return {
      action: 'fold',
      confidence: top > (tbW + callW) * 1.5 ? 'clear' : 'close',
      reasons: [handTxt, `Facing a raise from ${ctx.openerPosition ?? 'an opponent'}, continue only with about the top ${pct(tbW + callW)}. This hand is dominated too often.`],
      principles: ['discipline', 'position'],
      alternative: bluffCandidate ? { label: '3-bet bluff', reason: 'Occasionally 3-bet this as a bluff (it blocks strong hands).' } : undefined,
    };
  }

  // Facing a 3-bet
  if (ctx.raisesBefore === 2) {
    const fourW = (ctx.heroOpened ? 0.025 : 0.015) * L;
    const callW = (ctx.heroOpened ? (ctx.inPosition ? 0.075 : 0.055) : 0.03) * L;
    if (top <= fourW) {
      const mult = ctx.inPosition ? 2.3 : 2.6;
      return {
        action: 'raise',
        to: ctx.legal.currentBet * mult,
        sizing: `${mult}× the 3-bet`,
        confidence: 'clear',
        reasons: [handTxt, 'Against a 3-bet the playbook 4-bets the very top of the range (QQ+, AK) for value.'],
        principles: ['threeBet'],
        ifRaised: 'If they shove, call — you are at the top of your range.',
      };
    }
    if (top <= callW && (ctx.toCall <= ctx.stack * 0.3 || ctx.equity >= req)) {
      return {
        action: 'call',
        reasons: [handTxt, 'Strong enough to call a 3-bet, especially with position — but not to build a huge pot pre-flop.', potOddsLine(ctx)],
        principles: ['threeBet', 'position'],
      };
    }
    return {
      action: 'fold',
      confidence: top > callW * 2 ? 'clear' : 'close',
      reasons: [handTxt, 'A 3-bet represents a strong range (roughly the top 5%). This hand rarely wins a big pot against it.'],
      principles: ['discipline'],
    };
  }

  // Facing a 4-bet or more
  if (top <= 0.012 * L || (top <= 0.025 && ctx.equity >= req)) {
    return {
      action: 'raise',
      to: ctx.legal.maxRaiseTo,
      confidence: 'clear',
      reasons: [handTxt, 'Against a 4-bet only the very best hands continue — get it all in.'],
      principles: ['threeBet'],
    };
  }
  return {
    action: 'fold',
    confidence: 'clear',
    reasons: [handTxt, 'Multiple re-raises pre-flop almost always mean AA/KK/QQ/AK. Fold everything else.'],
    principles: ['discipline'],
  };
}

function threeBetPlan(mid: number, ctx: DecisionContext): string {
  if (mid <= 0.025) return 'If re-raised (3-bet): 4-bet to ~2.3× — you are at the top of your range.';
  if (mid <= 0.07) return `If re-raised (3-bet): call${ctx.inPosition ? ' — you will have position' : ''}; fold to a 4-bet.`;
  return 'If re-raised (3-bet): fold — a good open, but not strong enough to continue against a re-raise.';
}

// ─── Post-flop ──────────────────────────────────────────────────────────────

function postflop(ctx: DecisionContext, style: StrategyStyle, choose: Chooser): Draft {
  const made = ctx.made!;
  const tex = ctx.texture;
  const E = ctx.equity;
  const pot = ctx.pot;
  const n = Math.max(1, ctx.opponents);
  const river = ctx.street === 'river';
  const outs = made.draws.outs;
  const strongDraw = outs >= 8 && !river;
  const tier = TIER_ORDER[made.tier];
  const opp = n === 1 ? 'your opponent’s likely range' : `${n} opponents’ likely ranges`;
  const handLine = `Your hand: ${made.label}${tex ? ` — ${tex.label.toLowerCase()} board (${tex.notes.join(', ')})` : ''}.`;
  const eqLine = `Estimated equity ≈ ${pct(E)} against ${opp}.`;
  const facingRaise = ctx.raisesBefore >= 2; // a bet and at least one raise on this street
  const late = ctx.street === 'turn' || river;
  const o = ctx.options;
  const ifRaised =
    tier >= TIER_ORDER.monster
      ? 'If raised: re-raise or get it in — your hand is near the top of your range.'
      : tier >= TIER_ORDER.strong
        ? 'If raised: call once and re-evaluate; fold one pair to a second raise.'
        : 'If raised: fold unless you improve.';

  if (!o) {
    // No option analysis available: plain pot odds.
    if (ctx.legal.canCheck) return { action: 'check', reasons: [handLine, eqLine], principles: ['potControl'] };
    const req = requiredEquity(ctx.toCall, pot);
    return E >= req
      ? { action: 'call', reasons: [handLine, potOddsLine(ctx)], principles: ['potOdds'] }
      : { action: 'fold', reasons: [handLine, potOddsLine(ctx)], principles: ['potOdds', 'discipline'] };
  }

  // Personalities bend the pure-EV choice; the coach's own style adds no bias.
  const bias = (b: BetOption) => (style.aggression - 0.7) * 0.08 * pot + (b.equityCalled < 0.4 ? (style.bluff - 0.3) * 0.12 * pot : 0);
  const ranked = o.bets.map((b) => ({ b, score: b.ev + bias(b) })).sort((x, y) => y.score - x.score);
  const best = ranked[0];

  const betKind = (b: BetOption): 'value' | 'semi-bluff' | 'bluff' | 'protection' =>
    b.equityCalled >= 0.5 ? 'value' : strongDraw ? 'semi-bluff' : b.foldEquity >= 0.4 ? 'bluff' : 'protection';
  const betPrinciples = (b: BetOption): PrincipleKey[] => {
    const k = betKind(b);
    const p: PrincipleKey[] =
      k === 'value'
        ? ['valueBet']
        : k === 'semi-bluff'
          ? ['semiBluff']
          : k === 'bluff'
            ? river
              ? ['riverPlay']
              : ctx.initiative
                ? ['cbet']
                : ['semiBluff']
            : ['valueBet', 'potControl'];
    if (b.allIn && ctx.spr <= 3) p.push('spr');
    return p;
  };
  const betStory = (b: BetOption): string => {
    const k = betKind(b);
    const story =
      k === 'value'
        ? 'Value: the hands that call are mostly worse than yours.'
        : k === 'semi-bluff'
          ? `Semi-bluff: fold equity now plus ${outs} outs when called.`
          : k === 'bluff'
            ? 'Bluff: most of their range can’t continue against this size.'
            : 'Protection: deny free cards to hands that could outdraw you.';
    return `${story} They fold ≈${pct(b.foldEquity)}; when called you win ≈${pct(b.equityCalled)}.`;
  };
  const evText = (x: number) => (Math.abs(x) < 0.5 ? '0' : `${x > 0 ? '+' : '−'}${fmt(Math.abs(x))}`);

  if (ctx.legal.canCheck) {
    const checkEV = o.check ?? 0;
    if (best && best.score > checkEV + 0.01 * pot) {
      const b = best.b;
      return {
        action: 'raise',
        to: b.to,
        sizing: b.sizing,
        confidence: best.score - checkEV > 0.12 * pot ? 'clear' : 'standard',
        reasons: [handLine, eqLine, betStory(b), `Expected value: bet ${evText(b.ev)} vs check ${evText(checkEV)} chips.`],
        principles: betPrinciples(b),
        ifRaised,
        alternative:
          tier >= TIER_ORDER.monster && tex && tex.wetness < 1 && n === 1 && !river
            ? { label: 'Check to trap', reason: 'On a very dry board a check can induce a bluff — betting is simpler and usually earns more.' }
            : { label: 'Check', reason: `Checking is worth about ${evText(checkEV)} chips.` },
      };
    }
    const why = !best
      ? 'Raising isn’t possible here.'
      : best.b.equityCalled < 0.5 && best.b.foldEquity < 0.4
        ? `Betting gets called mostly by better hands (you’d win ≈${pct(best.b.equityCalled)} when called) and folds out too little.`
        : `Checking (${evText(checkEV)}) edges out the best bet (${best.b.sizing}: ${evText(best.b.ev)}).`;
    return {
      action: 'check',
      reasons: [handLine, eqLine, why, E >= 0.35 ? 'Pot control: keep it small and get to showdown cheaply.' : 'Give up unless you improve or get a free card.'],
      principles: [E >= 0.35 ? 'potControl' : 'discipline'],
      alternative: best ? { label: `Bet ${best.b.sizing}`, reason: `EV ≈ ${evText(best.b.ev)} chips.` } : undefined,
    };
  }

  // Facing a bet: fold (EV 0) vs call vs raise.
  const implied = strongDraw && ctx.effectiveStack > 4 * ctx.toCall ? (outs >= 12 ? 0.07 : 0.04) * (pot + ctx.toCall) : 0;
  const callEV = (o.call ?? 0) + implied;
  type Choice = { kind: 'fold' | 'call' | 'raise'; score: number; ev: number; b?: BetOption };
  const choices: Choice[] = [
    { kind: 'fold', score: 0, ev: 0 },
    { kind: 'call', score: callEV + (style.callDown - 0.5) * 0.1 * (pot + ctx.toCall), ev: callEV },
  ];
  if (best) choices.push({ kind: 'raise', score: best.score, ev: best.b.ev, b: best.b });
  choices.sort((x, y) => y.score - x.score);
  let pick = choices[0];
  const runnerUp = choices[1];
  const close = pick.score - runnerUp.score < 0.03 * pot;
  if (close && style !== PRO_STYLE && choose(0.35)) pick = runnerUp; // bots mix close spots

  const reasons = [handLine, potOddsLine(ctx)];
  if (implied > 0) reasons.push(`Implied odds: with ${outs} outs and deep stacks you win extra when you hit (≈${evText(implied)}).`);
  const alt = (c: Choice) =>
    c.kind === 'fold'
      ? { label: 'Fold', reason: 'Folding costs nothing more.' }
      : c.kind === 'call'
        ? { label: 'Call', reason: `EV ≈ ${evText(c.ev)} chips.` }
        : { label: `Raise to ${fmt(c.b!.to)}`, reason: `EV ≈ ${evText(c.ev)} chips (they fold ≈${pct(c.b!.foldEquity)}).` };
  const other = choices.find((c) => c !== pick)!;

  if (pick.kind === 'raise') {
    const b = pick.b!;
    return {
      action: 'raise',
      to: b.to,
      sizing: b.sizing,
      confidence: close ? 'close' : 'clear',
      reasons: [...reasons, betStory(b), `Raise EV ${evText(b.ev)} vs call ${evText(callEV)}.`],
      principles: betPrinciples(b),
      ifRaised: tier >= TIER_ORDER.strong ? 'If re-raised: you can usually get it in.' : 'If re-raised: fold — your raise was mostly for fold equity.',
      alternative: alt(other),
    };
  }
  if (pick.kind === 'call') {
    if (late && facingRaise && tier <= TIER_ORDER.medium) reasons.push('Be careful: a raise this late usually means a strong hand.');
    return {
      action: 'call',
      confidence: close ? 'close' : callEV > 0.1 * pot ? 'clear' : 'standard',
      reasons: [...reasons, best ? `Raising is worse here (${evText(best.b.ev)}): weaker hands fold and better ones continue.` : 'Calling is the best option.'],
      principles: implied > 0 ? ['potOdds', 'impliedOdds'] : river ? ['riverPlay', 'potOdds'] : ['potOdds', 'potControl'],
      ifRaised: 'If raised behind you: fold unless your hand is strong.',
      alternative: alt(other),
    };
  }
  return {
    action: 'fold',
    confidence: close ? 'close' : callEV < -0.1 * pot ? 'clear' : 'standard',
    reasons: [
      ...reasons,
      `Calling loses ≈${fmt(Math.abs(callEV))} chips on average.`,
      late && facingRaise ? 'Late-street raises are rarely bluffs.' : 'The price is too high for how often you win.',
    ],
    principles: facingRaise && late ? ['bigRaises', 'discipline'] : ['potOdds', 'discipline'],
    alternative: alt(other),
  };
}
