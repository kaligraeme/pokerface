import { describe, expect, it } from 'vitest';
import { advance, applyAction, EngineError, getLegalActions, startHand } from '../src/engine/game.ts';
import { nextInt, seedRng } from '../src/engine/rng.ts';
import type { GameState, PlayerAction } from '../src/engine/types.ts';
import { projectView } from '../src/engine/view.ts';
import { chipsOf, deal, rig, table } from './helpers.ts';

function runOut(s: GameState): GameState {
  while (s.awaitingAdvance) s = advance(s);
  return s;
}

describe('blinds and action order', () => {
  it('heads-up: button posts the small blind and acts first pre-flop, last post-flop', () => {
    let s = deal(table([1000, 1000]));
    expect(s.button).toBe(0);
    expect(s.sbSeat).toBe(0);
    expect(s.bbSeat).toBe(1);
    expect(s.toAct).toBe(0);
    s = applyAction(s, 0, { kind: 'call' });
    expect(s.toAct).toBe(1); // BB option
    s = applyAction(s, 1, { kind: 'check' });
    expect(s.awaitingAdvance).toBe(true);
    s = advance(s);
    expect(s.phase).toBe('flop');
    expect(s.board).toHaveLength(3);
    expect(s.toAct).toBe(1); // BB first post-flop
  });

  it('4-handed: UTG opens, BB gets the option', () => {
    let s = deal(table([1000, 1000, 1000, 1000]));
    expect([s.button, s.sbSeat, s.bbSeat, s.toAct]).toEqual([0, 1, 2, 3]);
    expect(s.positions).toEqual({ 0: 'BTN', 1: 'SB', 2: 'BB', 3: 'CO' });
    s = applyAction(s, 3, { kind: 'call' });
    s = applyAction(s, 0, { kind: 'call' });
    s = applyAction(s, 1, { kind: 'call' });
    expect(s.toAct).toBe(2);
    const legal = getLegalActions(s, 2)!;
    expect(legal.canCheck).toBe(true);
    expect(legal.canRaise).toBe(true);
    s = applyAction(s, 2, { kind: 'check' });
    expect(s.awaitingAdvance).toBe(true);
    expect(chipsOf(s)).toBe(4000);
  });

  it('rejects out-of-turn and illegal actions', () => {
    const s = deal(table([1000, 1000, 1000]));
    expect(() => applyAction(s, 1, { kind: 'call' })).toThrow(EngineError);
    expect(() => applyAction(s, 0, { kind: 'check' })).toThrow(/call/);
    expect(() => applyAction(s, 0, { kind: 'raise', amount: 30 })).toThrow(/Minimum/);
  });
});

describe('raising rules', () => {
  it('minimum re-raise equals the previous raise size', () => {
    let s = deal(table([1000, 1000, 1000]));
    s = applyAction(s, 0, { kind: 'raise', amount: 60 }); // raise of 40
    const legal = getLegalActions(s, 1)!;
    expect(legal.minRaiseTo).toBe(100);
    expect(() => applyAction(s, 1, { kind: 'raise', amount: 90 })).toThrow(/Minimum/);
    s = applyAction(s, 1, { kind: 'raise', amount: 100 });
    expect(s.currentBet).toBe(100);
    expect(getLegalActions(s, 2)!.minRaiseTo).toBe(140);
  });

  it('an all-in for less than a full raise does not reopen betting', () => {
    // BTN 1000, SB 1000, BB 35 (posts 20, 15 behind)
    let s = deal(table([1000, 1000, 35]));
    s = applyAction(s, 0, { kind: 'call' });
    s = applyAction(s, 1, { kind: 'call' });
    s = applyAction(s, 2, { kind: 'allin' }); // to 35: increment 15 < 20
    expect(s.currentBet).toBe(35);
    const legal = getLegalActions(s, 0)!;
    expect(legal.canCall).toBe(true);
    expect(legal.callAmount).toBe(15);
    expect(legal.canRaise).toBe(false);
    expect(() => applyAction(s, 0, { kind: 'raise', amount: 100 })).toThrow(/not allowed/);
  });

  it('a full raise reopens betting', () => {
    let s = deal(table([1000, 1000, 1000]));
    s = applyAction(s, 0, { kind: 'call' });
    s = applyAction(s, 1, { kind: 'call' });
    s = applyAction(s, 2, { kind: 'raise', amount: 80 });
    expect(getLegalActions(s, 0)!.canRaise).toBe(true);
  });
});

