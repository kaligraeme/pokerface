import type { Advice, PlayerProspect } from '../../advisor/advisor.ts';
import type { PlayerView, SeatView } from '../../engine/view.ts';
import { bubbleText, displayName, fmt, pct } from '../format.ts';
import { CardBack, CardSlot, CardView } from './Card.tsx';
import { Tip } from './Tip.tsx';
import { useMediaQuery } from '../hooks.ts';

interface TableProps {
  view: PlayerView;
  advice: Advice | null;
  coachOn: boolean;
  autoDeal: boolean;
  onNextHand: () => void;
  onNewGame: () => void;
}

const RAD = Math.PI / 180;

function seatAngle(seat: number, viewer: number, n: number): number {
  const d = (seat - Math.max(0, viewer) + n) % n;
  return (90 + (d * 360) / n) * RAD; // 90° = bottom of the screen; increasing angle = clockwise
}

export function Table({ view, advice, coachOn, autoDeal, onNextHand, onNewGame }: TableProps) {
  const n = view.seats.length;
  const result = view.phase === 'complete' ? view.result : null;
  const winners = new Set(result?.winners ?? []);
  const winningCards = new Set<number>();
  if (result) for (const h of result.shown) if (winners.has(h.seat)) h.bestFive.forEach((c) => winningCards.add(c));
  const prospects = new Map<number, PlayerProspect>((advice?.prospects ?? []).map((p) => [p.seat, p]));
  const me = view.viewer >= 0 ? view.seats[view.viewer] : null;
  const live = view.seats.filter((s) => s && s.stack > 0).length;
  // Seat ellipse radii (% of the table box); narrow portrait screens need a tighter, taller oval.
  const compact = useMediaQuery('(max-width: 760px)');
  const rx = compact ? 37 : 44;
  const ry = compact ? 43 : 42;

  return (
    <div className="table-wrap" aria-label="Poker table">
      <div className="felt">
        <div className="felt-inner" />
      </div>

      <div className="board-area">
        {view.pot > 0 && (
          <div className="pot">
            Pot <strong>{fmt(view.pot)}</strong>
          </div>
        )}
        <div className="board" aria-label="Community cards">
          {[0, 1, 2, 3, 4].map((i) =>
            view.board[i] !== undefined ? (
              <CardView key={view.board[i]} card={view.board[i]} size="lg" highlight={winningCards.has(view.board[i])} dim={!!result?.showdown && winningCards.size > 0 && !winningCards.has(view.board[i])} />
            ) : (
              <CardSlot key={`slot-${i}`} size="lg" />
            ),
          )}
        </div>
        {result && (
          <div className="result-banner" role="status">
            <p>{result.summary}</p>
            {view.phase === 'complete' && live >= 2 && me && me.stack > 0 && (
              <button className="btn btn-primary" onClick={onNextHand} autoFocus>
                Deal next hand <kbd>Space</kbd>
              </button>
            )}
            {autoDeal && <span className="muted small">Next hand starts automatically…</span>}
          </div>
        )}
        {view.phase === 'gameover' && (
          <div className="result-banner" role="status">
            <p>Game over — {view.seats.find((s) => s && s.stack > 0)?.name ?? 'nobody'} wins the table.</p>
            <button className="btn btn-primary" onClick={onNewGame}>
              New game
            </button>
          </div>
        )}
      </div>

      {view.seats.map((s) => (s ? <Seat key={s.seat} s={s} view={view} angle={seatAngle(s.seat, view.viewer, n)} winners={winners} winningCards={winningCards} prospect={coachOn ? prospects.get(s.seat) : undefined} rx={rx} ry={ry} /> : null))}

      {view.seats.map((s) => {
        if (!s || s.bet <= 0 || view.phase === 'complete') return null;
        const a = seatAngle(s.seat, view.viewer, n);
        return (
          <div key={`bet-${s.seat}`} className="bet-chip" style={{ left: `${50 + rx * 0.6 * Math.cos(a)}%`, top: `${50 + ry * 0.6 * Math.sin(a)}%` }}>
            <span className="chip-icon" aria-hidden="true" />
            {fmt(s.bet)}
          </div>
        );
      })}

      {view.button >= 0 && view.seats[view.button] && (
        <div
          className="dealer-button"
          title="Dealer button"
          style={{
            left: `${50 + 33 * Math.cos(seatAngle(view.button, view.viewer, n) + 14 * RAD)}%`,
            top: `${50 + 31 * Math.sin(seatAngle(view.button, view.viewer, n) + 14 * RAD)}%`,
          }}
        >
          D
        </div>
      )}
    </div>
  );
}

