import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAdvice } from '../src/advisor/advisor.ts';
import { BotPlayer } from '../src/bots/botPlayer.ts';
import { BOT_STYLES } from '../src/bots/styles.ts';
import { applyAction } from '../src/engine/game.ts';
import type { PlayerView } from '../src/engine/view.ts';
import { projectView } from '../src/engine/view.ts';
import { TableHost } from '../src/net/tableHost.ts';
import { deal, table } from './helpers.ts';

afterEach(() => {
  vi.useRealTimers();
});

describe('TableHost with bot clients', () => {
  it('plays hands end-to-end through connections and conserves chips', async () => {
    vi.useFakeTimers();
    const host = new TableHost(
      { maxSeats: 4, startingStack: 1000, smallBlind: 10, bigBlind: 20, blindsUpEveryHands: 5 },
      { streetDelayMs: 5, runoutDelayMs: 5, showdownDelayMs: 5, autoNextHandMs: 5 },
      123,
    );
    const styles = Object.values(BOT_STYLES);
    const bots: BotPlayer[] = [];
    for (let seat = 0; seat < 4; seat++) {
      host.seatPlayer({ id: `b${seat}`, name: `Bot ${seat}`, isBot: true }, seat);
      bots.push(new BotPlayer(host.connect(seat), styles[seat], () => ({ minMs: 1, maxMs: 2 })));
    }
    let last: PlayerView | null = null;
    const unsub = host.subscribe(-1, (v) => (last = v)); // spectator: never sees hidden cards
    bots.forEach((b) => b.start());
    host.start();

    for (let i = 0; i < 400 && last!.handNumber < 12 && last!.phase !== 'gameover'; i++) {
      await vi.advanceTimersByTimeAsync(20);
      const v = last!;
      const chips = v.seats.reduce((t, s) => t + (s ? s.stack + (v.phase === 'complete' || v.phase === 'gameover' ? 0 : s.committed) : 0), 0);
      expect(chips).toBe(4000);
      for (const s of v.seats) if (s && !s.revealed) expect(s.hole).toBeNull();
    }
    expect(last!.handNumber).toBeGreaterThanOrEqual(5);
    unsub();
    bots.forEach((b) => b.stop());
    host.dispose();
  }, 30000);

  it('rejects actions from the wrong seat', () => {
    const host = new TableHost({ maxSeats: 3 }, { autoNextHandMs: null }, 9);
    for (let s = 0; s < 3; s++) host.seatPlayer({ id: `p${s}`, name: `P${s}` }, s);
    let view: PlayerView | null = null;
    host.subscribe(0, (v) => (view = v));
    host.start();
    const notMyTurn = view!.toAct === 0 ? 1 : 0;
    expect(host.submit(notMyTurn, { kind: 'call' }).ok).toBe(false);
    host.dispose();
  });
});

describe('roadmap', () => {
  it('marks later streets as skipped after you fold', () => {
    let s = deal(table([1000, 1000, 1000]));
    const folder = s.toAct;
    s = applyAction(s, folder, { kind: 'fold' });
    const adv = getAdvice(projectView(s, folder));
    expect(adv.inHand).toBe(false);
    expect(adv.roadmap[0].status).toBe('done');
    expect(adv.roadmap[0].headline).toBe('You folded.');
    expect(adv.roadmap.slice(1).every((r) => r.status === 'skipped')).toBe(true);
  });
});
