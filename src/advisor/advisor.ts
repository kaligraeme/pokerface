import type { Card } from '../engine/cards.ts';
import { CATEGORY_NAMES } from '../engine/evaluator.ts';
import type { Phase, PlayerStatus } from '../engine/types.ts';
import type { PlayerView } from '../engine/view.ts';
import { type DrawInfo, hitProbability, type Texture, type Tier, TIER_LABEL } from './analysis.ts';
import { COMBO_INDEX, NUM_COMBOS } from './combos.ts';
import { type Analysis, analyzeView } from './context.ts';
import { equityVsRandom } from './equity.ts';
import { annotate } from './history.ts';
import { decide, type Recommendation, requiredEquity } from './playbook.ts';
import { pct } from './preflop.ts';
import { type Bucket, holdingsBreakdown, modelRange, type ThreatSummary, threatsAgainst } from './ranges.ts';
import { buildRoadmap, type RoadmapStep } from './roadmap.ts';
import type { OpponentTracker } from './tracker.ts';

export interface PlayerProspect {
  seat: number;
  name: string;
  position: string | null;
  isYou: boolean;
  stack: number;
  status: PlayerStatus;
  inHand: boolean;
  /** Estimated share of the pot (from your point of view). */
  winChance: number | null;
  read: string;
  shorthand: string | null;
  holdings: Bucket[];
  /** Chance their range is ahead of your current made hand right now. */
  aheadNow: number | null;
  style: string | null;
  styleSummary: string | null;
  threat: 'high' | 'medium' | 'low' | 'none';
  knownCards: Card[] | null;
}

export interface HandSummary {
  title: string;
  detail: string;
  tier: Tier | null;
  tierLabel: string;
  startingTop: number;
  draws: DrawInfo | null;
  hitNext: number | null;
  hitByRiver: number | null;
  texture: Texture | null;
}

export interface OddsSummary {
  /** Chance to win the pot (counts the times everyone yet to act folds). */
  winChance: number;
  win: number;
  tie: number;
  /** Equity when someone contests the pot. */
  equityIfCalled: number;
  uncontested: number;
  vsRandom: number;
  iterations: number;
  pot: number;
  toCall: number;
  required: number | null;
  evCall: number | null;
  spr: number | null;
}

export interface Advice {
  key: string;
  seat: number;
  handNumber: number;
  phase: Phase;
  isYourTurn: boolean;
  inHand: boolean;
  message: string | null;
  hand: HandSummary | null;
  odds: OddsSummary | null;
  recommendation: Recommendation | null;
  prospects: PlayerProspect[];
  threats: ThreatSummary | null;
  finalHands: { label: string; p: number }[];
  roadmap: RoadmapStep[];
  optionNotes: { fold: string; call: string; raise: string } | null;
}

export interface AdviceOptions {
  tracker?: OpponentTracker;
  iterations?: number;
  timeBudgetMs?: number;
}

export function adviceKey(view: PlayerView): string {
  return `${view.handNumber}:${view.phase}:${view.log.length}:${view.board.length}:${view.toAct === view.viewer ? 1 : 0}`;
}

const fmt = (n: number) => Math.round(n).toLocaleString('en-US');

