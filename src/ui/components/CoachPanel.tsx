import type { Advice, PlayerProspect } from '../../advisor/advisor.ts';
import { PRINCIPLES, type Recommendation } from '../../advisor/playbook.ts';
import type { RoadmapStep } from '../../advisor/roadmap.ts';
import type { PlayerView } from '../../engine/view.ts';
import { displayName, fmt, pct } from '../format.ts';
import { CardsInline } from './Card.tsx';
import { HandLog } from './HandLog.tsx';
import { Tip } from './Tip.tsx';

interface Props {
  view: PlayerView;
  advice: Advice | null;
  busy: boolean;
  coachOn: boolean;
  onToggleCoach: () => void;
}

export function CoachPanel({ view, advice, busy, coachOn, onToggleCoach }: Props) {
  return (
    <div className="coach">
      <div className="coach-header">
        <h2>
          Coach {busy && coachOn && <span className="spinner" aria-label="Calculating" />}
        </h2>
        <label className="switch">
          <input type="checkbox" checked={coachOn} onChange={onToggleCoach} />
          <span>{coachOn ? 'On' : 'Off'}</span>
        </label>
      </div>
      {!coachOn ? (
        <p className="muted panel">The coach is off. Turn it on to see your winning chances, recommendations and a roadmap for every street.</p>
      ) : !advice ? (
        <p className="muted panel">Reading the table…</p>
      ) : (
        <CoachBody view={view} advice={advice} />
      )}
      <HandLog view={view} />
    </div>
  );
}

function CoachBody({ view, advice }: { view: PlayerView; advice: Advice }) {
  if (!advice.inHand) {
    return (
      <>
        {advice.message && <p className="panel muted">{advice.message}</p>}
        {advice.prospects.length > 0 && <Prospects prospects={advice.prospects} />}
        {advice.roadmap.length > 0 && <Roadmap steps={advice.roadmap} />}
      </>
    );
  }
  const myTurn = !!view.legal && advice.isYourTurn;
  if (view.phase === 'complete') {
    // Hand is over: lead with how it played out.
    return (
      <>
        <Roadmap steps={advice.roadmap} />
        <YourHand view={view} advice={advice} />
      </>
    );
  }
  return (
    <>
      {advice.odds && <Odds advice={advice} />}
      {advice.recommendation && myTurn ? (
        <RecommendationCard rec={advice.recommendation} />
      ) : (
        <p className="panel muted small">Not your turn yet — a recommendation appears here when the action reaches you. Odds update as players act.</p>
      )}
      <YourHand view={view} advice={advice} />
      <Prospects prospects={advice.prospects} />
      <Roadmap steps={advice.roadmap} />
    </>
  );
}

function Gauge({ value }: { value: number }) {
  const r = 30;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(1, value));
  const tone = v >= 0.5 ? 'good' : v >= 0.25 ? 'warn' : 'bad';
  return (
    <svg className={`gauge gauge-${tone}`} viewBox="0 0 72 72" width="72" height="72" aria-hidden="true">
      <circle cx="36" cy="36" r={r} className="gauge-track" />
      <circle cx="36" cy="36" r={r} className="gauge-fill" strokeDasharray={`${c * v} ${c}`} transform="rotate(-90 36 36)" />
    </svg>
  );
}

