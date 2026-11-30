import { useEffect, useRef, useState } from 'react';
import { ActionBar } from './components/ActionBar.tsx';
import { CoachPanel } from './components/CoachPanel.tsx';
import { HelpModal } from './components/HelpModal.tsx';
import { SetupScreen } from './components/SetupScreen.tsx';
import { Table } from './components/Table.tsx';
import { fmt } from './format.ts';
import { useAdvice, usePref, useTableView } from './hooks.ts';
import { DEFAULT_SETTINGS, type GameSettings, LocalGameSession } from './session.ts';
import type { PlayerAction } from '../engine/types.ts';

export function App() {
  const [settings, setSettings] = usePref<GameSettings>('settings', DEFAULT_SETTINGS);
  const [coachOn, setCoachOn] = usePref<boolean>('coach', true);
  const [session, setSession] = useState<LocalGameSession | null>(null);
  const [help, setHelp] = useState(false);

  const start = (s: GameSettings) => {
    setSettings(s);
    const next = new LocalGameSession(s);
    setSession(next);
    next.start();
  };
  const leave = () => {
    session?.dispose();
    setSession(null);
  };

  return (
    <>
      {session ? (
        <Game key={session.id} session={session} coachOn={coachOn} onToggleCoach={() => setCoachOn(!coachOn)} onNewGame={leave} onHelp={() => setHelp(true)} />
      ) : (
        <SetupScreen initial={settings} onStart={start} onHelp={() => setHelp(true)} />
      )}
      {help && <HelpModal onClose={() => setHelp(false)} />}
    </>
  );
}

interface GameProps {
  session: LocalGameSession;
  coachOn: boolean;
  onToggleCoach: () => void;
  onNewGame: () => void;
  onHelp: () => void;
}

function Game({ session, coachOn, onToggleCoach, onNewGame, onHelp }: GameProps) {
  const view = useTableView(session.hero);
  const { advice, busy } = useAdvice(view, session.tracker, coachOn);
  const [error, setError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const placeRef = useRef<number | null>(null);

  const act = async (a: PlayerAction) => {
    const r = await session.hero.act(a);
    setError(r.ok ? null : (r.error ?? 'That action is not allowed.'));
  };
  const nextHand = () => session.hero.requestNextHand();

  useEffect(() => {
    if (!view || view.phase !== 'complete') return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'BUTTON')) return;
      if (e.key === ' ' || e.key === 'Enter') {
        e.preventDefault();
        nextHand();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // Sit-out automatically speeds bots up once you're out of the hand.
  useEffect(() => {
    if (!view) return;
    const me = view.seats[view.viewer];
    if (me && me.status === 'out') session.fastForward = true;
  }, [view, session]);

  if (!view) return null;
  const me = view.seats[view.viewer];
  const alive = view.seats.filter((s) => s && s.stack > 0).length;
  const busted = !!me && me.stack === 0 && (view.phase === 'complete' || view.phase === 'gameover' || me.status === 'out');
  if (busted && placeRef.current === null) placeRef.current = alive + 1;
  const heroWon = view.phase === 'gameover' && !!me && me.stack > 0;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="logo-suit">♠</span> PokerFace
        </div>
        <div className="level">
          {view.handNumber > 0 && <span>Hand #{view.handNumber}</span>}
          <span>
            Blinds {fmt(view.blinds.smallBlind)}/{fmt(view.blinds.bigBlind)}
          </span>
          {view.handsUntilNextLevel !== null && view.nextBlinds && (
            <span className="muted">
              {view.handsUntilNextLevel === 0 ? 'Blinds up next hand' : `Up to ${fmt(view.nextBlinds.smallBlind)}/${fmt(view.nextBlinds.bigBlind)} in ${view.handsUntilNextLevel} hand${view.handsUntilNextLevel === 1 ? '' : 's'}`}
            </span>
          )}
        </div>
        <div className="top-actions">
          <button className="btn btn-ghost" onClick={onHelp}>
            Rules &amp; playbook
          </button>
          <button className="btn btn-ghost" onClick={onNewGame}>
            New game
          </button>
        </div>
      </header>
      <main className="layout">
        <section className="table-col">
          <Table view={view} advice={advice} coachOn={coachOn} autoDeal={session.settings.autoDeal} onNextHand={nextHand} onNewGame={onNewGame} />
          <ActionBar view={view} advice={advice} coachOn={coachOn} error={error} onAct={act} onFastForward={() => (session.fastForward = true)} />
        </section>
        <aside className="coach-col">
          <CoachPanel view={view} advice={advice} busy={busy} coachOn={coachOn} onToggleCoach={onToggleCoach} />
        </aside>
      </main>

      {(busted || heroWon) && !dismissed && (
        <div className="modal-backdrop">
          <div className="modal modal-small" role="dialog" aria-modal="true">
            {heroWon ? (
              <>
                <h2>🏆 You won the table!</h2>
                <p>You took every chip in {view.handNumber} hands.</p>
              </>
            ) : (
              <>
                <h2>You’re out of chips</h2>
                <p>
                  You finished {ordinal(placeRef.current ?? alive + 1)} of {view.seats.filter(Boolean).length} after {view.handNumber} hands.
                </p>
              </>
            )}
            <div className="modal-actions">
              <button className="btn btn-primary" onClick={onNewGame}>
                New game
              </button>
              {!heroWon && alive >= 2 && (
                <button
                  className="btn btn-ghost"
                  onClick={() => {
                    setDismissed(true);
                    session.fastForward = true;
                  }}
                >
                  Watch the rest
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ordinal(n: number): string {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
