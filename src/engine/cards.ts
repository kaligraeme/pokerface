/**
 * Cards are plain integers 0..51 so they are cheap to copy, compare and send
 * over a network:
 *   rank = card >> 2   (0 = deuce … 12 = ace)
 *   suit = card & 3    (0 = clubs, 1 = diamonds, 2 = hearts, 3 = spades)
 */
export type Card = number;

export const RANK_CHARS = '23456789TJQKA';
export const SUIT_CHARS = 'cdhs';
export const SUIT_SYMBOLS = ['♣', '♦', '♥', '♠'] as const;
export const SUIT_NAMES = ['clubs', 'diamonds', 'hearts', 'spades'] as const;
export const RANK_NAMES = [
  'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Jack', 'Queen', 'King', 'Ace',
] as const;
export const RANK_PLURALS = [
  'Twos', 'Threes', 'Fours', 'Fives', 'Sixes', 'Sevens', 'Eights', 'Nines', 'Tens', 'Jacks', 'Queens', 'Kings', 'Aces',
] as const;

export const ACE = 12;

export const rankOf = (c: Card): number => c >> 2;
export const suitOf = (c: Card): number => c & 3;
export const makeCard = (rank: number, suit: number): Card => (rank << 2) | suit;

/** Rank as shown on a card face: 2-9, 10, J, Q, K, A. */
export function displayRank(rank: number): string {
  return rank === 8 ? '10' : RANK_CHARS[rank];
}

/** Compact notation, e.g. "As", "Td". */
export function cardToString(c: Card): string {
  return RANK_CHARS[rankOf(c)] + SUIT_CHARS[suitOf(c)];
}

/** Human label with suit symbol, e.g. "A♠", "10♦". */
export function cardLabel(c: Card): string {
  return displayRank(rankOf(c)) + SUIT_SYMBOLS[suitOf(c)];
}

export function cardsLabel(cards: readonly Card[]): string {
  return cards.map(cardLabel).join(' ');
}

export function parseCard(s: string): Card {
  const t = s.trim();
  const rankPart = t.length === 3 && t.startsWith('10') ? 'T' : t[0].toUpperCase();
  const suitPart = t[t.length - 1].toLowerCase();
  const r = RANK_CHARS.indexOf(rankPart);
  const su = SUIT_CHARS.indexOf(suitPart);
  if (r < 0 || su < 0) throw new Error(`Invalid card "${s}"`);
  return makeCard(r, su);
}

/** Parse "As Kd 7h" (whitespace separated) into cards. */
export function parseCards(s: string): Card[] {
  return s.trim().split(/\s+/).filter(Boolean).map(parseCard);
}

export function fullDeck(): Card[] {
  return Array.from({ length: 52 }, (_, i) => i);
}