export function getAdvice(view: PlayerView, opts: AdviceOptions = {}): Advice {
  const seat = view.viewer;
  const a = view.phase === 'gameover' || view.phase === 'waiting' ? null : analyzeView(view, opts);
  const base: Advice = {
    key: adviceKey(view),
    seat,
    handNumber: view.handNumber,
    phase: view.phase,
    isYourTurn: !!view.legal,
    inHand: !!a,
    message: null,
    hand: null,
    odds: null,
    recommendation: null,
    prospects: [],
    threats: null,
    finalHands: [],
    roadmap: [],
    optionNotes: null,
  };

  if (!a) {
    const me = seat >= 0 ? view.seats[seat] : null;
    base.message =
      view.phase === 'waiting'
        ? 'Waiting for the first hand.'
        : view.phase === 'gameover'
          ? 'Game over.'
          : me?.status === 'out'
            ? 'You are out of chips — you can keep watching the table.'
            : view.phase === 'complete'
              ? 'Hand complete — the log and roadmap below show how it played out.'
              : me?.status === 'folded'
              ? 'You folded this hand. Here is how the remaining players look from what you’ve seen.'
              : 'Not in this hand.';
    base.prospects = spectatorProspects(view, opts);
    base.roadmap = view.dealtIn.includes(seat) && view.phase !== 'gameover' ? buildRoadmap({ view, analysis: null, recommendation: null, threats: null }) : [];
    return base;
  }

  const rec = a.ctx ? decide(a.ctx) : null;
  const threats = a.board.length >= 3 && view.phase !== 'complete' ? combinedThreats(a) : null;

  base.recommendation = rec;
  base.threats = threats;
  base.hand = handSummary(a);
  base.odds = oddsSummary(a);
  base.prospects = prospects(a, opts, threats);
  base.finalHands = a.sim.finalCategories
    .map((p, c) => ({ label: CATEGORY_NAMES[c], p }))
    .filter((x) => x.p >= 0.005)
    .reverse();
  base.roadmap = buildRoadmap({ view, analysis: a, recommendation: rec, threats });
  base.optionNotes = a.ctx ? optionNotes(a, rec) : null;
  return base;
}

function handSummary(a: Analysis): HandSummary {
  const unseen = 52 - 2 - a.board.length;
  if (!a.made) {
    return {
      title: `${a.hand.name} (${a.hand.key})`,
      detail: `Top ${pct(a.hand.top, a.hand.top < 0.1 ? 1 : 0)} of starting hands${a.me.position ? ` · ${a.me.position}` : ''}`,
      tier: null,
      tierLabel: a.hand.top <= 0.05 ? 'Premium' : a.hand.top <= 0.15 ? 'Strong' : a.hand.top <= 0.35 ? 'Playable' : 'Weak',
      startingTop: a.hand.top,
      draws: null,
      hitNext: null,
      hitByRiver: null,
      texture: null,
    };
  }
  const d = a.made.draws;
  const toCome = a.board.length === 3 ? 2 : a.board.length === 4 ? 1 : 0;
  return {
    title: a.made.label,
    detail: a.made.handName,
    tier: a.made.tier,
    tierLabel: TIER_LABEL[a.made.tier],
    startingTop: a.hand.top,
    draws: d.outs > 0 || d.labels.length ? d : null,
    hitNext: d.outs > 0 && toCome > 0 ? hitProbability(d.outs, unseen, 1) : null,
    hitByRiver: d.outs > 0 && toCome > 0 ? hitProbability(d.outs, unseen, toCome) : null,
    texture: a.texture,
  };
}

function oddsSummary(a: Analysis): OddsSummary {
  const v = a.view;
  const toCall = v.legal?.callAmount ?? Math.max(0, Math.min(v.currentBet - a.me.bet, a.me.stack));
  const required = toCall > 0 ? requiredEquity(toCall, v.pot) : null;
  const e = a.sim.equityContested;
  const live = a.opponents.length;
  // Runs where nobody else continued are always outright wins; report win/split for contested pots.
  const contested = Math.max(1e-9, 1 - a.sim.uncontested);
  return {
    winChance: e,
    win: Math.max(0, (a.sim.win - a.sim.uncontested) / contested),
    tie: a.sim.tie / contested,
    equityIfCalled: e,
    uncontested: a.sim.uncontested,
    vsRandom: v.phase === 'complete' ? a.sim.equity : equityVsRandom(a.hole, a.board, Math.max(1, live)),
    iterations: a.sim.iterations,
    pot: v.pot,
    toCall,
    required,
    evCall: toCall > 0 ? e * (v.pot + toCall) - toCall : null,
    spr: a.ctx ? a.ctx.spr : null,
  };
}

