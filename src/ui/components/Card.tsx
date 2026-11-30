import { type Card, displayRank, rankOf, SUIT_NAMES, SUIT_SYMBOLS, suitOf, RANK_NAMES } from '../../engine/cards.ts';

type Size = 'sm' | 'md' | 'lg';

export function CardView({ card, size = 'md', highlight = false, dim = false }: { card: Card; size?: Size; highlight?: boolean; dim?: boolean }) {
  const suit = suitOf(card);
  const label = `${RANK_NAMES[rankOf(card)]} of ${SUIT_NAMES[suit]}`;
  return (
    <div className={`card card-${size} suit-${SUIT_NAMES[suit]}${highlight ? ' card-win' : ''}${dim ? ' card-dim' : ''}`} role="img" aria-label={label} title={label}>
      <span className="card-rank">{displayRank(rankOf(card))}</span>
      <span className="card-suit">{SUIT_SYMBOLS[suit]}</span>
    </div>
  );
}

export function CardBack({ size = 'md' }: { size?: Size }) {
  return <div className={`card card-${size} card-back`} aria-label="Face-down card" role="img" />;
}

export function CardSlot({ size = 'md' }: { size?: Size }) {
  return <div className={`card card-${size} card-slot`} aria-hidden="true" />;
}

/** Inline text version, e.g. in the coach panel: A♠ K♦ */
export function CardsInline({ cards }: { cards: readonly Card[] }) {
  return (
    <span className="cards-inline">
      {cards.map((c) => (
        <span key={c} className={`ci suit-${SUIT_NAMES[suitOf(c)]}`}>
          {displayRank(rankOf(c))}
          {SUIT_SYMBOLS[suitOf(c)]}
        </span>
      ))}
    </span>
  );
}
