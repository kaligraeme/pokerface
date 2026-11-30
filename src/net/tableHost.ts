import { addPlayer, advance, applyAction, createGame, EngineError, type NewPlayer, startHand } from '../engine/game.ts';
import { randomSeed } from '../engine/rng.ts';
import type { GameState, PlayerAction, TableConfig } from '../engine/types.ts';
import { type PlayerView, projectView } from '../engine/view.ts';
import type { ActResult, TableConnection } from './connection.ts';

export interface HostTiming {
  /** Pause before dealing the next street. */
  streetDelayMs: number;
  /** Pause between streets when players are all-in (dramatic run-out). */
  runoutDelayMs: number;
  /** Pause before settling the showdown. */
  showdownDelayMs: number;
  /** Deal the next hand automatically after this long; null = wait for requestNextHand(). */
  autoNextHandMs: number | null;
}

const DEFAULT_TIMING: HostTiming = { streetDelayMs: 650, runoutDelayMs: 1100, showdownDelayMs: 700, autoNextHandMs: null };

type Listener = (view: PlayerView) => void;

/**
 * The authoritative owner of a table's GameState. It validates every action
 * with the rules engine, controls pacing, and pushes each seat ONLY its own
 * PlayerView. This class is what a game server would run per table; in the
 * single-player app it runs in the browser.
 */
export class TableHost {
  timing: HostTiming;
  private state: GameState;
  private listeners = new Map<number, Set<Listener>>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;

  constructor(config: Partial<TableConfig>, timing: Partial<HostTiming> = {}, seed: number = randomSeed()) {
    this.state = createGame(config, seed);
    this.timing = { ...DEFAULT_TIMING, ...timing };
  }

  seatPlayer(player: NewPlayer, seat?: number): number {
    this.state = addPlayer(this.state, player, seat);
    const s = this.state.seats.findIndex((p) => p?.id === player.id);
    this.broadcast();
    return s;
  }

  connect(seat: number): TableConnection {
    return new LocalConnection(this, seat);
  }

  subscribe(seat: number, listener: Listener): () => void {
    let set = this.listeners.get(seat);
    if (!set) {
      set = new Set();
      this.listeners.set(seat, set);
    }
    set.add(listener);
    listener(projectView(this.state, seat));
    return () => {
      set.delete(listener);
    };
  }

  start(): void {
    if (this.state.phase === 'waiting') this.update(startHand(this.state));
  }

  submit(seat: number, action: PlayerAction): ActResult {
    if (this.disposed) return { ok: false, error: 'Table closed' };
    try {
      this.update(applyAction(this.state, seat, action));
      return { ok: true };
    } catch (e) {
      if (e instanceof EngineError) return { ok: false, error: e.message };
      throw e;
    }
  }

  requestNextHand(): void {
    if (this.state.phase !== 'complete') return;
    this.update(startHand(this.state));
  }

  get phase(): GameState['phase'] {
    return this.state.phase;
  }

  dispose(): void {
    this.disposed = true;
    if (this.timer) clearTimeout(this.timer);
    this.listeners.clear();
  }

  private update(next: GameState): void {
    if (this.disposed) return;
    this.state = next;
    this.broadcast();
    this.schedule();
  }

  private broadcast(): void {
    for (const [seat, set] of this.listeners) {
      if (set.size === 0) continue;
      const view = projectView(this.state, seat);
      for (const l of set) {
        try {
          l(view);
        } catch (err) {
          console.error('Table listener failed', err);
        }
      }
    }
  }

  private schedule(): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const s = this.state;
    if (s.awaitingAdvance) {
      const runout = s.dealtIn.filter((i) => s.seats[i]?.status === 'active').length <= 1;
      const delay = s.phase === 'river' ? this.timing.showdownDelayMs : runout ? this.timing.runoutDelayMs : this.timing.streetDelayMs;
      this.timer = setTimeout(() => this.update(advance(this.state)), delay);
    } else if (s.phase === 'complete' && this.timing.autoNextHandMs !== null) {
      this.timer = setTimeout(() => this.requestNextHand(), this.timing.autoNextHandMs);
    }
  }
}

export class LocalConnection implements TableConnection {
  readonly seat: number;
  private host: TableHost;

  constructor(host: TableHost, seat: number) {
    this.host = host;
    this.seat = seat;
  }

  subscribe(listener: Listener): () => void {
    return this.host.subscribe(this.seat, listener);
  }

  act(action: PlayerAction): Promise<ActResult> {
    return Promise.resolve(this.host.submit(this.seat, action));
  }

  requestNextHand(): void {
    this.host.requestNextHand();
  }
}
