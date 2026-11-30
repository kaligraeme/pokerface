import { type Card, cardsLabel, rankOf, RANK_NAMES, SUIT_SYMBOLS, suitOf } from '../engine/cards.ts';
import { CATEGORY_NAMES, evaluate, STRAIGHT_HIGH } from '../engine/evaluator.ts';
import { type Street, STREETS } from '../engine/types.ts';
import type { PlayerView } from '../engine/view.ts';
import { hitProbability, TIER_ORDER } from './analysis.ts';
import type { Analysis } from './context.ts';
import { annotate, describeStreet } from './history.ts';
import type { Recommendation } from './playbook.ts';
import { pct } from './preflop.ts';
import type { ThreatSummary } from './ranges.ts';

export type RoadmapPhase = Street | 'showdown';

export interface RoadmapStep {
  phase: RoadmapPhase;
  title: string;
  status: 'done' | 'current' | 'upcoming' | 'skipped';
  headline: string;
  bullets: string[];
}

const TITLES: Record<RoadmapPhase, string> = { preflop: 'Pre-flop', flop: 'The flop', turn: 'The turn', river: 'The river', showdown: 'Showdown' };
const PHASES: RoadmapPhase[] = ['preflop', 'flop', 'turn', 'river', 'showdown'];

// ─── Flop outcome odds for a starting hand ─────────────────────────────────

export interface FlopOdds {
  pairOrBetter: number;
  twoPairOrBetter: number;
  setOrBetter: number;
  flushDraw: number;
  straightDraw: number;
  miss: number;
}

const flopCache = new Map<string, FlopOdds>();