function Odds({ advice }: { advice: Advice }) {
  const o = advice.odds!;
  return (
    <section className="panel odds" aria-label="Your odds">
      <div className="odds-main">
        <Gauge value={o.winChance} />
        <div>
          <div className="big-number">{pct(o.winChance)}</div>
          <div className="muted">chance to win the pot</div>
          <div className="muted small">against the players likely to contest it</div>
        </div>
      </div>
      <dl className="stats">
        <div>
          <dt>Win / split</dt>
          <dd>
            {pct(o.win)} / {pct(o.tie)}
          </dd>
        </div>
        {o.uncontested > 0.03 && (
          <div>
            <Tip text="Players still to act pre-flop fold most hands. If you raise, this is roughly how often nobody continues and you take the pot uncontested.">
              <dt tabIndex={0}>If you raise, all fold</dt>
            </Tip>
            <dd>≈{pct(o.uncontested)}</dd>
          </div>
        )}
        <div>
          <Tip text="Your equity if opponents held completely random cards — compare with the range-based number above.">
            <dt tabIndex={0}>vs random hands</dt>
          </Tip>
          <dd>{pct(o.vsRandom)}</dd>
        </div>
        {o.toCall > 0 && o.required !== null && (
          <div>
            <Tip text="Required equity = amount to call ÷ (pot + call). If your equity is higher, calling is profitable in the long run.">
              <dt tabIndex={0}>Pot odds</dt>
            </Tip>
            <dd>
              call {fmt(o.toCall)} into {fmt(o.pot)} → need {pct(o.required)}
            </dd>
          </div>
        )}
        {o.evCall !== null && (
          <div>
            <dt>EV of calling</dt>
            <dd className={o.evCall >= 0 ? 'good' : 'bad'}>
              {o.evCall >= 0 ? '+' : '−'}
              {fmt(Math.abs(o.evCall))} chips
            </dd>
          </div>
        )}
        {o.spr !== null && <SprStat spr={o.spr} />}
      </dl>
      <p className="fineprint">
        {fmt(o.iterations)} simulated run-outs against each opponent’s likely range, built only from information visible to you.
      </p>
    </section>
  );
}

function SprStat({ spr }: { spr: number }) {
  return (
    <div>
      <Tip text="Stack-to-pot ratio: effective stack ÷ pot. Low SPR (≤ 3) means top pair+ is usually worth all your chips.">
        <dt tabIndex={0}>SPR</dt>
      </Tip>
      <dd>{spr.toFixed(1)}</dd>
    </div>
  );
}

function RecommendationCard({ rec }: { rec: Recommendation }) {
  return (
    <section className={`panel rec rec-${rec.action}`} aria-label="Recommendation">
      <div className="rec-head">
        <span className="eyebrow">Recommended</span>
        <span className={`conf conf-${rec.confidence}`}>{rec.confidence === 'close' ? 'close call' : rec.confidence}</span>
      </div>
      <div className="rec-action">
        {rec.label}
        {rec.sizing && <small> · {rec.sizing}</small>}
      </div>
      <ul className="reasons">
        {rec.reasons.map((r, i) => (
          <li key={i}>{r}</li>
        ))}
      </ul>
      {rec.ifRaised && <p className="plan">↳ {rec.ifRaised}</p>}
      {rec.alternative && (
        <p className="alt">
          Alternative: <strong>{rec.alternative.label}</strong> — {rec.alternative.reason}
        </p>
      )}
      <div className="principles">
        {rec.principles.map((k) => (
          <Tip key={k} text={PRINCIPLES[k].text} wide>
            <span className="principle-chip" tabIndex={0}>
              {PRINCIPLES[k].title}
            </span>
          </Tip>
        ))}
      </div>
    </section>
  );
}