function threatLevel(theirs: number, mine: number): PlayerProspect['threat'] {
  if (theirs >= mine) return 'high';
  if (theirs >= mine * 0.5) return 'medium';
  return 'low';
}

function prospects(a: Analysis, opts: AdviceOptions, threats: ThreatSummary | null): PlayerProspect[] {
  const v = a.view;
  const out: PlayerProspect[] = [];
  // Shares of a contested pot (yours + everyone else's sum to 100%).
  const contested = Math.max(1e-9, 1 - a.sim.uncontested);
  const myEq = a.sim.equityContested;
  out.push({
    seat: a.seat,
    name: a.me.name,
    position: a.me.position,
    isYou: true,
    stack: a.me.stack,
    status: a.me.status,
    inHand: true,
    winChance: myEq,
    read: a.made ? a.made.label : `${a.hand.name} — top ${pct(a.hand.top, 1)}`,
    shorthand: null,
    holdings: [],
    aheadNow: threats ? 1 - threats.aheadNow : null,
    style: null,
    styleSummary: null,
    threat: 'none',
    knownCards: a.hole,
  });
  const eqBySeat = new Map(a.sim.opponents.map((o) => [o.seat, o.equity / contested]));
  for (const seat of v.dealtIn) {
    if (seat === a.seat) continue;
    const s = v.seats[seat];
    if (!s) continue;
    const profile = opts.tracker?.profile(s.id);
    const model = a.models.get(seat);
    const inHand = s.status === 'active' || s.status === 'allin';
    const eq = eqBySeat.get(seat) ?? null;
    let aheadNow: number | null = null;
    if (model && a.made && v.phase !== 'complete') aheadNow = threatsAgainst(a.made.score, model.weights, a.board).aheadNow;
    const known = a.known.get(seat) ?? null;
    out.push({
      seat,
      name: s.name,
      position: s.position,
      isYou: false,
      stack: s.stack,
      status: s.status,
      inHand,
      winChance: inHand ? eq : 0,
      read: !inHand ? 'Folded' : known ? `Cards face up` : (model?.description ?? ''),
      shorthand: model && a.board.length < 3 ? model.shorthand : null,
      holdings: model && inHand ? holdingsBreakdown(model.weights, a.board).slice(0, 4) : [],
      aheadNow,
      style: profile && profile.hands >= 6 ? profile.style : null,
      styleSummary: profile ? profile.summary : null,
      threat: !inHand || eq === null ? 'none' : threatLevel(eq, myEq),
      knownCards: known,
    });
  }
  return out;
}

/** Prospects from public info only, when you are not in the hand. */
function spectatorProspects(view: PlayerView, opts: AdviceOptions): PlayerProspect[] {
  if (view.phase === 'waiting' || view.phase === 'gameover') return [];
  const acts = annotate(view.log);
  const me = view.viewer >= 0 ? view.seats[view.viewer] : null;
  const dead = [...(me?.hole ?? []), ...view.board];
  return view.dealtIn
    .filter((i) => i !== view.viewer)
    .map((seat): PlayerProspect | null => {
      const s = view.seats[seat];
      if (!s) return null;
      const inHand = s.status === 'active' || s.status === 'allin';
      const profile = opts.tracker?.profile(s.id);
      const model = inHand && !s.hole ? modelRange(view, seat, acts, dead, profile) : null;
      return {
        seat,
        name: s.name,
        position: s.position,
        isYou: false,
        stack: s.stack,
        status: s.status,
        inHand,
        winChance: null,
        read: !inHand ? 'Folded' : s.hole ? 'Cards face up' : (model?.description ?? ''),
        shorthand: model && view.board.length < 3 ? model.shorthand : null,
        holdings: model ? holdingsBreakdown(model.weights, view.board).slice(0, 4) : [],
        aheadNow: null,
        style: profile && profile.hands >= 6 ? profile.style : null,
        styleSummary: profile ? profile.summary : null,
        threat: 'none',
        knownCards: s.hole,
      };
    })
    .filter((p): p is PlayerProspect => p !== null);
}