describe('hand resolution', () => {
  it('returns an uncalled bet when everyone folds', () => {
    let s = deal(table([1000, 1000, 1000]));
    s = applyAction(s, 0, { kind: 'raise', amount: 60 });
    s = applyAction(s, 1, { kind: 'fold' });
    s = applyAction(s, 2, { kind: 'fold' });
    expect(s.phase).toBe('complete');
    const r = s.result!;
    expect(r.showdown).toBe(false);
    expect(r.net[0]).toBe(30);
    expect(r.pots.some((p) => p.uncalled && p.amount === 40)).toBe(true);
    expect(r.summary).toContain('everyone else folded');
    expect(s.seats.map((p) => p!.stack)).toEqual([1030, 990, 980]);
  });

  it('builds main and side pots with multiple all-ins', () => {
    let s = deal(table([100, 300, 500]));
    s = rig(s, { 0: 'As Ah', 1: 'Ks Kh', 2: 'Qs Qh' }, '2c 7d 9h Jc 3s');
    s = applyAction(s, 0, { kind: 'allin' });
    s = applyAction(s, 1, { kind: 'allin' });
    s = applyAction(s, 2, { kind: 'call' });
    expect(s.awaitingAdvance).toBe(true);
    // hands are tabled when no more betting is possible
    expect(projectView(s, 2).seats[0]!.hole).not.toBeNull();
    s = runOut(s);
    const r = s.result!;
    expect(r.showdown).toBe(true);
    expect(r.payouts[0]).toBe(300);
    expect(r.payouts[1]).toBe(400);
    expect(r.payouts[2] ?? 0).toBe(0);
    expect(s.seats.map((p) => p!.stack)).toEqual([300, 400, 200]);
    expect(s.seats[0]!.status).toBe('allin');
  });

  it('splits a tied pot and gives the odd chip left of the button', () => {
    let s = deal(table([1000, 1000, 1000], { smallBlind: 5, bigBlind: 10 }));
    s = rig(s, { 0: '2c 3d', 1: '4c 5d', 2: '2h 3h' }, 'As Ks Qs Js Ts');
    s = applyAction(s, 0, { kind: 'call' }); // BTN 10
    s = applyAction(s, 1, { kind: 'fold' }); // SB 5 dead
    s = applyAction(s, 2, { kind: 'check' });
    for (let i = 0; i < 3; i++) {
      s = advance(s);
      s = applyAction(s, 2, { kind: 'check' });
      s = applyAction(s, 0, { kind: 'check' });
    }
    s = advance(s);
    const pot = s.result!.pots[0];
    expect(pot.amount).toBe(25);
    expect(pot.winners.sort()).toEqual([0, 2]);
    expect(pot.shares[2]).toBe(13); // first winner left of the button
    expect(pot.shares[0]).toBe(12);
    expect(s.result!.pots[0].handName).toBe('Royal Flush');
  });

  it('views never leak opponents hole cards', () => {
    const s = deal(table([1000, 1000, 1000, 1000]));
    const v = projectView(s, 1);
    expect(v.seats[1]!.hole).toHaveLength(2);
    for (const i of [0, 2, 3]) expect(v.seats[i]!.hole).toBeNull();
    expect(v.legal).toBeNull(); // not seat 1's turn
    expect(projectView(s, 3).legal).not.toBeNull();
  });
});

describe('randomised play', () => {
  it('conserves chips and always reaches a legal state', () => {
    const rng = seedRng(7);
    for (let game = 0; game < 30; game++) {
      const players = 2 + (game % 7);
      let s = table(Array.from({ length: players }, (_, i) => 200 + ((i * 137) % 400)), { blindsUpEveryHands: 5 });
      const total = chipsOf(s);
      let hands = 0;
      while (s.phase !== 'gameover' && hands < 300) {
        s = startHand(s);
        if (s.phase === 'gameover') break;
        hands++;
        let guard = 0;
        while (s.phase !== 'complete') {
          if (guard++ > 500) throw new Error('hand did not finish');
          if (s.awaitingAdvance) {
            s = advance(s);
            continue;
          }
          const legal = getLegalActions(s, s.toAct)!;
          expect(legal).not.toBeNull();
          const roll = nextInt(rng, 100);
          let action: PlayerAction;
          if (roll < 15 && !legal.canCheck) action = { kind: 'fold' };
          else if (roll < 35 && legal.canRaise) {
            const span = legal.maxRaiseTo - legal.minRaiseTo;
            action = { kind: 'raise', amount: legal.minRaiseTo + nextInt(rng, span + 1) };
          } else if (roll < 40 && legal.canRaise) action = { kind: 'allin' };
          else action = legal.canCheck ? { kind: 'check' } : { kind: 'call' };
          s = applyAction(s, s.toAct, action);
          expect(chipsOf(s)).toBe(total);
        }
        expect(chipsOf(s)).toBe(total);
        for (const p of s.seats) expect(p!.stack).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
