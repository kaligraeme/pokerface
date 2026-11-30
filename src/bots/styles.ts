import type { StrategyStyle } from '../advisor/playbook.ts';

/** Bot personalities. Each one plays the same playbook, bent by its own tendencies. */
export const BOT_STYLES = {
  tag: { name: 'Tight-aggressive', looseness: 1.0, aggression: 0.75, bluff: 0.3, callDown: 0.45 },
  lag: { name: 'Loose-aggressive', looseness: 1.5, aggression: 0.85, bluff: 0.45, callDown: 0.5 },
  rock: { name: 'Rock', looseness: 0.7, aggression: 0.4, bluff: 0.08, callDown: 0.35 },
  station: { name: 'Calling station', looseness: 1.7, aggression: 0.2, bluff: 0.05, callDown: 0.9 },
  maniac: { name: 'Maniac', looseness: 2.3, aggression: 0.95, bluff: 0.6, callDown: 0.6 },
} satisfies Record<string, StrategyStyle>;

export type BotStyleKey = keyof typeof BOT_STYLES;

const STYLE_WEIGHTS: [BotStyleKey, number][] = [
  ['tag', 0.3],
  ['lag', 0.2],
  ['rock', 0.2],
  ['station', 0.2],
  ['maniac', 0.1],
];

export function randomStyle(rand: () => number = Math.random): BotStyleKey {
  let r = rand();
  for (const [k, w] of STYLE_WEIGHTS) {
    if (r < w) return k;
    r -= w;
  }
  return 'tag';
}

export const BOT_NAMES = ['Ava', 'Marcus', 'Priya', 'Diego', 'Lena', 'Kenji', 'Sofia', 'Omar', 'Nadia', 'Hugo', 'Ines', 'Tariq', 'Mei', 'Rafael'];
