# Architecture

PokerFace is single-player today, but it is built so that online multiplayer is an addition rather than a rewrite.

```
┌──────────────────────────── authoritative side ────────────────────────────┐
│                                                                            │
│   engine/ (pure functions on plain-JSON GameState)                          │
│     startHand · applyAction · advance · getLegalActions · projectView      │
│                     ▲                                                      │
│                     │ validates & applies                                  │
│   net/TableHost  ───┴── owns the GameState, paces streets/showdowns,       │
│                         sends each seat ONLY projectView(state, seat)      │
│                                                                            │
└───────────────┬───────────────────────┬───────────────────────┬────────────┘
                │ TableConnection        │ TableConnection        │
        ┌───────┴───────┐        ┌───────┴───────┐        ┌───────┴───────┐
        │  UI (React)   │        │   BotPlayer   │        │  (future)     │
        │  + advisor/   │        │  + advisor/   │        │  remote human │
        └───────────────┘        └───────────────┘        └───────────────┘
```

## Principles

1. **Pure, deterministic engine.** `src/engine` has no DOM, timers or I/O. Every function takes a `GameState` and returns a new one. State is plain JSON (cards are integers 0–51), so it can be persisted, sent over the wire, replayed or audited. The deck is shuffled with a seeded PRNG (`xoshiro128**`) whose state lives inside `GameState`.
2. **One authority.** `TableHost` is the only code that mutates the game. It validates every action with the engine (`EngineError` on anything illegal: out of turn, under-minimum raise, raising when betting wasn't reopened…) and decides *when* things happen (delays between streets, run-outs, auto-deal).
3. **Hidden information never leaves the host.** Clients receive `PlayerView`s from `projectView(state, seat)`: their own hole cards, other players' cards only once they're face up, and their legal actions when it's their turn. The deck and RNG state are never sent.
4. **Every player is a client.** The UI and the bots both talk to the table through the same `TableConnection` interface (`subscribe`, `act`, `requestNextHand`). Bots make decisions from their own `PlayerView` only — exactly what a human in that seat would know.
5. **The coach is client-side and fair.** `src/advisor` takes a `PlayerView` (plus optional notes on opponents built from public actions) and returns advice. It can't see more than the player can, by construction.

## Game flow

```
waiting ──startHand──▶ preflop ──(betting round complete)──▶ awaitingAdvance
   ▲                      │                                       │ advance()
   │                      ▼                                       ▼
complete ◀── finishHand ◀─ river ◀── turn ◀── flop ◀──────────────┘
   │  (everyone folds → finishHand immediately; all-in → streets run out)
   └──startHand──▶ … or ──▶ gameover (fewer than two players with chips)
```

- `applyAction` ends a betting round by setting `awaitingAdvance`; the host waits, then calls `advance` to deal the next street or settle the showdown. When at most one player can still bet, the remaining hands are tabled (`revealed`) and the board runs out street by street.
- `finishHand` builds side pots from each player's total contribution (`pots.ts`), awards each pot to the best eligible hand(s), returns uncalled bets, and records a `HandResult` with a readable summary.

## Adding online multiplayer

The engine already runs under Node (it uses only erasable TypeScript, so `node src/...ts` works with native type stripping). A minimal server:

```ts
// server/index.ts (sketch) — npm i ws
import { WebSocketServer } from 'ws';
import { TableHost } from '../src/net/tableHost.ts';
import type { ClientMessage, ServerMessage } from '../src/net/connection.ts';

const host = new TableHost({ maxSeats: 6, startingStack: 2000, smallBlind: 10, bigBlind: 20, ante: 0, blindsUpEveryHands: 0 },
                          { autoNextHandMs: 5000 });
const wss = new WebSocketServer({ port: 8080 });

wss.on('connection', (ws) => {
  let seat = -1;
  const send = (m: ServerMessage) => ws.send(JSON.stringify(m));
  ws.on('message', (raw) => {
    const msg = JSON.parse(String(raw)) as ClientMessage;
    if (msg.type === 'join' && seat < 0) {
      seat = host.seatPlayer({ id: crypto.randomUUID(), name: msg.name });   // between hands only
      send({ type: 'welcome', seat, playerId: String(seat) });
      host.subscribe(seat, (view) => send({ type: 'view', view }));
    } else if (msg.type === 'action' && seat >= 0) {
      send({ type: 'actionResult', result: host.submit(seat, msg.action) });
    } else if (msg.type === 'nextHand') {
      host.requestNextHand();
    }
  });
});
```

On the client, a `WebSocketConnection` implements `TableConnection` by sending `ClientMessage`s and forwarding `view` messages to subscribers; the React UI and the coach work unchanged.

Still to build for real online play:

- **Lobby & seating:** create/join tables; queue players who arrive mid-hand (`addPlayer` only works between hands); sitting out.
- **Identity & reconnection:** session tokens; on reconnect, re-subscribe and push the current view.
- **Action clock:** the host starts a timer when `toAct` changes and auto-checks/folds on expiry.
- **Integrity:** seed each table from a crypto RNG on the server; include `handNumber` with actions to reject stale ones; rate-limit messages; log every `ActionRecord` for audit/replay.
- **Persistence & scale:** store `GameState` snapshots (they're JSON); one `TableHost` per table, sharded across processes if needed.
- **Coach policy:** decide whether the coach is allowed in online games (it only uses the player's own view, but some rooms prohibit real-time assistance).