function YourHand({ view, advice }: { view: PlayerView; advice: Advice }) {
  const h = advice.hand;
  const me = view.seats[view.viewer];
  if (!h || !me?.hole) return null;
  const maxFinal = Math.max(...advice.finalHands.map((f) => f.p), 0.01);
  return (
    <section className="panel hand" aria-label="Your hand">
      <h3>Your hand</h3>
      <div className="hand-title">
        <CardsInline cards={me.hole} />
        <strong>{h.title}</strong>
        <span className={`tier tier-${h.tier ?? 'pre'}`}>{h.tierLabel}</span>
      </div>
      <div className="muted small">{h.detail}</div>
      {h.draws && h.draws.outs > 0 && (
        <div className="draws">
          <strong>{h.draws.labels[0] ?? 'Draw'}</strong> — {h.draws.outs} outs
          {h.hitNext !== null && <> · {pct(h.hitNext)} on the next card</>}
          {h.hitByRiver !== null && h.hitByRiver !== h.hitNext && <> · {pct(h.hitByRiver)} by the river</>}
        </div>
      )}
      {h.draws && h.draws.outs === 0 && h.draws.labels.length > 0 && <div className="muted small">{h.draws.labels.join(' · ')}</div>}
      {h.texture && (
        <div className="muted small">
          Board: <strong>{h.texture.label}</strong> — {h.texture.notes.join(', ')}
        </div>
      )}
      {advice.threats && advice.threats.beatenBy.length > 0 && (
        <div className="threats small">
          Beats you right now: {advice.threats.beatenBy
            .filter((b) => b.share >= 0.01)
            .slice(0, 3)
            .map((b) => `${b.label} (${pct(b.share)})`)
            .join(', ') || 'very little'}
        </div>
      )}
      {advice.finalHands.length > 0 && view.board.length < 5 && view.phase !== 'complete' && (
        <div className="final-odds">
          <h4>Your hand by the river</h4>
          {advice.finalHands.map((f) => (
            <div key={f.label} className="final-row">
              <span>{f.label}</span>
              <span className="mini-bar">
                <span style={{ width: `${(f.p / maxFinal) * 100}%` }} />
              </span>
              <span className="num">{pct(f.p)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function Prospects({ prospects }: { prospects: PlayerProspect[] }) {
  const sorted = [...prospects].sort((a, b) => {
    if (a.isYou !== b.isYou) return a.isYou ? -1 : 1;
    if (a.inHand !== b.inHand) return a.inHand ? -1 : 1;
    return (b.winChance ?? 0) - (a.winChance ?? 0);
  });
  return (
    <section className="panel prospects" aria-label="Players' prospects">
      <h3>Players’ prospects</h3>
      <ul>
        {sorted.map((p) => (
          <li key={p.seat} className={`pr-row${p.isYou ? ' pr-you' : ''}${p.inHand ? '' : ' pr-out'} threat-${p.threat}`}>
            <div className="pr-head">
              <span className="pr-name">
                {displayName(p.name, p.isYou)}
              </span>
              {p.position && <span className="pos-tag">{p.position}</span>}
              <span className="pr-stack">{fmt(p.stack)}</span>
              <span className="pr-win">{p.inHand ? (p.winChance !== null ? pct(p.winChance) : '') : p.status === 'out' ? 'out' : 'folded'}</span>
            </div>
            {p.inHand && p.winChance !== null && (
              <div className="bar">
                <span style={{ width: pct(p.winChance) }} />
              </div>
            )}
            {p.inHand && <div className="pr-read">{p.knownCards && !p.isYou ? <CardsInline cards={p.knownCards} /> : null} {p.read}</div>}
            {p.inHand && p.shorthand && <div className="pr-range">Range: {p.shorthand}</div>}
            {p.inHand && p.holdings.length > 0 && (
              <div className="holdings">
                {p.holdings.map((h) => (
                  <span key={h.label} className="holding">
                    {h.label} <strong>{pct(h.share)}</strong>
                  </span>
                ))}
              </div>
            )}
            {!p.isYou && p.inHand && p.aheadNow !== null && <div className="pr-ahead small">Ahead of you right now: {pct(p.aheadNow)}</div>}
            {!p.isYou && p.style && (
              <div className="pr-style small">
                <Tip text={p.styleSummary}>
                  <span tabIndex={0}>Read: {p.style}</span>
                </Tip>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

const STATUS_LABEL: Record<RoadmapStep['status'], string> = { done: 'done', current: 'now', upcoming: 'plan', skipped: '—' };

function Roadmap({ steps }: { steps: RoadmapStep[] }) {
  return (
    <section className="panel roadmap" aria-label="Roadmap">
      <h3>Roadmap for this hand</h3>
      <ol className="steps">
        {steps.map((s) => (
          <li key={s.phase} className={`step step-${s.status}`}>
            <span className="step-dot" aria-hidden="true" />
            <div className="step-body">
              <div className="step-title">
                {s.title} <span className="step-status">{STATUS_LABEL[s.status]}</span>
              </div>
              {s.headline && <div className="step-headline">{s.headline}</div>}
              {s.bullets.length > 0 && (s.status === 'current' || s.status === 'upcoming' || s.phase === 'showdown') && (
                <ul>
                  {s.bullets.map((b, i) => (
                    <li key={i}>{b}</li>
                  ))}
                </ul>
              )}
              {s.status === 'done' && s.bullets[0] && <div className="muted small">{s.bullets[0]}</div>}
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
