import type { PlayerView } from '../engine/view.ts';
import { annotate } from './history.ts';

/**
 * Tracks each opponent's tendencies from *public* information only (the
 * actions you saw and hands that were shown down) — the same notes a strong
 * live player keeps. Stats are shrunk toward population averages until there
 * is a meaningful sample.
 */
export interface OpponentStats {
  hands: number;
  vpip: number;
  pfr: number;
  aggressive: number;
  passive: number;
  showdowns: number;
  showdownWins: number;
}

export interface OpponentProfile {
  hands: number;
  /** Voluntarily put money in pre-flop (shrunk estimate, 0-1). */
  vpip: number;
  /** Pre-flop raise frequency (shrunk estimate, 0-1). */
  pfr: number;
  /** Post-flop (bets+raises) / calls. */
  aggression: number;
  style: string;
  summary: string;
  /** Enough hands observed to trust the read. */
  confident: boolean;
}

const PRIOR = { vpip: 0.26, pfr: 0.17, aggression: 1.2 };
const PRIOR_WEIGHT = 20;

export class OpponentTracker {
  stats: Record<string, OpponentStats> = {};
  private seen = new Set<number>();

  observe(view: PlayerView): void {
    if (view.phase !== 'complete' || !view.result || this.seen.has(view.handNumber)) return;
    this.seen.add(view.handNumber);
    const acts = annotate(view.log);
    for (const seat of view.dealtIn) {
      const sv = view.seats[seat];
      if (!sv) continue;
      const st = (this.stats[sv.id] ??= { hands: 0, vpip: 0, pfr: 0, aggressive: 0, passive: 0, showdowns: 0, showdownWins: 0 });
      st.hands++;
      const mine = acts.filter((a) => a.seat === seat && a.voluntary);
      const pre = mine.filter((a) => a.street === 'preflop');
      if (pre.some((a) => a.kind === 'call' || a.aggressive || a.kind === 'allin')) st.vpip++;
      if (pre.some((a) => a.aggressive)) st.pfr++;
      for (const a of mine) {
        if (a.street === 'preflop') continue;
        if (a.aggressive) st.aggressive++;
        else if (a.kind === 'call' || a.kind === 'allin') st.passive++;
      }
      if (view.result.shown.some((h) => h.seat === seat)) {
        st.showdowns++;
        if (view.result.winners.includes(seat)) st.showdownWins++;
      }
    }
  }

  profile(id: string): OpponentProfile {
    const st = this.stats[id];
    const n = st?.hands ?? 0;
    const vpip = ((st?.vpip ?? 0) + PRIOR.vpip * PRIOR_WEIGHT) / (n + PRIOR_WEIGHT);
    const pfr = ((st?.pfr ?? 0) + PRIOR.pfr * PRIOR_WEIGHT) / (n + PRIOR_WEIGHT);
    const aggression = ((st?.aggressive ?? 0) + PRIOR.aggression * 4) / ((st?.passive ?? 0) + 4);
    const confident = n >= 12;
    const loose = vpip > 0.33;
    const tight = vpip < 0.2;
    const aggro = aggression > 1.6 || pfr / Math.max(vpip, 0.01) > 0.7;
    const passive = aggression < 0.8 && pfr / Math.max(vpip, 0.01) < 0.4;
    let style = 'Unknown (small sample)';
    if (n >= 6) {
      if (vpip > 0.5 && aggro) style = 'Maniac';
      else if (loose && passive) style = 'Calling station';
      else if (loose && aggro) style = 'Loose-aggressive';
      else if (loose) style = 'Loose';
      else if (tight && passive) style = 'Rock (tight-passive)';
      else if (tight || aggro) style = 'Tight-aggressive';
      else style = 'Solid / balanced';
    }
    const summary =
      n === 0
        ? 'No hands observed yet — assume a standard player.'
        : `Plays ${Math.round(vpip * 100)}% of hands, raises ${Math.round(pfr * 100)}% pre-flop, aggression ${aggression.toFixed(1)} (${n} hands).`;
    return { hands: n, vpip, pfr, aggression, style, summary, confident };
  }

  toJSON(): { stats: Record<string, OpponentStats>; seen: number[] } {
    return { stats: this.stats, seen: [...this.seen] };
  }
}
