import { useEffect, useState } from 'react';
import { openRange } from '../../advisor/charts.ts';
import { PRINCIPLES } from '../../advisor/playbook.ts';
import { topRangeShorthand } from '../../advisor/preflop.ts';
import { parseCards } from '../../engine/cards.ts';
import { pct } from '../format.ts';
import { CardView } from './Card.tsx';

const RANKINGS: [string, string, string][] = [
  ['Royal flush', 'As Ks Qs Js Ts', 'A-K-Q-J-10 of one suit.'],
  ['Straight flush', '9h 8h 7h 6h 5h', 'Five in a row, same suit.'],
  ['Four of a kind', 'Qc Qd Qh Qs 4d', 'Four cards of one rank.'],
  ['Full house', 'Kc Kd Kh 7s 7h', 'Three of a kind plus a pair.'],
  ['Flush', 'Ad Jd 9d 6d 2d', 'Five of one suit.'],
  ['Straight', 'Ts 9d 8h 7c 6s', 'Five in a row (A-2-3-4-5 is the lowest).'],
  ['Three of a kind', '8s 8d 8h Kc 3d', 'Three cards of one rank.'],
  ['Two pair', 'Js Jd 4h 4c As', 'Two different pairs.'],
  ['One pair', 'Ts Td Ah 7c 3s', 'Two cards of one rank.'],
  ['High card', 'Ah Qd 9c 6s 3h', 'Nothing made — highest card plays.'],
];

type Tab = 'rankings' | 'playbook' | 'coach' | 'rules';

export function HelpModal({ onClose }: { onClose: () => void }) {
  const [tab, setTab] = useState<Tab>('playbook');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-label="Rules and playbook" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <div className="tabs" role="tablist">
            {(
              [
                ['playbook', 'Playbook'],
                ['coach', 'How the coach works'],
                ['rankings', 'Hand rankings'],
                ['rules', 'Rules'],
              ] as [Tab, string][]
            ).map(([k, label]) => (
              <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>
                {label}
              </button>
            ))}
          </div>
          <button className="btn btn-ghost" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </div>
        <div className="modal-body">
          {tab === 'rankings' && (
            <div className="rankings">
              {RANKINGS.map(([name, cards, desc]) => (
                <div key={name} className="ranking-row">
                  <div className="ranking-cards">
                    {parseCards(cards).map((c) => (
                      <CardView key={c} card={c} size="sm" />
                    ))}
                  </div>
                  <div>
                    <strong>{name}</strong>
                    <div className="muted small">{desc}</div>
                  </div>
                </div>
              ))}
            </div>
          )}
          {tab === 'playbook' && (
            <div className="playbook">
              <p>The coach and the bots follow one tight-aggressive, position-aware playbook. Its core principles:</p>
              <ol className="principle-list">
                {Object.values(PRINCIPLES).map((p) => (
                  <li key={p.title}>
                    <strong>{p.title}.</strong> {p.text}
                  </li>
                ))}
              </ol>
              <h3>Opening ranges (first to raise)</h3>
              <table className="chart">
                <thead>
                  <tr>
                    <th>Players still to act</th>
                    <th>Seat (8-handed)</th>
                    <th>Open</th>
                    <th>Range</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    [7, 'UTG'],
                    [5, 'MP / LJ'],
                    [4, 'Hijack'],
                    [3, 'Cutoff'],
                    [2, 'Button'],
                    [1, 'Small blind'],
                  ].map(([behind, seat]) => {
                    const w = openRange(behind as number, false);
                    return (
                      <tr key={seat}>
                        <td>{behind}</td>
                        <td>{seat}</td>
                        <td>{pct(w)}</td>
                        <td className="small">{topRangeShorthand(w, 9)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <p className="muted small">Plus every pocket pair from the hijack onward. Facing a raise: 3-bet about the top 3.5–6%, call a further ~8–16% depending on position, fold the rest. With ≤ 12 big blinds, switch to push-or-fold.</p>
            </div>
          )}
          {tab === 'coach' && (
            <div className="coach-help">
              <h3>Fair by design</h3>
              <p>The coach only ever receives your own view of the table — the same data the game would send your device in an online game. Opponents’ hole cards are never available to it until they are shown.</p>
              <h3>Chance to win</h3>
              <p>
                Each opponent gets a <em>range</em> — a weighted set of the 1,326 possible hands — built from their position, their pre-flop action (open, call, 3-bet…), how they bet each street, and the tendencies you’ve observed. The coach then deals out the
                unknown cards thousands of times (Monte Carlo simulation) to estimate how often you win. Players still to act pre-flop usually fold, so they only join some of the simulated hands.
              </p>
              <h3>Recommendations</h3>
              <p>
                Pre-flop it follows position-based charts. After the flop it compares the expected value (EV) of every option: <code>EV(bet) = P(fold) × pot + P(call) × (equity when called × final pot − bet)</code>. A bet is only a value
                bet if you’re ahead of the hands that <em>call</em>; bluffs need enough fold equity. Calling is judged with pot odds plus implied odds for strong draws.
              </p>
              <h3>Roadmap</h3>
              <p>For each street — pre-flop, flop, turn, river, showdown — the roadmap shows what happened, what to do now and your plan for what comes next, including the odds of hitting your outs.</p>
              <p className="muted small">Estimates are only as good as the reads behind them. Opponents can and will surprise you.</p>
            </div>
          )}
          {tab === 'rules' && (
            <ul className="rules">
              <li>No-limit Texas Hold’em, 2–10 players (this table: 4–8). Each player gets two hole cards; five community cards are dealt in three stages (flop, turn, river).</li>
              <li>The button moves one seat clockwise each hand. Small and big blinds are posted by the next two players; heads-up the button posts the small blind and acts first pre-flop.</li>
              <li>Pre-flop action starts left of the big blind; after the flop it starts left of the button.</li>
              <li>A raise must be at least the size of the previous bet or raise. An all-in for less than a full raise does not reopen the betting to players who already acted.</li>
              <li>Players who are all-in can only win what they matched from each opponent — extra chips form side pots. Uncalled bets are returned.</li>
              <li>At showdown the best five-card hand from your two cards and the board wins; ties split the pot, odd chips going to the first winner left of the button. The last aggressor shows first.</li>
              <li>In tournament mode the blinds increase every few hands. Lose all your chips and you’re out; the last player with chips wins.</li>
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
