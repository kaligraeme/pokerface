import type { StrategyStyle } from '../advisor/playbook.ts';
import { OpponentTracker } from '../advisor/tracker.ts';
import type { PlayerAction } from '../engine/types.ts';
import type { PlayerView } from '../engine/view.ts';
import type { TableConnection } from '../net/connection.ts';
import { chooseBotAction } from './botBrain.ts';

export interface BotPace {
  minMs: number;
  maxMs: number;
}

/**
 * A bot is just another client on a TableConnection: it receives its own
 * PlayerView and sends actions — the same path a remote human would use.
 */
export class BotPlayer {
  readonly style: StrategyStyle;
  private conn: TableConnection;
  private pace: () => BotPace;
  private rand: () => number;
  private tracker = new OpponentTracker();
  private pendingKey: string | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(conn: TableConnection, style: StrategyStyle, pace: () => BotPace, rand: () => number = Math.random) {
    this.conn = conn;
    this.style = style;
    this.pace = pace;
    this.rand = rand;
  }

  start(): void {
    this.unsubscribe = this.conn.subscribe((v) => this.onView(v));
  }

  stop(): void {
    this.unsubscribe?.();
    if (this.timer) clearTimeout(this.timer);
  }

  private onView(view: PlayerView): void {
    this.tracker.observe(view);
    if (!view.legal || view.toAct !== this.conn.seat) return;
    const key = `${view.handNumber}:${view.log.length}`;
    if (key === this.pendingKey) return;
    this.pendingKey = key;
    const { minMs, maxMs } = this.pace();
    const delay = minMs + this.rand() * Math.max(0, maxMs - minMs);
    this.timer = setTimeout(() => void this.act(view), delay);
  }

  private async act(view: PlayerView): Promise<void> {
    const legal = view.legal!;
    let action: PlayerAction;
    try {
      action = chooseBotAction(view, this.style, this.tracker, this.rand);
    } catch (err) {
      console.error('Bot decision failed', err);
      action = legal.canCheck ? { kind: 'check' } : { kind: 'fold' };
    }
    const res = await this.conn.act(action);
    if (!res.ok) {
      console.warn(`Bot action rejected (${res.error}); falling back`, action);
      await this.conn.act(legal.canCheck ? { kind: 'check' } : { kind: 'fold' });
    }
  }
}
