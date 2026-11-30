import { describe, expect, it } from 'vitest';
import { parseCards } from '../src/engine/cards.ts';
import { bestFive, categoryOf, describeScore, evaluate, HandCategory } from '../src/engine/evaluator.ts';

const ev = (s: string) => evaluate(parseCards(s));

describe('evaluate', () => {
  it.each([
    ['As Ks Qs Js Ts 2d 3c', HandCategory.StraightFlush, 'Royal Flush'],
    ['5h 4h 3h 2h Ah Kd Kc', HandCategory.StraightFlush, 'Straight Flush, Five high'],
    ['9c 9d 9h 9s Ah 2d 3c', HandCategory.Quads, 'Four of a Kind, Nines'],
    ['Kc Kd Kh 7s 7h 2d 3c', HandCategory.FullHouse, 'Full House, Kings full of Sevens'],
    ['Kc Kd Kh 7s 7h 7d 3c', HandCategory.FullHouse, 'Full House, Kings full of Sevens'],
    ['Ac 9c 7c 4c 2c Kd Kh', HandCategory.Flush, 'Flush, Ace high'],
    ['Ts 9d 8h 7c 6s 2d 2c', HandCategory.Straight, 'Straight, Ten high'],
    ['Ah 2d 3c 4s 5h Kd Kc', HandCategory.Straight, 'Straight, Five high'],
    ['Qs Qd Qh 7c 6s 2d 3c', HandCategory.Trips, 'Three of a Kind, Queens'],
    ['Js Jd 4h 4c 6s 2d 2c', HandCategory.TwoPair, 'Two Pair, Jacks and Fours'],
    ['Ts Td 8h 7c 6s 3d 2c', HandCategory.Pair, 'Pair of Tens'],
    ['As Qd 8h 7c 6s 3d 2c', HandCategory.HighCard, 'Ace High'],
  ])('%s → %s', (cards, cat, name) => {
    const s = ev(cards);
    expect(categoryOf(s)).toBe(cat);
    expect(describeScore(s)).toBe(name);
  });

  it('orders hands correctly', () => {
    expect(ev('Ah 2d 3c 4s 5h Kd Qc')).toBeLessThan(ev('2h 3d 4c 5s 6h Kd Qc')); // wheel < six-high
    expect(ev('As Ad Kh Qc Js 3d 2c')).toBeGreaterThan(ev('As Ad Kh Qc Ts 3d 2c')); // kicker
    expect(ev('Ks Kd 9h 9c 2s 2d Ac')).toBeGreaterThan(ev('Ks Kd 9h 9c 3s 2d Qc')); // two-pair kicker
    expect(ev('Ac Kc Qc Jc 9c 2d 3d')).toBeGreaterThan(ev('Ts 9d 8h 7c 6s 2d 2c')); // flush > straight
    expect(ev('2c 2d 2h 3s 3h 4d 5c')).toBeGreaterThan(ev('Ac Kc Qc Jc 9c 2d 3d')); // boat > flush
  });

  it('plays the board when it is best', () => {
    expect(ev('2c 3d As Ks Qs Js Ts')).toBe(ev('4c 5d As Ks Qs Js Ts'));
  });

  it('finds the best five cards', () => {
    const { cards, score } = bestFive(parseCards('As Ks 2d 7s 9s 3s Kh'));
    expect(categoryOf(score)).toBe(HandCategory.Flush);
    expect(cards).toHaveLength(5);
    expect(evaluate(cards)).toBe(score);
  });
});