function Seat({
  s,
  view,
  angle,
  winners,
  winningCards,
  prospect,
  rx,
  ry,
}: {
  s: SeatView;
  view: PlayerView;
  angle: number;
  winners: Set<number>;
  winningCards: Set<number>;
  prospect?: PlayerProspect;
  rx: number;
  ry: number;
}) {
  const isYou = s.seat === view.viewer;
  const acting = view.toAct === s.seat;
  const net = view.phase === 'complete' ? view.result?.net[s.seat] : undefined;
  const won = winners.has(s.seat);
  const shown = view.result?.shown.find((h) => h.seat === s.seat);
  const bubble = s.status === 'folded' ? 'Fold' : view.phase === 'complete' ? null : bubbleText(s.lastAction, s.bet);
  const cls = ['seat', isYou && 'seat-you', acting && 'seat-acting', s.status === 'folded' && 'seat-folded', s.status === 'out' && 'seat-out', won && 'seat-won'].filter(Boolean).join(' ');

  return (
    <div className={cls} style={{ left: `${50 + rx * Math.cos(angle)}%`, top: `${50 + ry * Math.sin(angle)}%` }}>
      <div className="seat-cards">
        {s.hole ? (
          s.hole.map((c) => <CardView key={c} card={c} size={isYou ? 'md' : 'sm'} highlight={won && winningCards.has(c)} />)
        ) : s.hasCards ? (
          <>
            <CardBack size="sm" />
            <CardBack size="sm" />
          </>
        ) : null}
      </div>
      <div className="seat-plate">
        <div className="seat-name">
          <span className="name">{displayName(s.name, isYou)}</span>
          {s.position && s.status !== 'out' && <span className="pos-tag">{s.position}</span>}
        </div>
        <div className="seat-stack">{s.status === 'out' ? 'Out' : s.status === 'allin' ? <span className="allin">All-in</span> : fmt(s.stack)}</div>
        {shown && <div className="seat-hand">{shown.handName}</div>}
      </div>
      {bubble && <div className={`bubble bubble-${(s.lastAction ?? 'fold').toLowerCase()}`}>{bubble}</div>}
      {net !== undefined && net !== 0 && <div className={`net ${net > 0 ? 'net-up' : 'net-down'}`}>{net > 0 ? `+${fmt(net)}` : `−${fmt(-net)}`}</div>}
      {prospect && prospect.inHand && prospect.winChance !== null && view.phase !== 'complete' && (
        <Tip text={<ProspectTip p={prospect} />} side={angle > Math.PI ? 'bottom' : 'top'} wide>
          <span className={`prospect threat-${prospect.threat}`} tabIndex={0}>
            {isYou ? 'You' : 'est.'} {pct(prospect.winChance)}
          </span>
        </Tip>
      )}
    </div>
  );
}

function ProspectTip({ p }: { p: PlayerProspect }) {
  return (
    <span className="prospect-tip">
      <strong>{p.isYou ? 'Your chance to win the pot' : `${p.name}: estimated share of the pot`}</strong>
      <span>{p.read}</span>
      {!p.isYou && p.aheadNow !== null && <span>Ahead of your hand right now: {pct(p.aheadNow)}</span>}
      {p.style && <span>Read: {p.style}</span>}
      <em>Estimated only from what you can see — never from hidden cards.</em>
    </span>
  );
}
