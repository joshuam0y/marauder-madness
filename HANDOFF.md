# Handoff: Marauder Madness

Read this file first. It explains what the game is, how the code is laid out, what is finished, and what to do next.

**Live site:** https://joshuam0y.github.io/marauder-madness/ (GitHub Pages, deploys from `main`, root folder)
**Repo:** https://github.com/joshuam0y/marauder-madness

## What the game is

An online hot-potato party game played with names from Josh's yearbook. Everyone plays on their own phone.

- The host taps **Host a room** and gets a 4-letter code. Friends enter the code, or open the invite link `…/#CODE`.
- By default, each Puffer Party round uses a Daily Dive style category prompt (first/last letter, double letters, name length, and similar), with occasional **"Name someone in the yearbook"** rounds. The host can switch the lobby **Prompts** setting to **Classic / any student** for the original single prompt.
- Whoever holds the puffer types a classmate's name. A valid answer passes the puffer to the next player around the circle.
- The fuse is hidden, random, and shared by the whole room: Short is 8–20s, Normal 10–30s, Long 20–45s. When the puffer reaches you, the fuse is bumped up to at least 8 seconds if less is left.
- If the puffer pops while you hold it, you lose a heart. Everyone starts with 2 (the host can pick 1–3).
- **Rarer person = more bar fill.** Plankton gives 10 points and One in a Krillion gives 100. A full bar (600) earns a heart, up to 5.
- Names can't repeat within a round. The used list resets each new round.
- Last player alive wins.
- Typos are forgiven (Levenshtein matching), and a unique first or last name alone works. There is deliberately no autocomplete, because it would make the game too easy.

## Files

| File | What it does |
|---|---|
| `index.html` | Three screens (home, lobby, game), the puffer SVG, and the ocean background |
| `style.css` | All styling. Color tokens are on `:root`. Built mobile-first. |
| `game.js` | Everything else: the rules (host only), the room protocol, rendering, sound, and haptics |
| `relay.js` | The online relay, copied from Josh's Starting Five repo (`js/relay.js`). It uses public MQTT brokers over WSS, and every message is AES-GCM encrypted with a key derived from the room code. No server needed. |
| `data.js` | **The yearbook names and their rarity. This is the file to edit.** |

### How online play works (`game.js`)
- The protocol is modeled on Starting Five's Hot Shot (`js/ui-hotshot.js` in that repo).
- The **host's phone is the source of truth.** It holds the game object `ST.g`, which gets broadcast as `{t:'state', g}`, plus the secret fuse in `ST.h`, which is never sent.
- Guests send `hello` (to join or rejoin with a saved token), `act` (answers), and `typ` (live typing preview). The host sends `state`, a `beat` heartbeat every 3s, `seat`, `err`, and `bye`.
- `g.v` is the state version and `g.ep` the epoch. The host saves to localStorage (`yp-host`) so it can reopen a room after a refresh. Guests save `yp-guest` for rejoining.
- Your display name is saved on the phone as `yp-name`. Guests can rename at any time with `act` `{a:'name', n}`. The host trims it, caps it at 16 characters, rejects a blank name, and if someone else already has it, appends ` 2` the same way a join does. It writes `g.pl[i].name` and bumps `g.v`. Turn, hearts, and the fuse stay as they are.
- Each game with 2 or more players opens on `phase: 'spin'` (there is no solo mode). The host picks the opening seat, stores `g.spin = { n, seat, off }` and `g.turn`, and every phone plays the same wheel landing on `seat`. The fuse is not started until that spin (2.5s) and a short highlight (0.6s) finish. Then the host runs the usual first round.
- Events like correct answers, misses, and pops are counters (`g.bonus.n`, `g.miss.n`, `g.pop.n`). Each phone plays its effects when a counter goes up.

## Version label

`APP_VERSION` near the top of `game.js` (currently `'v2.6'`) is the only build label. The page shows it as small faint text in the top-left corner, so you can tell which build is live on GitHub Pages. To bump it, change that one string and the matching `?v=` cache-busting query strings in `index.html`, then ship `main`. Don't hardcode the version anywhere else.

## Characters

