import { useEffect, useRef, useState } from 'react';
import { type Advice, adviceKey, getAdvice } from '../advisor/advisor.ts';
import type { OpponentTracker } from '../advisor/tracker.ts';
import type { PlayerView } from '../engine/view.ts';
import type { TableConnection } from '../net/connection.ts';

export function useTableView(conn: TableConnection | null): PlayerView | null {
  const [view, setView] = useState<PlayerView | null>(null);
  useEffect(() => {
    if (!conn) return;
    return conn.subscribe(setView);
  }, [conn]);
  return view;
}

/** Runs the coach off the UI thread's critical path whenever something meaningful changes. */
export function useAdvice(view: PlayerView | null, tracker: OpponentTracker | null, enabled: boolean): { advice: Advice | null; busy: boolean } {
  const [advice, setAdvice] = useState<Advice | null>(null);
  const [busy, setBusy] = useState(false);
  const latest = useRef(view);
  latest.current = view;
  const key = view ? adviceKey(view) : '';

  useEffect(() => {
    if (!enabled || !latest.current) return;
    setBusy(true);
    const t = setTimeout(() => {
      const v = latest.current;
      if (!v) return;
      try {
        setAdvice(getAdvice(v, { tracker: tracker ?? undefined, iterations: 6000, timeBudgetMs: 160 }));
      } catch (err) {
        console.error('Coach failed', err);
      } finally {
        setBusy(false);
      }
    }, 40);
    return () => clearTimeout(t);
  }, [key, enabled, tracker]);

  return { advice: enabled ? advice : null, busy };
}

/** Persisted UI preference (falls back silently if storage is unavailable). */
export function usePref<T>(name: string, initial: T): [T, (v: T) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(`pokerface:${name}`);
      return raw === null ? initial : (JSON.parse(raw) as T);
    } catch {
      return initial;
    }
  });
  const set = (v: T) => {
    setValue(v);
    try {
      localStorage.setItem(`pokerface:${name}`, JSON.stringify(v));
    } catch {
      /* storage unavailable */
    }
  };
  return [value, set];
}

export function useMediaQuery(query: string): boolean {
  const get = () => typeof window !== 'undefined' && !!window.matchMedia && window.matchMedia(query).matches;
  const [matches, setMatches] = useState(get);
  useEffect(() => {
    if (!window.matchMedia) return;
    const mq = window.matchMedia(query);
    const on = () => setMatches(mq.matches);
    on();
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [query]);
  return matches;
}
