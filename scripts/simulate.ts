/**
 * Headless bot-vs-bot simulation: plays many hands with every personality
 * and prints how each one actually plays (VPIP / PFR / chips won). Useful for
 * tuning the playbook.
 *
 *   node scripts/simulate.ts [hands=400]
 */
import { getAdvice } from '../src/advisor/advisor.ts';
import { annotate } from '../src/advisor/history.ts';
import { PRO_STYLE } from '../src/advisor/playbook.ts';
import { OpponentTracker } from '../src/advisor/tracker.ts';
import { chooseBotAction } from '../src/bots/botBrain.ts';
import { BOT_STYLES, type BotStyleKey } from '../src/bots/styles.ts';
import { addPlayer, advance, applyAction, createGame, startHand } from '../src/engine/game.ts';
import type { GameState } from '../src/engine/types.ts';
import { projectView } from '../src/engine/view.ts';

const HANDS = Number(process.argv[2] ?? 400);
// Seat 0 plays the coach's own playbook style, so we can see how the advice fares.
const lineup: (BotStyleKey | 'coach')[] = ['coach', 'lag', 'rock', 'station', 'maniac', 'tag'];
const styleOf = (k: BotStyleKey | 'coach') => (k === 'coach' ? PRO_STYLE : BOT_STYLES[k]);

const tracker = new OpponentTracker();
const won: Record<string, number> = {};
const diag: Record<string, { preNet: number; postNet: number; sdNet: number; facing: number; folds: number; raises: number }> = {};
let s: GameState = createGame({ maxSeats: lineup.length, startingStack: 4000, smallBlind: 10, bigBlind: 20 }, 1234);
lineup.forEach((k, i) => {
  s = addPlayer(s, { id: `${k}-${i}`, name: `${styleOf(k).name} #${i}`, isBot: true }, i);
});

let played = 0;
let printedAdvice = false;
const t0 = Date.now();
while (played < HANDS) {
  // Rebuy anyone who busts so the sample stays balanced.
  for (const p of s.seats) if (p && p.stack === 0) p.stack = 4000;
  s = startHand(s);
  played++;
  while (s.phase !== 'complete') {
    if (s.awaitingAdvance) {
      s = advance(s);
      continue;
    }
    const seat = s.toAct;
    const view = projectView(s, seat);
    if (!printedAdvice && s.phase === 'flop') {
      const adv = getAdvice(view);
      console.log('Sample coach advice on a flop:');
      console.log('  hand:', adv.hand?.title, '|', adv.hand?.detail);
      console.log('  win chance:', (adv.odds!.winChance * 100).toFixed(1) + '%', 'rec:', adv.recommendation?.label);
      console.log('  reasons:', adv.recommendation?.reasons);
      for (const p of adv.prospects) console.log('   ', p.name, p.winChance === null ? '' : (p.winChance * 100).toFixed(0) + '%', '-', p.read);
      for (const r of adv.roadmap) console.log('   [' + r.status + ']', r.title, '-', r.headline);
      printedAdvice = true;
    }
    const style = styleOf(lineup[seat]);
    s = applyAction(s, seat, chooseBotAction(view, style, undefined));
  }
  const v = projectView(s, -1);
  tracker.observe(v);
  const acts = annotate(s.log);
  const sawFlop = s.log.some((r) => r.street === 'flop');
  for (const [seat, net] of Object.entries(s.result!.net)) {
    const id = s.seats[Number(seat)]!.id;
    won[id] = (won[id] ?? 0) + net;
    const d = (diag[id] ??= { preNet: 0, postNet: 0, sdNet: 0, facing: 0, folds: 0, raises: 0 });
    if (s.result!.showdown) d.sdNet += net;
    else if (sawFlop) d.postNet += net;
    else d.preNet += net;
    for (const a of acts) {
      if (a.seat !== Number(seat) || a.street === 'preflop' || !a.voluntary) continue;
      if (a.facing > 0 && a.kind !== 'check') {
        d.facing++;
        if (a.kind === 'fold') d.folds++;
        if (a.aggressive) d.raises++;
      }
    }
  }
}

console.log(`\n${played} hands in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
const per100 = (x: number) => ((x / 20 / played) * 100).toFixed(1).padStart(8);
console.log('player'.padEnd(26), 'VPIP  PFR   AF    bb/100  pre-flop  no-showd  showdown  fold-vs-bet raise-vs-bet');
for (const p of s.seats) {
  if (!p) continue;
  const prof = tracker.profile(p.id);
  const st = tracker.stats[p.id];
  const d = diag[p.id];
  const vpip = st ? st.vpip / st.hands : 0;
  const pfr = st ? st.pfr / st.hands : 0;
  console.log(
    p.name.padEnd(26),
    (vpip * 100).toFixed(0).padStart(3) + '%',
    (pfr * 100).toFixed(0).padStart(3) + '%',
    prof.aggression.toFixed(1).padStart(5),
    per100(won[p.id] ?? 0),
    per100(d.preNet),
    per100(d.postNet),
    per100(d.sdNet),
    `${((d.folds / Math.max(1, d.facing)) * 100).toFixed(0)}%`.padStart(10),
    `${((d.raises / Math.max(1, d.facing)) * 100).toFixed(0)}%`.padStart(11),
  );
}
console.log('(bb/100 split: hands ending pre-flop / post-flop without showdown / at showdown)');
