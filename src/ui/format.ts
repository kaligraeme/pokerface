import type { ActionRecord, LogKind } from '../engine/types.ts';

export const fmt = (n: number): string => Math.round(n).toLocaleString('en-US');
export const pct = (x: number, digits = 0): string => `${(x * 100).toFixed(digits)}%`;

export function logLine(r: ActionRecord, you = false): string {
  const v = (third: string, second: string) => (you ? second : third);
  switch (r.kind) {
    case 'ante':
      return `${v('posts', 'post')} ante ${fmt(r.added)}`;
    case 'smallBlind':
      return `${v('posts', 'post')} small blind ${fmt(r.added)}`;
    case 'bigBlind':
      return `${v('posts', 'post')} big blind ${fmt(r.added)}`;
    case 'fold':
      return v('folds', 'fold');
    case 'check':
      return v('checks', 'check');
    case 'call':
      return `${v('calls', 'call')} ${fmt(r.added)}${r.allIn ? v(' and is all-in', ' and are all-in') : ''}`;
    case 'bet':
      return `${v('bets', 'bet')} ${fmt(r.betTo)}`;
    case 'raise':
      return `${v('raises', 'raise')} to ${fmt(r.betTo)}`;
    case 'allin':
      return `${v('is', 'are')} all-in (${fmt(r.betTo)})`;
  }
}

export function bubbleText(kind: LogKind | null, bet: number): string | null {
  switch (kind) {
    case null:
      return null;
    case 'ante':
      return null;
    case 'smallBlind':
      return 'SB';
    case 'bigBlind':
      return 'BB';
    case 'fold':
      return 'Fold';
    case 'check':
      return 'Check';
    case 'call':
      return 'Call';
    case 'bet':
      return `Bet ${fmt(bet)}`;
    case 'raise':
      return `Raise ${fmt(bet)}`;
    case 'allin':
      return 'All-in';
  }
}

/** How to show a player's name; your own seat reads naturally whatever you called yourself. */
export function displayName(name: string, isYou: boolean): string {
  if (!isYou) return name;
  return name.trim().toLowerCase() === 'you' ? 'You' : `${name} (you)`;
}