function combinedThreats(a: Analysis): ThreatSummary | null {
  if (!a.made) return null;
  const parts: ThreatSummary[] = [];
  for (const m of a.models.values()) parts.push(threatsAgainst(a.made.score, m.weights, a.board));
  for (const cards of a.known.values()) {
    // a face-up hand is either ahead or not
    const t = threatsAgainst(a.made.score, oneCombo(cards), a.board);
    parts.push(t);
  }
  if (!parts.length) return null;
  const behindAll = parts.reduce((p, t) => p * (1 - t.aheadNow), 1);
  const merged = new Map<string, number>();
  for (const t of parts) for (const b of t.beatenBy) merged.set(b.label, (merged.get(b.label) ?? 0) + b.share / parts.length);
  return {
    aheadNow: 1 - behindAll,
    beatenBy: [...merged.entries()].map(([label, share]) => ({ label, share })).sort((x, y) => y.share - x.share),
  };
}

/** A "range" containing exactly one known hand. */
function oneCombo(cards: Card[]): Float64Array {
  const w = new Float64Array(NUM_COMBOS);
  const i = COMBO_INDEX[cards[0] * 52 + cards[1]];
  if (i >= 0) w[i] = 1;
  return w;
}

function optionNotes(a: Analysis, rec: Recommendation | null): Advice['optionNotes'] {
  const ctx = a.ctx!;
  const L = ctx.legal;
  const E = ctx.equity;
  const req = requiredEquity(ctx.toCall, ctx.pot);
  const ev = E * (ctx.pot + ctx.toCall) - ctx.toCall;
  const tag = (kind: 'fold' | 'call' | 'raise') => {
    if (!rec) return '';
    const match =
      (kind === 'fold' && rec.action === 'fold') ||
      (kind === 'call' && (rec.action === 'call' || rec.action === 'check')) ||
      (kind === 'raise' && (rec.action === 'bet' || rec.action === 'raise' || rec.action === 'allin'));
    return match ? '★ Coach’s pick. ' : '';
  };
  const fold = L.canCheck
    ? `${tag('fold')}You can check for free — folding here only throws away your chance to win.`
    : `${tag('fold')}Fold: give up the ${fmt(a.me.committed)} you’ve put in. Calling needs ${pct(req)} equity; you have ≈${pct(E)}.`;
  const call = L.canCheck
    ? `${tag('call')}Check: see the next card for free and keep the pot small. Your chance to win ≈${pct(a.sim.equity)}.`
    : `${tag('call')}Call ${fmt(L.callAmount)} into ${fmt(ctx.pot)}: need ${pct(req)}, you have ≈${pct(E)} → EV ≈ ${ev >= 0 ? '+' : '−'}${fmt(Math.abs(ev))} chips.`;
  let raise: string;
  if (!L.canRaise) raise = 'Raising is not available here.';
  else {
    const half = Math.max(L.minRaiseTo, Math.min(L.maxRaiseTo, Math.round(L.playerBet + ctx.toCall + 0.5 * (ctx.pot + ctx.toCall))));
    const potSize = Math.max(L.minRaiseTo, Math.min(L.maxRaiseTo, Math.round(L.playerBet + ctx.toCall + (ctx.pot + ctx.toCall))));
    const suggestion = rec && (rec.action === 'bet' || rec.action === 'raise' || rec.action === 'allin') ? ` Suggested: ${rec.label}${rec.sizing ? ` (${rec.sizing})` : ''}.` : '';
    raise = `${tag('raise')}${L.raiseKind === 'bet' ? 'Bet' : 'Raise'}: wins immediately when everyone folds and builds the pot when you’re ahead. ½ pot ≈ ${fmt(half)}, pot ≈ ${fmt(potSize)}.${suggestion}`;
  }
  return { fold, call, raise };
}
