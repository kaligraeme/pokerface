/**
 * Position names for seats dealt into a hand.
 * `order` is clockwise starting with the button.
 */
const NON_BLIND_NAMES: Record<number, string[]> = {
  1: ['BTN'],
  2: ['CO', 'BTN'],
  3: ['HJ', 'CO', 'BTN'],
  4: ['UTG', 'HJ', 'CO', 'BTN'],
  5: ['UTG', 'MP', 'HJ', 'CO', 'BTN'],
  6: ['UTG', 'UTG+1', 'MP', 'HJ', 'CO', 'BTN'],
  7: ['UTG', 'UTG+1', 'UTG+2', 'MP', 'HJ', 'CO', 'BTN'],
  8: ['UTG', 'UTG+1', 'UTG+2', 'MP', 'LJ', 'HJ', 'CO', 'BTN'],
};

export function positionNames(order: readonly number[]): Record<number, string> {
  const names: Record<number, string> = {};
  const n = order.length;
  if (n === 0) return names;
  if (n === 2) {
    names[order[0]] = 'BTN'; // heads-up: the button posts the small blind
    names[order[1]] = 'BB';
    return names;
  }
  names[order[1]] = 'SB';
  names[order[2]] = 'BB';
  const nonBlind = [...order.slice(3), order[0]]; // early → late, button last
  const labels = NON_BLIND_NAMES[nonBlind.length] ?? NON_BLIND_NAMES[8];
  nonBlind.forEach((seat, i) => {
    names[seat] = labels[Math.min(i, labels.length - 1)];
  });
  return names;
}

export const POSITION_LABELS: Record<string, string> = {
  UTG: 'Under the Gun',
  'UTG+1': 'Under the Gun +1',
  'UTG+2': 'Under the Gun +2',
  MP: 'Middle Position',
  LJ: 'Lojack',
  HJ: 'Hijack',
  CO: 'Cutoff',
  BTN: 'Button',
  SB: 'Small Blind',
  BB: 'Big Blind',
};