/** How often this hand flops something, by simulating random flops. */
export function flopOdds(hole: readonly Card[], iterations = 4000): FlopOdds {
  const key = [...hole].sort((a, b) => a - b).join(',');
  const hit = flopCache.get(key);
  if (hit) return hit;
  const deck: Card[] = [];
  for (let c = 0; c < 52; c++) if (!hole.includes(c)) deck.push(c);
  const r1 = rankOf(hole[0]);
  const r2 = rankOf(hole[1]);
  const pocket = r1 === r2;
  let pair = 0;
  let two = 0;
  let set = 0;
  let fd = 0;
  let sd = 0;
  let miss = 0;
  const hand = new Array<Card>(5);
  hand[0] = hole[0];
  hand[1] = hole[1];
  for (let it = 0; it < iterations; it++) {
    for (let k = 0; k < 3; k++) {
      const j = k + Math.floor(Math.random() * (deck.length - k));
      const t = deck[k];
      deck[k] = deck[j];
      deck[j] = t;
      hand[2 + k] = deck[k];
    }
    const flopRanks = [rankOf(deck[0]), rankOf(deck[1]), rankOf(deck[2])];
    const cat = evaluate(hand, 5) >> 20;
    const hits = pocket ? (flopRanks.includes(r1) ? 1 : 0) : (flopRanks.includes(r1) ? 1 : 0) + (flopRanks.includes(r2) ? 1 : 0);
    const madeBig = cat >= 4; // straight or flush needs both hole cards on a 3-card flop
    const isPairPlus = pocket || hits > 0 || madeBig;
    const isTwoPlus = madeBig || (pocket ? hits > 0 : hits === 2 || (hits === 1 && cat >= 3));
    const isSetPlus = madeBig || (pocket ? hits > 0 : hits >= 1 && cat >= 3);
    let flushDraw = false;
    let straightDraw = false;
    if (cat < 5) {
      for (let s = 0; s < 4; s++) {
        const cnt = hand.filter((c) => suitOf(c) === s).length;
        const holeCnt = (suitOf(hole[0]) === s ? 1 : 0) + (suitOf(hole[1]) === s ? 1 : 0);
        if (cnt === 4 && holeCnt >= 1) flushDraw = true;
      }
    }
    if (cat < 4) {
      let mask = 0;
      for (const c of hand) mask |= 1 << rankOf(c);
      const flopMask = (1 << flopRanks[0]) | (1 << flopRanks[1]) | (1 << flopRanks[2]);
      let outsRanks = 0;
      for (let r = 0; r < 13; r++) {
        if (!(mask & (1 << r)) && STRAIGHT_HIGH[mask | (1 << r)] >= 0 && STRAIGHT_HIGH[flopMask | (1 << r)] < 0) outsRanks++;
      }
      if (outsRanks >= 2) straightDraw = true;
    }
    if (isPairPlus) pair++;
    if (isTwoPlus) two++;
    if (isSetPlus) set++;
    if (flushDraw || cat === 5) fd++;
    if (straightDraw || cat === 4) sd++;
    const missed = pocket ? !isSetPlus && flopRanks.some((r) => r > r1) : !isPairPlus;
    if (missed && !flushDraw && !straightDraw) miss++;
  }
  const n = iterations;
  const res = { pairOrBetter: pair / n, twoPairOrBetter: two / n, setOrBetter: set / n, flushDraw: fd / n, straightDraw: sd / n, miss: miss / n };
  if (flopCache.size > 200) flopCache.clear();
  flopCache.set(key, res);
  return res;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function phaseIndex(view: PlayerView): number {
  switch (view.phase) {
    case 'preflop':
      return 0;
    case 'flop':
      return 1;
    case 'turn':
      return 2;
    case 'river':
      return 3;
    default:
      return 4;
  }
}

/** Largest bet (as a fraction of the pot) worth calling with this equity. */
function maxCallFraction(e: number): string {
  if (e >= 0.5) return 'any size';
  const f = e / (1 - 2 * e);
  if (f >= 1) return 'about a pot-sized bet';
  if (f >= 0.6) return 'about ⅔ pot';
  if (f >= 0.45) return 'about ½ pot';
  if (f >= 0.3) return 'about ⅓ pot';
  return 'a small bet (≈¼ pot)';
}

function scareCards(a: Analysis): string[] {
  const out: string[] = [];
  const tex = a.texture;
  if (!tex) return out;
  if (tex.flushDrawPossible) {
    const suits = [0, 1, 2, 3].filter((s) => a.board.filter((c) => suitOf(c) === s).length === 2);
    if (suits.length) out.push(`a third ${suits.map((s) => SUIT_SYMBOLS[s]).join(' or ')} (completes flushes)`);
  }
  if (tex.straightPossible) out.push('cards that connect the board (straights)');
  const made = a.made;
  if (made && made.category === 1) {
    const top = Math.max(...a.board.map(rankOf));
    if (top < 12) out.push(`an overcard (${RANK_NAMES[Math.min(12, top + 1)]} or higher)`);
  }
  return out;
}

// ─── Roadmap ────────────────────────────────────────────────────────────────

export interface RoadmapInput {
  view: PlayerView;
  analysis: Analysis | null;
  recommendation: Recommendation | null;
  threats: ThreatSummary | null;
}

export function buildRoadmap({ view, analysis: a, recommendation: rec, threats }: RoadmapInput): RoadmapStep[] {
  const seat = view.viewer;
  const me = seat >= 0 ? view.seats[seat] : null;
  const now = phaseIndex(view);
  const acts = a?.acts ?? annotate(view.log);
  const foldedAct = view.log.find((r) => r.seat === seat && r.kind === 'fold');
  const foldedAt = foldedAct ? STREETS.indexOf(foldedAct.street) : -1;
  const endedEarly = view.phase === 'complete' && view.result && !view.result.showdown;
  const lastStreetPlayed = endedEarly ? Math.max(...view.log.map((r) => STREETS.indexOf(r.street))) : 3;

  return PHASES.map((phase, i): RoadmapStep => {
    const title = TITLES[phase];
    if (foldedAt >= 0 && i > foldedAt) {
      return { phase, title, status: 'skipped', headline: `You folded on the ${STREETS[foldedAt]}.`, bullets: [] };
    }
    if (endedEarly && i > lastStreetPlayed && foldedAt < 0) {
      return { phase, title, status: 'skipped', headline: 'Hand ended before this street.', bullets: [] };
    }
    if (phase === 'showdown') return showdownStep(view, a, threats, now);
    const street = phase as Street;
    if (i < now || i === foldedAt || (view.phase === 'complete' && i <= now)) return doneStep(view, street, acts, seat);
    if (i === now) return currentStep(view, street, a, rec, me?.name ?? 'You');
    return upcomingStep(street, a, view);
  });
}

function doneStep(view: PlayerView, street: Street, acts: Analysis['acts'], seat: number): RoadmapStep {
  const what = describeStreet(acts, seat, street);
  const boardCards = street === 'flop' ? view.board.slice(0, 3) : street === 'turn' ? view.board.slice(3, 4) : street === 'river' ? view.board.slice(4, 5) : [];
  const onStreet = view.log.filter((r) => r.street === street);
  const folded = new Set(onStreet.filter((r) => r.kind === 'fold').map((r) => r.seat));
  const continued = new Set(onStreet.map((r) => r.seat).filter((s) => !folded.has(s))).size;
  const bullets: string[] = [];
  if (boardCards.length) bullets.push(`Board: ${cardsLabel(boardCards)}`);
  if (continued > 1) bullets.push(street === 'preflop' ? `${continued} players saw the flop.` : `${continued} players continued.`);
  return { phase: street, title: TITLES[street], status: 'done', headline: what ? `You ${what}.` : street === 'preflop' ? 'You posted a blind and saw the flop.' : 'No action from you.', bullets };
}

function currentStep(view: PlayerView, street: Street, a: Analysis | null, rec: Recommendation | null, myName: string): RoadmapStep {
  void myName;
  const bullets: string[] = [];
  if (!a) return { phase: street, title: TITLES[street], status: 'current', headline: 'Watching this street.', bullets };
  const desc = a.made ? `${a.made.label}` : `${a.hand.name} (top ${pct(a.hand.top, 1)})`;
  if (rec) {
    bullets.push(...rec.reasons.slice(0, 2));
    if (rec.ifRaised) bullets.push(rec.ifRaised);
    if (rec.alternative) bullets.push(`Alternative — ${rec.alternative.label}: ${rec.alternative.reason}`);
    return { phase: street, title: TITLES[street], status: 'current', headline: `${rec.label} — ${desc}.`, bullets };
  }
  const toAct = view.toAct >= 0 ? view.seats[view.toAct]?.name : null;
  bullets.push(`Your chance to win right now: ${pct(a.sim.equity)}.`);
  if (a.made?.draws.outs) bullets.push(`${a.made.draws.labels[0] ?? 'Draw'}: ${a.made.draws.outs} outs.`);
  return {
    phase: street,
    title: TITLES[street],
    status: 'current',
    headline: toAct ? `Waiting for ${toAct} — you hold ${desc}.` : `You hold ${desc}.`,
    bullets,
  };
}

function upcomingStep(street: Street, a: Analysis | null, view: PlayerView): RoadmapStep {
  const title = TITLES[street];
  if (!a) return { phase: street, title, status: 'upcoming', headline: '—', bullets: [] };
  const bullets: string[] = [];
  const aggressor = a.acts.some((x) => x.street === 'preflop' && x.aggressive && x.seat === a.seat);
  const unseen = 52 - 2 - a.board.length;

  if (street === 'flop') {
    const f = flopOdds(a.hole);
    const odds = a.hand.pair
      ? [`a set or better ${pct(f.setOrBetter)}`]
      : [`pair or better ${pct(f.pairOrBetter)}`, `two pair or better ${pct(f.twoPairOrBetter)}`];
    if (a.hand.suited) odds.push(`flush draw+ ${pct(f.flushDraw)}`);
    if (f.straightDraw >= 0.05) odds.push(`straight draw+ ${pct(f.straightDraw)}`);
    bullets.push(`Hit chances: ${odds.join(', ')}.`);
    bullets.push(
      a.hand.pair
        ? 'Flop a set → bet for value (bigger on wet boards). No set but no overcards → bet your overpair for value.'
        : 'Hit top pair or better → bet ½–⅔ pot for value and protection.',
    );
    bullets.push('Strong draw (8+ outs) → semi-bluff as the aggressor, or call when the price fits (outs × 4 ≈ % by the river).');
    bullets.push(
      aggressor
        ? 'Miss → as the pre-flop raiser, c-bet ⅓ pot once on dry, high-card boards heads-up; otherwise check and fold to pressure.'
        : 'Miss → check; fold to a bet unless you have a pair or a good draw.',
    );
    const headline = a.hand.pair
      ? `About ${pct(f.miss)} of flops bring overcards and no set — plan for it.`
      : `You'll miss the flop about ${pct(f.miss)} of the time — plan for it.`;
    return { phase: street, title, status: 'upcoming', headline, bullets };
  }

  const made = a.made;
  const draws = made?.draws;
  const tier = made ? TIER_ORDER[made.tier] : 0;

  if (street === 'turn') {
    if (made && tier >= TIER_ORDER.strong) {
      const scares = scareCards(a);
      bullets.push('Keep betting ⅔–¾ pot for value on safe cards.');
      if (scares.length) bullets.push(`Slow down if the turn brings ${scares.join(', or ')}.`);
    } else if (draws && draws.outs > 0) {
      const p = hitProbability(draws.outs, unseen, 1);
      bullets.push(`${draws.outs} outs → ${pct(p)} to hit on the turn, ${pct(hitProbability(draws.outs, unseen, 2))} by the river.`);
      bullets.push(`If you miss, call a turn bet only up to ${maxCallFraction(hitProbability(draws.outs, unseen - 1, 1))} (direct odds).`);
    } else if (made && tier >= TIER_ORDER.medium) {
      bullets.push('Pot control: check-call small bets, fold to big pressure.');
    } else {
      bullets.push('Without improvement, check and give up to real resistance.');
    }
    return { phase: street, title, status: 'upcoming', headline: made ? `Holding ${made.label} going into the turn.` : 'Plan for the turn.', bullets };
  }

  if (street === 'river') {
    const cur = made?.category ?? 0;
    const better = a.sim.finalCategories.reduce((t, p, c) => (c > cur ? t + p : t), 0);
    if (view.phase === 'flop' || view.phase === 'turn') bullets.push(`Chance your hand improves to a better category by the river: ${pct(better)}.`);
    bullets.push('No more cards after the river: value-bet strong hands (~⅔ pot), and call bets only when your hand beats enough of their range for the price.');
    if (draws && draws.outs >= 8) bullets.push('If your draw misses, give up — or bluff only if you have been the aggressor and the story makes sense.');
    if (made && made.category >= 1 && tier <= TIER_ORDER.medium && tier >= TIER_ORDER.weak) bullets.push('With one medium pair, check and bluff-catch small bets; fold to large raises.');
    return { phase: street, title, status: 'upcoming', headline: 'Final decisions with full information.', bullets };
  }

  return { phase: street, title, status: 'upcoming', headline: '', bullets };
}

function showdownStep(view: PlayerView, a: Analysis | null, threats: ThreatSummary | null, now: number): RoadmapStep {
  const title = TITLES.showdown;
  const seat = view.viewer;
  if (view.phase === 'complete' && view.result) {
    const r = view.result;
    const net = r.net[seat] ?? 0;
    const shown = r.shown.find((h) => h.seat === seat);
    const bullets: string[] = [r.summary];
    if (shown) bullets.push(`Your hand: ${shown.handName}.`);
    for (const h of r.shown) if (h.seat !== seat) bullets.push(`${view.seats[h.seat]?.name ?? 'Opponent'} showed ${cardsLabel(h.hole)} — ${h.handName}.`);
    return {
      phase: 'showdown',
      title,
      status: 'current',
      headline: net > 0 ? `You won ${net.toLocaleString('en-US')} chips.` : net < 0 ? `You lost ${(-net).toLocaleString('en-US')} chips.` : 'You broke even.',
      bullets,
    };
  }
  const bullets: string[] = ['The last player to bet or raise on the river shows first; others can muck losing hands.'];
  if (a) {
    if (a.board.length >= 3 && threats) {
      bullets.push(`Right now your ${a.made?.handName ?? 'hand'} beats about ${pct(1 - threats.aheadNow)} of your opponents' likely holdings.`);
      const top = threats.beatenBy.slice(0, 3).filter((b) => b.share >= 0.01);
      if (top.length) bullets.push(`Hands that beat you now: ${top.map((b) => `${b.label} (${pct(b.share)})`).join(', ')}.`);
    } else {
      bullets.push(`Pre-flop, ${a.hand.name} wins about ${pct(a.sim.equityContested)} of showdowns against the likely field.`);
    }
    const best = a.sim.finalCategories.map((p, c) => ({ p, c })).filter((x) => x.p >= 0.03).sort((x, y) => y.p - x.p).slice(0, 3);
    if (now < 3 && best.length) bullets.push(`Most likely final hands: ${best.map((x) => `${CATEGORY_NAMES[x.c]} ${pct(x.p)}`).join(', ')}.`);
  }
  return { phase: 'showdown', title, status: 'upcoming', headline: 'If it gets to showdown…', bullets };
}
