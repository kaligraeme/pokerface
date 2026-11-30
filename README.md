# ♠ PokerFace

No-limit Texas Hold'em for 4–8 players in the browser, with a built-in **poker coach** that works out your chances, recommends every decision and maps out the whole hand — using only the information you can actually see at the table.

The rules engine is written to run unchanged on a game server, so online multiplayer can be added later without rewriting the game (see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)).

## Features

**The game**

- Standard no-limit Texas Hold'em: moving button, small/big blinds (heads-up rules included), full betting rounds, minimum-raise rule, incomplete all-in raises that don't reopen betting, side pots, uncalled-bet refunds, split pots with odd chips going left of the button, last-aggressor-shows-first showdowns.
- 4–8 players: you plus 3–7 bots, each with a hidden personality (tight-aggressive, loose-aggressive, rock, calling station, maniac).
- Cash-game or tournament mode (blinds rise every 8/12/20 hands); play until one player has every chip.
- Keyboard shortcuts: **F** fold · **C** check/call · **R** bet/raise · **Space** deal the next hand.

**The coach** (side column, plus tooltips on the action buttons and on each player)

- **Chance to win the pot** from a Monte Carlo simulation (thousands of run-outs) against each opponent's *likely range*, plus pot odds, EV of calling, SPR and equity against random hands for comparison.
- **Recommendation — fold, call/check, or bet/raise and by how much — and why**: pre-flop from position-based charts; post-flop by comparing the expected value of every option (fold equity, equity when called, implied odds, re-raise risk). Each recommendation cites the playbook principles behind it, a fallback option, and a plan if you get raised.
- **Players' prospects**: for every player, including you — estimated share of the pot, how their actions narrow their range ("Opened from CO (~top 28%); bet the flop"), what their range likely holds (strong pair / draws / air…), and tendencies read from earlier hands (VPIP, PFR, aggression).
- **Roadmap for each phase** — pre-flop, the flop, the turn, the river, the showdown: what happened, what to do now, and the plan for what comes next (flop hit chances, outs and odds of hitting, scare cards, what beats you at showdown).
- **Rules & playbook** reference: the playbook's principles, opening-range chart, hand rankings and rules.

The coach is **fair by design**: it receives only your own `PlayerView`, which never contains opponents' hole cards unless they were shown down.

## Quick start

Requires Node.js 22.18 or newer.

```bash
npm install
npm run dev        # open http://localhost:5173
```

Other scripts:

| Command | What it does |
| --- | --- |
| `npm test` | Unit and integration tests (rules engine, side pots, evaluator, coach, bots, host) |
| `npm run build` | Type-check and build the static site into `dist/` |
| `npm run simulate` | Headless bot-vs-bot games with per-style statistics (for tuning the playbook) |
| `npm run gen:preflop` | Regenerate the 169-hand pre-flop ranking table |

## How the coach thinks

1. **Ranges, not guesses.** Every opponent starts with all 1,326 possible hands. Their position and pre-flop action (open, call, 3-bet, limp, shove…) narrow it using standard opening/defending widths; each later bet, call or check re-weights hands by how strong they are on that board. After enough hands, observed tendencies adjust the widths (loose players get wider ranges).
2. **Simulation.** Opponents' hands are sampled from those ranges and the board is run out thousands of times. Players still to act pre-flop join only as often as they'd realistically continue.
3. **Decisions.** Pre-flop follows a tight-aggressive, position-based chart (with push/fold below ~12 big blinds). Post-flop it computes  
   `EV(bet) = P(all fold) × pot + P(called) × (equity when called × final pot − bet)`  
   for several sizes, compares that with checking, calling (with implied odds for strong draws) and folding, and explains the winner in chips.

These are estimates from a model of how people play — good guidance, not certainty.

## Project layout

```
src/
  engine/     Pure, deterministic rules engine (no DOM). Runs in the browser or on a server.
    game.ts       startHand / applyAction / advance / legal actions
    pots.ts       main & side pots
    evaluator.ts  fast 5–7 card hand evaluator
    view.ts       projectView(): what one seat is allowed to see
  net/        Multiplayer seam
    tableHost.ts  authoritative table (validation, pacing, per-seat broadcast)
    connection.ts TableConnection interface + future wire protocol
  advisor/    The coach (consumes PlayerView only)
    ranges.ts     opponent range modelling
    equity.ts     Monte Carlo equity
    ev.ts         expected value of bet/raise/call/check
    playbook.ts   strategy principles and decisions
    roadmap.ts    per-street plan
    tracker.ts    opponent tendencies from public actions
  bots/       Bot players: same playbook + personalities, connected like any client
  ui/         React UI (table, action bar, coach panel, setup, help)
tests/        Vitest suites
scripts/      Pre-flop table generator, bot simulation
docs/         Architecture and multiplayer plan
```

## Known simplifications

- At showdown every remaining player's cards are shown (no mucking).
- The button simply moves to the next player with chips (no dead-button rule); no antes by default, no rebuys, no action timer yet.
- Bots are tuned for variety, not for perfect play, and bot-vs-bot win rates are very noisy over a few thousand hands.
