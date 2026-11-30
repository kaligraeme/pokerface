import type { PlayerAction } from '../engine/types.ts';
import type { PlayerView } from '../engine/view.ts';

/**
 * How a player (human UI or bot) talks to a table. Today the only
 * implementation is LocalConnection (same process). A future online mode
 * adds a WebSocket implementation of this same interface — the UI and bots
 * don't change. See docs/ARCHITECTURE.md.
 */
export interface ActResult {
  ok: boolean;
  error?: string;
}

export interface TableConnection {
  readonly seat: number;
  /** Receive the latest view immediately and after every change. Returns an unsubscribe function. */
  subscribe(listener: (view: PlayerView) => void): () => void;
  act(action: PlayerAction): Promise<ActResult>;
  /** Ask the table to deal the next hand (the host decides when). */
  requestNextHand(): void;
}

// ─── Wire protocol for a future game server ────────────────────────────────

export type ClientMessage =
  | { type: 'join'; tableId: string; name: string; token?: string }
  | { type: 'action'; handNumber: number; action: PlayerAction }
  | { type: 'nextHand' }
  | { type: 'leave' };

export type ServerMessage =
  | { type: 'welcome'; seat: number; playerId: string }
  | { type: 'view'; view: PlayerView }
  | { type: 'actionResult'; result: ActResult }
  | { type: 'error'; message: string };
