import { describe, expect, it } from 'vitest';
import { getAdvice } from '../src/advisor/advisor.ts';
import { analyzeHand, boardTexture } from '../src/advisor/analysis.ts';
import { simulate } from '../src/advisor/equity.ts';
import { rangeShorthand, startingHand, topRangeShorthand } from '../src/advisor/preflop.ts';
import { BOT_STYLES } from '../src/bots/styles.ts';
import { chooseBotAction } from '../src/bots/botBrain.ts';
import { parseCards } from '../src/engine/cards.ts';
import { advance, applyAction, getLegalActions, startHand } from '../src/engine/game.ts';
import { seedRng, nextFloat } from '../src/engine/rng.ts';
import type { GameState } from '../src/engine/types.ts';
import { projectView } from '../src/engine/view.ts';
import { chipsOf, deal, rig, table } from './helpers.ts';

describe('equity', () => {
  it('AA is ~85% vs one random hand', () => {
    const r = simulate(parseCards('As Ah'), [], [{ seat: 1 }], { iterations: 20000, timeBudgetMs: 5000, seed: 1 });
    expect(r.equity).toBeGreaterThan(0.83);
    expect(r.equity).toBeLessThan(0.87);
  });

  it('a made flush vs a known pair on the river is 100%', () => {
    const r = simulate(parseCards('Ah Kh'), parseCards('2h 7h 9h Jc 3d'), [{ seat: 1, known: parseCards('Qs Qd') }], { iterations: 500, seed: 2 });
    expect(r.equity).toBe(1);
  });

  it('players yet to act only sometimes join the pot', () => {
    const r = simulate(parseCards('7c 2d'), [], [{ seat: 1, participation: 0.2 }], { iterations: 5000, seed: 3 });
    expect(r.uncontested).toBeGreaterThan(0.75);
    expect(r.equity).toBeGreaterThan(r.equityContested);
  });
});

describe('hand reading', () => {
  it('labels relative hand strength', () => {
    expect(analyzeHand(parseCards('As Kd'), parseCards('Ah 7c 2d')).label).toBe('Top pair, top kicker');
    expect(analyzeHand(parseCards('Qs Qd'), parseCards('Jh 7c 2d')).label).toBe('Overpair (Queens)');
    expect(analyzeHand(parseCards('7s 7d'), parseCards('Jh 7c 2d')).label).toBe('Set of Sevens');
    const fd = analyzeHand(parseCards('Ah 5h'), parseCards('Kh 9h 2c'));
    expect(fd.draws.nutFlushDraw).toBe(true);
    expect(fd.draws.outs).toBe(9);
    expect(fd.tier).toBe('draw');
    const oesd = analyzeHand(parseCards('9s 8d'), parseCards('7h 6c 2d'));
    expect(oesd.draws.oesd).toBe(true);
    expect(oesd.draws.outs).toBe(8);
  });

  it('describes board texture', () => {
    expect(boardTexture(parseCards('Kd 7c 2h'))!.label).toBe('Dry');
    expect(['Wet', 'Very wet']).toContain(boardTexture(parseCards('9h 8h 7c'))!.label);
  });

  it('writes ranges in chart notation', () => {
    expect(startingHand(parseCards('As Ad')).top).toBeLessThan(0.006);
    expect(rangeShorthand((id) => id === 12 * 13 + 12 || id === 11 * 13 + 11)).toBe('KK+');
    expect(topRangeShorthand(0.03)).toMatch(/^\w\w\+/);
  });
});

function toActWith(s: GameState, cards: string): GameState {
  return rig(s, { [s.toAct]: cards }, '2c 7d 9h Jc 3s');
}

describe('coach recommendations', () => {
  it('opens AA and folds 72o under the gun', () => {
    let s = deal(table([2000, 2000, 2000, 2000, 2000, 2000]));
    expect(s.positions[s.toAct]).toBe('UTG');
    s = toActWith(s, 'As Ah');
    const aa = getAdvice(projectView(s, s.toAct));
    expect(aa.recommendation?.action).toBe('raise');
    expect(aa.recommendation?.amount).toBe(60);
    expect(aa.roadmap.map((r) => r.status)).toEqual(['current', 'upcoming', 'upcoming', 'upcoming', 'upcoming']);
    expect(aa.prospects[0].isYou).toBe(true);
    expect(aa.prospects).toHaveLength(6);

    s = toActWith(s, '7c 2d');
    expect(getAdvice(projectView(s, s.toAct)).recommendation?.action).toBe('fold');
  });

  it('raises a flopped nut flush when bet into', () => {
    let s = deal(table([2000, 2000]));
    s = rig(s, { 0: '9c 9d', 1: 'Ah Kh' }, '2h 7h 9h Jc 3s');
    s = applyAction(s, 0, { kind: 'call' });
    s = applyAction(s, 1, { kind: 'check' });
    s = advance(s);
    s = applyAction(s, 1, { kind: 'check' });
    s = applyAction(s, 0, { kind: 'bet', amount: 30 });
    const adv = getAdvice(projectView(s, 1));
    expect(adv.hand?.title).toBe('Nut flush');
    expect(['raise', 'allin']).toContain(adv.recommendation?.action);
    expect(adv.odds!.required).toBeCloseTo(30 / 100, 2);
    expect(adv.optionNotes?.raise).toContain('★');
  });

  it('folds weak hands to a big all-in', () => {
    let s = deal(table([2000, 2000, 2000]));
    s = applyAction(s, 0, { kind: 'allin' });
    s = rig(s, { 1: '8c 3d' }, '2c 7d 9h Jc 3s');
    const adv = getAdvice(projectView(s, 1));
    expect(adv.recommendation?.action).toBe('fold');
    s = rig(s, { 1: 'Kc Kd' }, '2c 7d 9h Jc 3s');
    expect(getAdvice(projectView(s, 1)).recommendation?.action).toBe('call');
  });
});

describe('bots and coach in full games', () => {
  it('only ever produce legal actions', () => {
    const rng = seedRng(99);
    const rand = () => nextFloat(rng);
    const styles = Object.values(BOT_STYLES);
    for (let game = 0; game < 2; game++) {
      let s = table([1500, 1500, 1500, 1500, 1500, 1500], { blindsUpEveryHands: 6 });
      const total = chipsOf(s);
      for (let hand = 0; hand < 20 && s.phase !== 'gameover'; hand++) {
        s = startHand(s);
        if (s.phase === 'gameover') break;
        let guard = 0;
        while (s.phase !== 'complete') {
          if (guard++ > 300) throw new Error('hand stuck');
          if (s.awaitingAdvance) {
            s = advance(s);
            continue;
          }
          const seat = s.toAct;
          const view = projectView(s, seat);
          if (guard % 3 === 0) {
            const adv = getAdvice(view, { iterations: 600, timeBudgetMs: 30 });
            const rec = adv.recommendation!;
            const legal = getLegalActions(s, seat)!;
            if (rec.action === 'bet' || rec.action === 'raise') {
              expect(rec.amount).toBeGreaterThanOrEqual(legal.minRaiseTo);
              expect(rec.amount).toBeLessThanOrEqual(legal.maxRaiseTo);
            }
            if (rec.action === 'check') expect(legal.canCheck).toBe(true);
            if (rec.action === 'call') expect(legal.canCall).toBe(true);
          }
          const action = chooseBotAction(view, styles[seat % styles.length], undefined, rand);
          s = applyAction(s, seat, action);
        }
        expect(chipsOf(s)).toBe(total);
      }
    }
  }, 60000);
});
