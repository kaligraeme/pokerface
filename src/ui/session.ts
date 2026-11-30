import { OpponentTracker } from '../advisor/tracker.ts';
import { type BotPace, BotPlayer } from '../bots/botPlayer.ts';
import { BOT_NAMES, BOT_STYLES, type BotStyleKey, randomStyle } from '../bots/styles.ts';
import type { TableConnection } from '../net/connection.ts';
import { TableHost } from '../net/tableHost.ts';

export type Speed = 'relaxed' | 'normal' | 'fast';

export interface GameSettings {
  playerName: string;
  players: number;
  startingStack: number;
  smallBlind: number;
  bigBlind: number;
  blindsUpEveryHands: number;
  speed: Speed;
  autoDeal: boolean;
}

export const DEFAULT_SETTINGS: GameSettings = {
  playerName: 'You',
  players: 6,
  startingStack: 2000,
  smallBlind: 10,
  bigBlind: 20,
  blindsUpEveryHands: 12,
  speed: 'normal',
  autoDeal: false,
};

const PACE: Record<Speed, BotPace> = {
  relaxed: { minMs: 1000, maxMs: 2200 },
  normal: { minMs: 600, maxMs: 1400 },
  fast: { minMs: 250, maxMs: 650 },
};
const STREET_DELAY: Record<Speed, number> = { relaxed: 900, normal: 650, fast: 350 };

export interface BotInfo {
  seat: number;
  name: string;
  style: BotStyleKey;
}

/**
 * Single-player session: one TableHost with you in seat 0 and bots in the
 * other seats. Everyone — including you — talks to the host through a
 * TableConnection, exactly as remote players would in a multiplayer game.
 */
export class LocalGameSession {
  readonly id = Math.random().toString(36).slice(2);
  readonly host: TableHost;
  readonly hero: TableConnection;
  readonly heroSeat = 0;
  readonly tracker = new OpponentTracker();
  readonly bots: BotInfo[] = [];
  readonly settings: GameSettings;
  /** Bots act quickly while you sit out the rest of a hand. */
  fastForward = false;
  private players: BotPlayer[] = [];
  private unsubscribe: () => void;

  constructor(settings: GameSettings) {
    this.settings = settings;
    this.host = new TableHost(
      {
        maxSeats: settings.players,
        startingStack: settings.startingStack,
        smallBlind: settings.smallBlind,
        bigBlind: settings.bigBlind,
        ante: 0,
        blindsUpEveryHands: settings.blindsUpEveryHands,
      },
      {
        streetDelayMs: STREET_DELAY[settings.speed],
        runoutDelayMs: STREET_DELAY[settings.speed] + 500,
        showdownDelayMs: STREET_DELAY[settings.speed],
        autoNextHandMs: settings.autoDeal ? 4500 : null,
      },
    );
    this.host.seatPlayer({ id: 'you', name: settings.playerName.trim() || 'You', isBot: false }, this.heroSeat);
    const names = [...BOT_NAMES].sort(() => Math.random() - 0.5);
    for (let seat = 1; seat < settings.players; seat++) {
      const style = randomStyle();
      const name = names[seat - 1];
      this.host.seatPlayer({ id: `bot-${seat}-${name.toLowerCase()}`, name, isBot: true }, seat);
      this.bots.push({ seat, name, style });
      this.players.push(new BotPlayer(this.host.connect(seat), BOT_STYLES[style], () => this.pace()));
    }
    this.hero = this.host.connect(this.heroSeat);
    let lastHand = 0;
    this.unsubscribe = this.hero.subscribe((v) => {
      this.tracker.observe(v);
      if (v.handNumber !== lastHand) {
        lastHand = v.handNumber;
        this.fastForward = false;
      }
    });
  }

  private pace(): BotPace {
    return this.fastForward ? { minMs: 120, maxMs: 280 } : PACE[this.settings.speed];
  }

  start(): void {
    for (const b of this.players) b.start();
    this.host.start();
  }

  dispose(): void {
    this.unsubscribe();
    for (const b of this.players) b.stop();
    this.host.dispose();
  }
}