- Everyone must pick a marauder on the home screen before hosting or joining, and again in the lobby before every game. The host can't start until everyone has picked.
- Characters unlock by wins, which are saved on each phone in localStorage (`yp-wins`). Deckhand 🧽 0, Powder Monkey 🐒 5, Lookout 🔭 10, Navigator 🧭 20, Master Gunner 💣 35, First Mate 🦜 50, Captain 🏴‍☠️ 75, The Kraken 🐙 100. They're defined in `CHARS` in `game.js`.
- Characters are cosmetic only. Higher ranks get fancier avatar frames (`.fr0` to `.fr7` in `style.css`). There are no accounts, so wins live on each device.

## data.js format

Josh and 2 friends each rank every person **1–5 (1 = most common, 5 = rarest)**:

| Rank | Name | Points |
|---|---|---|
| 1 | Plankton | 10 |
| 2 | Schooler | 30 |
| 3 | Rare | 60 |
| 4 | Deep Cut | 85 |
| 5 | One in a Krillion | 100 |

These five point values are unchanged from Krillion's table (Josh sent it on 2026-12-16).

**600 points = +1 heart, with a cap of 5 hearts.** Everyone starts with 2. These are `FILL`, `BAR_MAX`, and `HEART_CAP` in `game.js`. The 600 and the cap come from fan sources (krillion.mom/guides/rare-answers-hearts/ and pufferparty.wiki), not an official rule.

An averaged rank like 3.33 scores in between levels.

```js
window.YEARBOOK = {
  sample: false,
  ranks: {
    "Full Name": [3, 4, 2],   // Josh, friend 1, friend 2 (averaged); a single number also works
  }
};
```
(Older formats still work: `tiers: { "Plankton": [...] }`, a plain `people` list ordered common → rare, or `{ name, rarity: 0-100 }` entries.)

## Roster

`data.js` is the real class: 313 names, `sample: false`, ranks already averaged on the 1–5 scale. Full names stay in the repo; Josh decided that on 2026-12-16.

Every name scored **5** is in the One in a Krillion pool. `startGame` calls `rollKrillion` and picks exactly one of them for that game (r = 1, 100 points, gold `#ffd166`). The other pool names play that game as Deep Cut (r = 0.75, 85 points, purple `#9d7bff`). The next game rolls again. The pick is host-only (`ST.h.krillion`) and is not part of the room state. Nobody outside the pool is ranked above 4.33, so only the chosen name can show gold or score 100. Game over still shows only the winner, rounds survived, and unlocks.

## Status

Verified with real browsers over the live MQTT relay:
- Host and join by code and by invite link
- The lobby, and the host's settings
- Live typing preview
- Pass on a correct answer, repeat rejected, unknown name rejected, typo matching
- Rarity tiers and bar fill (+12 common, +45 legendary)
- A pop costs a heart, the next round starts, and the game reaches game over (2 players)

Not fully verified:
- With 4 players, the automatic move from the pop screen to the next round. An automated test timed out there, and it may have been a test-harness problem. Check this with 3+ real phones.
- iOS Safari keyboard behavior on real devices.

Ideas if wanted:
- A pass-and-play mode on one phone
- Showing a running score or round history at game over

## Rules for agents working on this
- **Accepted names show in their tier color** (Josh asked for this on 2026-12-16). Never show tier names, point values, or lists of unsaid rare names. The colors are `TIER_COLORS` in `game.js`: Plankton #8fa3c4, Schooler #4de3ff, Rare #ff5252, Deep Cut #9d7bff, One in a Krillion #ffd166. They come from krillion.io's CSS. Points are 10/30/60/85/100.
- The game is called **Marauder Madness** (the school mascot is the Marauders). The repo is `marauder-madness` (renamed from `yearbook-puffer` on 2026-12-16).
- Keep the current puffer art (now wearing a pirate hat and eyepatch) and the visual style. Josh likes it.
- Don't add autocomplete for names.
- Don't remove `relay.js` encryption, and keep the room protocol compatible.
- Test on a phone-sized viewport (about 390×844).

## Layout testing
Open the page with `?debug` to get `window.__mm = { ST, draw, fillFor, tierOf, rankRarity, people, findMatch, startGame }`. You can then inject a fake game state, for example 10 players with long names, and check for overlaps without needing real phones. `fillFor(rankRarity(n) / 100)` is the bar fill for a 1–5 rank (or an average).

## Josh's decisions (2026-12-16)
- Heart speed stays at **600 points per heart** (Krillion). Don't change it.
- Typical game size is **6–10 players** (max 10). The layout is tested for 10 on small phones.
- The game-over screen shows **only the winner**, rounds survived, and unlocks. No per-player stats.
- The real 313-name roster is in `data.js`. Each game rolls one One in a Krillion from the names scored 5. See "Roster" above.

