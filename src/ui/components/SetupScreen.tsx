import { useState } from 'react';
import { DEFAULT_SETTINGS, type GameSettings, type Speed } from '../session.ts';

const BLINDS: [number, number][] = [
  [5, 10],
  [10, 20],
  [25, 50],
  [50, 100],
];
const STACKS = [1000, 2000, 5000, 10000];
const LEVELS = [
  { v: 0, label: 'Never (cash game)' },
  { v: 8, label: 'Every 8 hands' },
  { v: 12, label: 'Every 12 hands' },
  { v: 20, label: 'Every 20 hands' },
];

export function SetupScreen({ initial, onStart, onHelp }: { initial: GameSettings; onStart: (s: GameSettings) => void; onHelp: () => void }) {
  const [s, setS] = useState<GameSettings>({ ...DEFAULT_SETTINGS, ...initial });
  const set = <K extends keyof GameSettings>(k: K, v: GameSettings[K]) => setS((p) => ({ ...p, [k]: v }));
  const bbStack = Math.round(s.startingStack / s.bigBlind);

  return (
    <div className="setup">
      <div className="setup-card">
        <h1>
          <span className="logo-suit">♠</span> PokerFace
        </h1>
        <p className="tagline">No-limit Texas Hold’em against 3–7 bots, with a coach that shows your odds, recommends every move and maps out the whole hand.</p>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            onStart(s);
          }}
        >
          <label className="field">
            <span>Your name</span>
            <input value={s.playerName} maxLength={16} onChange={(e) => set('playerName', e.target.value)} />
          </label>

          <div className="field">
            <span>Players at the table</span>
            <div className="seg" role="radiogroup" aria-label="Players">
              {[4, 5, 6, 7, 8].map((n) => (
                <button type="button" key={n} role="radio" aria-checked={s.players === n} className={s.players === n ? 'on' : ''} onClick={() => set('players', n)}>
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div className="field-row">
            <label className="field">
              <span>Starting stack</span>
              <select value={s.startingStack} onChange={(e) => set('startingStack', Number(e.target.value))}>
                {STACKS.map((v) => (
                  <option key={v} value={v}>
                    {v.toLocaleString('en-US')}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Blinds</span>
              <select
                value={`${s.smallBlind}/${s.bigBlind}`}
                onChange={(e) => {
                  const [sb, bb] = e.target.value.split('/').map(Number);
                  setS((p) => ({ ...p, smallBlind: sb, bigBlind: bb }));
                }}
              >
                {BLINDS.map(([sb, bb]) => (
                  <option key={bb} value={`${sb}/${bb}`}>
                    {sb}/{bb}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="muted small">That’s {bbStack} big blinds each{bbStack < 40 ? ' — a short-stacked, push-or-fold heavy game' : bbStack >= 150 ? ' — deep stacks reward post-flop skill' : ''}.</p>

          <div className="field-row">
            <label className="field">
              <span>Blinds go up</span>
              <select value={s.blindsUpEveryHands} onChange={(e) => set('blindsUpEveryHands', Number(e.target.value))}>
                {LEVELS.map((l) => (
                  <option key={l.v} value={l.v}>
                    {l.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Bot speed</span>
              <select value={s.speed} onChange={(e) => set('speed', e.target.value as Speed)}>
                <option value="relaxed">Relaxed</option>
                <option value="normal">Normal</option>
                <option value="fast">Fast</option>
              </select>
            </label>
          </div>

          <label className="check">
            <input type="checkbox" checked={s.autoDeal} onChange={(e) => set('autoDeal', e.target.checked)} />
            <span>Deal the next hand automatically</span>
          </label>

          <div className="setup-actions">
            <button type="submit" className="btn btn-primary btn-big">
              Take a seat
            </button>
            <button type="button" className="btn btn-ghost" onClick={onHelp}>
              Rules &amp; playbook
            </button>
          </div>
        </form>
        <p className="fineprint">
          Bots have hidden personalities — tight, loose, passive, aggressive. The coach builds reads on them as you play, using only what you can see.
        </p>
      </div>
    </div>
  );
}
