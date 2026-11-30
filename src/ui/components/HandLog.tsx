import { useEffect, useRef } from 'react';
import { type Street, STREETS } from '../../engine/types.ts';
import type { PlayerView } from '../../engine/view.ts';
import { displayName, logLine } from '../format.ts';
import { CardsInline } from './Card.tsx';

const STREET_NAME: Record<Street, string> = { preflop: 'Pre-flop', flop: 'Flop', turn: 'Turn', river: 'River' };
const BOARD_SLICE: Record<Street, [number, number]> = { preflop: [0, 0], flop: [0, 3], turn: [3, 4], river: [4, 5] };
const BOARD_NEEDED: Record<Street, number> = { preflop: 0, flop: 3, turn: 4, river: 5 };

export function HandLog({ view }: { view: PlayerView }) {
  const ref = useRef<HTMLOListElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [view.log.length, view.board.length, view.phase]);

  if (view.handNumber === 0) return null;
  const name = (seat: number) => view.seats[seat]?.name ?? `Seat ${seat + 1}`;
  return (
    <section className="panel log" aria-label="Hand history">
      <h3>Hand #{view.handNumber}</h3>
      <ol ref={ref}>
        {STREETS.filter((st) => view.board.length >= BOARD_NEEDED[st]).map((st) => (
          <li key={st} className="log-street-group">
            <div className="log-street">
              {STREET_NAME[st]}
              {st !== 'preflop' && <CardsInline cards={view.board.slice(...BOARD_SLICE[st])} />}
            </div>
            <ul>
              {view.log
                .filter((r) => r.street === st && r.kind !== 'ante')
                .map((r, i) => (
                  <li key={i} className={r.seat === view.viewer ? 'log-you' : undefined}>
                    <strong>{displayName(name(r.seat), r.seat === view.viewer)}</strong> {logLine(r, r.seat === view.viewer && name(r.seat).trim().toLowerCase() === 'you')}
                  </li>
                ))}
            </ul>
          </li>
        ))}
        {view.result && (
          <li className="log-result">
            {view.result.shown.map((h) => (
              <div key={h.seat}>
                <strong>{displayName(name(h.seat), h.seat === view.viewer)}</strong> {h.seat === view.viewer && name(h.seat).trim().toLowerCase() === 'you' ? 'show' : 'shows'} <CardsInline cards={h.hole} /> — {h.handName}
              </div>
            ))}
            <div className="log-summary">{view.result.summary}</div>
          </li>
        )}
      </ol>
    </section>
  );
}
