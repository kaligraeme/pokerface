import { useEffect, useState } from 'react';
import { type Advice, adviceKey } from '../../advisor/advisor.ts';
import type { PlayerAction } from '../../engine/types.ts';
import type { PlayerView } from '../../engine/view.ts';
import { fmt } from '../format.ts';
import { Tip } from './Tip.tsx';

interface Props {
  view: PlayerView;
  advice: Advice | null;
  coachOn: boolean;
  error: string | null;
  onAct: (a: PlayerAction) => void;
  onFastForward: () => void;
}

export function ActionBar({ view, advice, coachOn, error, onAct, onFastForward }: Props) {
  const legal = view.legal;
  const me = view.viewer >= 0 ? view.seats[view.viewer] : null;
  const fresh = advice && advice.key === adviceKey(view) ? advice : null;
  const rec = coachOn && legal ? (fresh?.recommendation ?? null) : null;
  const notes = coachOn && legal ? (fresh?.optionNotes ?? null) : null;
  const turnKey = legal ? `${view.handNumber}:${view.log.length}` : '';

  const [raiseTo, setRaiseTo] = useState(0);
  const [raw, setRaw] = useState<string | null>(null);
  useEffect(() => {
    if (!legal) return;
    setRaiseTo(legal.minRaiseTo);
  }, [turnKey]);

  // Pre-fill the coach's sizing when its advice for this decision arrives.
  const recTo = rec && (rec.action === 'bet' || rec.action === 'raise' || rec.action === 'allin') ? rec.amount : 0;
  useEffect(() => {
    if (legal && recTo) setRaiseTo(recTo);
  }, [recTo, turnKey]);

  useEffect(() => {
    if (!legal) return;
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT')) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'f' && !legal.canCheck) onAct({ kind: 'fold' });
      else if (k === 'c') onAct(legal.canCheck ? { kind: 'check' } : { kind: 'call' });
      else if (k === 'r' && legal.canRaise) onAct(raiseAction());
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (!legal || !me) {
    let msg = 'Dealing…';
    if (view.phase === 'complete' || view.phase === 'gameover') msg = '';
    else if (me && me.status === 'folded') msg = 'You folded this hand.';
    else if (me && me.status === 'allin') msg = 'You are all-in — good luck!';
    else if (view.toAct >= 0) msg = `Waiting for ${view.seats[view.toAct]?.name ?? '…'}…`;
    return (
      <div className="action-bar action-bar-idle" aria-live="polite">
        <span className="muted">{msg}</span>
        {me && (me.status === 'folded' || me.status === 'out') && view.phase !== 'complete' && view.phase !== 'gameover' && (
          <button className="btn btn-ghost" onClick={onFastForward}>
            Fast-forward ⏩
          </button>
        )}
      </div>
    );
  }

  const clamp = (x: number) => Math.max(legal.minRaiseTo, Math.min(legal.maxRaiseTo, Math.round(x)));
  const unit = Math.max(1, view.blinds.smallBlind);
  const toCall = legal.currentBet - legal.playerBet;
  const potAfterCall = view.pot + Math.max(0, toCall);
  const presets: { label: string; to: number }[] =
    view.phase === 'preflop'
      ? [
          { label: 'Min', to: legal.minRaiseTo },
          { label: '3×', to: legal.currentBet * 3 },
          { label: '4×', to: legal.currentBet * 4 },
          { label: 'Pot', to: legal.currentBet + potAfterCall },
          { label: 'All-in', to: legal.maxRaiseTo },
        ]
      : [
          { label: 'Min', to: legal.minRaiseTo },
          { label: '½ pot', to: legal.currentBet + potAfterCall * 0.5 },
          { label: '¾ pot', to: legal.currentBet + potAfterCall * 0.75 },
          { label: 'Pot', to: legal.currentBet + potAfterCall },
          { label: 'All-in', to: legal.maxRaiseTo },
        ];

  const amount = clamp(raiseTo || legal.minRaiseTo);
  const isAllIn = amount >= legal.maxRaiseTo;
  function raiseAction(): PlayerAction {
    return isAllIn ? { kind: 'allin' } : { kind: legal!.raiseKind, amount };
  }

  const recKind = rec ? (rec.action === 'fold' ? 'fold' : rec.action === 'check' || rec.action === 'call' ? 'call' : 'raise') : null;
  const star = (k: string) => (recKind === k ? <span className="coach-star" aria-label="Coach's pick">★</span> : null);
  const callLabel = legal.canCheck ? 'Check' : legal.callAmount >= legal.stack ? `Call all-in ${fmt(legal.callAmount)}` : `Call ${fmt(legal.callAmount)}`;
  const raiseLabel = isAllIn ? `All-in ${fmt(legal.maxRaiseTo)}` : legal.raiseKind === 'bet' ? `Bet ${fmt(amount)}` : `Raise to ${fmt(amount)}`;

  return (
    <div className="action-bar" aria-label="Your action">
      {rec && (
        <div className="coach-hint">
          <span className="coach-hint-label">Coach:</span> <strong>{rec.label}</strong>
          {rec.sizing && <span className="muted"> ({rec.sizing})</span>}
          <span className={`conf conf-${rec.confidence}`}>{rec.confidence}</span>
          {recTo > 0 && recTo !== amount && (
            <button className="btn btn-link" onClick={() => setRaiseTo(recTo)}>
              use this size
            </button>
          )}
        </div>
      )}
      {error && <div className="action-error" role="alert">{error}</div>}
      <div className="action-row">
        <Tip text={notes?.fold} wide>
          <button className={`btn btn-fold${recKind === 'fold' ? ' btn-rec' : ''}`} disabled={legal.canCheck} onClick={() => onAct({ kind: 'fold' })}>
            {star('fold')}Fold <kbd>F</kbd>
          </button>
        </Tip>
        <Tip text={notes?.call} wide>
          <button className={`btn btn-call${recKind === 'call' ? ' btn-rec' : ''}`} onClick={() => onAct(legal.canCheck ? { kind: 'check' } : { kind: 'call' })}>
            {star('call')}
            {callLabel} <kbd>C</kbd>
          </button>
        </Tip>
        <Tip text={notes?.raise} wide>
          <button className={`btn btn-raise${recKind === 'raise' ? ' btn-rec' : ''}`} disabled={!legal.canRaise} onClick={() => onAct(raiseAction())}>
            {star('raise')}
            {raiseLabel} <kbd>R</kbd>
          </button>
        </Tip>
      </div>
      {legal.canRaise && (
        <div className="raise-row">
          <div className="presets">
            {presets.map((p) => (
              <button key={p.label} className={`btn btn-chip${clamp(p.to) === amount ? ' active' : ''}`} onClick={() => setRaiseTo(clamp(p.to))}>
                {p.label}
              </button>
            ))}
          </div>
          <input
            type="range"
            aria-label="Bet size"
            min={legal.minRaiseTo}
            max={legal.maxRaiseTo}
            step={unit}
            value={amount}
            onChange={(e) => setRaiseTo(Number(e.target.value))}
          />
          <input
            type="number"
            className="amount-input"
            aria-label="Bet amount"
            min={legal.minRaiseTo}
            max={legal.maxRaiseTo}
            step={unit}
            value={raw ?? String(amount)}
            onChange={(e) => {
              setRaw(e.target.value);
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v > 0) setRaiseTo(v);
            }}
            onBlur={() => setRaw(null)}
          />
        </div>
      )}
    </div>
  );
}
