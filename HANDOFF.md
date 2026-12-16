# Handoff: Marauder Madness

Read this file first. It explains what the game is, how the code is laid out, what is finished, and what to do next.

**Live site:** https://joshuam0y.github.io/yearbook-puffer/ (GitHub Pages, deploys from `main`, root folder)
**Repo:** https://github.com/joshuam0y/yearbook-puffer

## What the game is

An online hot-potato party game played with names from Josh's yearbook. Everyone plays on their own phone.

- The host taps **Host a room** and gets a 4-letter code. Friends enter the code, or open the invite link `…/#CODE`.
- There is a single prompt every round: **"Name someone in the yearbook."** There are no superlative categories (Josh decided this).
- Whoever holds the puffer types a classmate's name. A valid answer passes the puffer to the next player around the circle.
- The fuse is hidden, random, and shared by the whole room: Short is 8–20s, Normal 10–30s, Long 20–45s. When the puffer reaches you, the fuse is bumped up to at least 8 seconds if less is left.
- If the puffer pops while you hold it, you lose a heart. Everyone starts with 2 (the host can pick 1–3).
- **Rarer person = more bar fill.** The most well-known person gives +12 and the rarest gives +45. A full bar (100) earns a heart.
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
- Events like correct answers, misses, and pops are counters (`g.bonus.n`, `g.miss.n`, `g.pop.n`). Each phone plays its effects when a counter goes up.

## data.js format

Every person goes in one of 6 secret rarity tiers, ordered most common → rarest:

| Tier | Bar fill |
|---|---|
| Plankton | +12 |
| Too Clever | +19 |
| Schooler | +25 |
| Rare | +32 |
| Deep Cut | +38 |
| One in a Krillion | +45 |

```js
window.YEARBOOK = {
  sample: false,
  tiers: {
    "Plankton": ["Name", "Name"],
    "Too Clever": [...], "Schooler": [...], "Rare": [...], "Deep Cut": [...], "One in a Krillion": [...]
  }
};
```
The tier names are set in `TIERS` in `game.js`. Spelling there must match `data.js`, ignoring case. (Older formats still work: a plain `people` list ordered most common → rarest, or `{ name, rarity: 0-100 }` entries.)

## NEXT STEP: load the real names (waiting on Josh)

Josh will provide the full yearbook name list. Josh and 2 friends will each rank how well-known every person is.

1. Josh and 2 friends each put every person into a tier (Plankton=0, Too Clever=1, Schooler=2, Rare=3, Deep Cut=4, One in a Krillion=5). Average the three numbers per person, round to the nearest tier, and flag anyone the three disagree on by 2 or more tiers.
2. **Show Josh the combined tiers, including the flagged disagreements, and get approval before committing.**
3. Write the result into `data.js` under `tiers`, and set `sample: false`.
4. Commit and push to `main`. GitHub Pages redeploys in about a minute.

**Names:** use full names. Josh decided this on 2026-12-16, knowing the repo is public.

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
- **Never show a name's rarity to players.** No tier labels, point values, rarity colors, or lists of rare names. Rarity stays on the host, and only the hearts bar moving shows anything.
- The game is called **Marauder Madness** (the school mascot is the Marauders). The repo and URL stay `yearbook-puffer` so shared links keep working.
- Keep the current puffer art (now wearing a pirate hat and eyepatch) and the visual style. Josh likes it.
- Don't add autocomplete for names.
- Don't remove `relay.js` encryption, and keep the room protocol compatible.
- Test on a phone-sized viewport (about 390×844).