## Josh's decisions (2026-12-17, v1.5)
- **Never show points immediately.** In Daily Dive, points appear only at the end of the descent: a ship ⛵ sinks through the 5 tier bands, stops at the answer's band, the name's tier color pops in, then "+N m" shows. The depth counter updates only on landing. In Puffer Party, never show points at all: only the tier color (name and a ring glow on the scorer's bar ring) and the bar.
- **Dive 7 is no longer "any student".** That let people just memorize the rarest names. All 7 dives are filtered prompts, each with exactly one gold name. The storage key was bumped to `yp-daily-v2`, which reset everyone's saved dive.
- **Share text** is numbered (#1 = 2026-12-17) and ends with a link that opens today's dive (`…/#daily`). On phones the Share button opens the native share sheet.
- **(v1.6) No auto-advance in Daily Dive.** After each answer (or a timeout) the player taps **Next dive** (or **See results** after dive 7). The next prompt's 20s timer starts only on that tap.
- **Cache busting:** `index.html` loads `style.css`, `data.js`, `relay.js` and `game.js` with `?v=X.Y`. Whenever you bump `APP_VERSION`, bump these to match, or phones keep running the old files.
- **(v1.8) 700 is NOT guaranteed, on purpose.** Josh decided: the gold is always the rarest person who fits that prompt, and names can't repeat, so if one person is gold on two prompts the day's max is 685. That's fine: the top rank (648+) is still reachable, and choosing where to spend a rare name is part of the strategy. v1.7's "unique gold per day" was reverted because it made the gold not the rarest fit.
- **(v1.9) Daily Dive end screen shows everything.** Each row shows the player's answer with its tier name and points. Tapping a row drops down every answer for that prompt, grouped by tier (name, points, count) with the player's pick filled in. Josh doesn't mind spoilers. Tier names are allowed here; Puffer Party still shows colors only, never tier names or points. The share text stays name-free.
- **(v2.0) Past dives, how-to, best possible.** The end screen has a "Play a past dive…" picker covering every day from Dive #1 (2026-12-17) to yesterday, marked ✓ with the score if done. Results save per date like today's. `openDaily(date)` opens a past day, and `DIVE.archive` swaps the countdown for "Back to today's dive". The first time a player opens Daily Dive, a how-to card appears (`yp-dive-howto`), and the timer waits for "Got it". The end screen also shows "Best possible today: X m" (`bestPossible`: a small search over each prompt's top 4 answers, with no repeats).
- **(v2.1) Puffer Party category questions.** Rounds reuse Daily Dive's letter and trait prompts, filtered so each pick still has a healthy remaining pool. Answers must match the name matcher **and** the active prompt. Category rounds use the same per-prompt normalized rarity tiers as Daily Dive. The host broadcasts `g.cat` (`t`, `id`, `left`, `mode`) so every phone shows the same prompt and remaining count. If a category runs out of unused names, the round opens to anyone still unused. The live game screen is locked to `100dvh` with no page scroll. Daily Dive itself is unchanged.
- **(v2.2) Center name pop-up.** After a correct Puffer Party answer, the accepted yearbook name pops in the middle of the puffer in its tier color. The overlay ignores pointer events so prefire typing and Pass stay usable.
- **(v2.6) UI polish.** Hover lift (mouse) and press squish (touch) on every button, a bounce when you pick a marauder, and a shake plus "unlocks at N wins" toast when you tap a locked one (locked chips use `aria-disabled`, not `disabled`, so the tap registers). Toasts take an optional kind: `toast(msg, 'bad' | 'ok' | 'info')`; without one it guesses from the wording. "How to play" on the home screen and a **?** in the lobby open a rules sheet (the list lives in `<template id="rules-tpl">`). Invite links without a saved name open a join sheet, and joining shows a "Boarding ABCD…" card until the lobby loads (Cancel calls `leave()`). Sheets use their own `#sheet` overlay (`openSheet` / `closeSheet`) so game redraws never close them; don't put rules or join UI in `#overlay`. Passing adds a whoosh ring and a catch bounce on the new holder (`ST.catchFx`). A pop shakes the arena and flashes the screen (harder if it was you). Game over shows the winner's marauder with a crown and a burst of loot. On mouse/trackpad, `.big` buttons lean toward the cursor (magnetic, ported from Starting Five's `js/ui-motion.js`). No rules, protocol, or data changes.
