// Marauder Madness: online hot-potato with yearbook categories.
// Room protocol modeled on Starting Five's Hot Shot: the host's phone runs the game and keeps the
// hidden fuse to itself; other phones send answers and get the game state back over relay.js.
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const DATA = window.YEARBOOK || { people: [], categories: {} };

  const NS = 'ybpf';
  const CODE_CH = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  const MAXP = 10;
  const FUSE = { short: [8, 20], normal: [10, 30], long: [20, 45] };
  const FLOOR = 8000;        // the puffer always reaches you with at least this much fuse
  const POP_PAUSE = 5000;    // how long the "POP!" screen shows before the next round
  // Krillion-style scaling (best available info, see HANDOFF.md): 600 points per heart, max 5 hearts
  const BAR_MAX = 600;
  const HEART_CAP = 5;
  // The only build label. Bump this string (and nothing else) when shipping a build. See HANDOFF.md.
  const APP_VERSION = 'v1.1';
  const SPIN_MS = 2500;   // wheel spin, kept inside 2.2–2.8s
  const SPIN_HOLD = 600;  // hold on the landed slice before the fuse starts
  // Tier colors (from krillion.io), most common → rarest: Plankton, Schooler, Rare, Deep Cut, One in a Krillion
  const TIER_COLORS = ['#8fa3c4', '#4de3ff', '#ff5252', '#9d7bff', '#ffd166'];
  const tierOf = (r) => Math.max(0, Math.min(TIER_COLORS.length - 1, Math.round(r * (TIER_COLORS.length - 1))));
  const tc = (t) => TIER_COLORS[t] || TIER_COLORS[0];

  // ───────── characters: unlocked by wins (saved on each phone). Cosmetic only. ─────────
  const CHARS = [
    { id: 'deckhand', name: 'Deckhand', icon: '🧽', wins: 0 },
    { id: 'monkey', name: 'Powder Monkey', icon: '🐒', wins: 5 },
    { id: 'lookout', name: 'Lookout', icon: '🔭', wins: 10 },
    { id: 'navigator', name: 'Navigator', icon: '🧭', wins: 20 },
    { id: 'gunner', name: 'Master Gunner', icon: '💣', wins: 35 },
    { id: 'mate', name: 'First Mate', icon: '🦜', wins: 50 },
    { id: 'captain', name: 'Captain', icon: '🏴‍☠️', wins: 75 },
    { id: 'kraken', name: 'The Kraken', icon: '🐙', wins: 100 },
  ];
  const charIdx = (id) => Math.max(0, CHARS.findIndex((c) => c.id === id));
  const charOf = (id) => CHARS[charIdx(id)];
  const validChar = (id) => (CHARS.some((c) => c.id === id) ? id : CHARS[0].id);

  // ───────── helpers ─────────
  const norm = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const newCode = () => Array.from({ length: 4 }, () => CODE_CH[Math.floor(Math.random() * CODE_CH.length)]).join('');
  const newTok = () => Math.random().toString(36).slice(2) + Date.now().toString(36);
  const hueFor = (i) => (i * 47 + 190) % 360;
  const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const ls = {
    get: (k) => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
    set: (k, v) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  // Same cleanup as the home-screen name: trim, cap at 16, and treat whitespace-only as empty.
  const cleanName = (raw) => String(raw ?? '').trim().slice(0, 16);

  function lev(a, b) {
    const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[n];
  }

  // ───────── data ─────────
  // one pool: everyone in the yearbook, ordered most well-known → rarest
  const PROMPT = 'Name someone in the yearbook';
  // rarity tiers, most common → rarest (never shown to players). Rank 1 is Plankton, rank 5 is One in a Krillion.
  const TIERS = ['Plankton', 'Schooler', 'Rare', 'Deep Cut', 'One in a Krillion'];
  const tierRarity = (t) => { const i = TIERS.findIndex((x) => norm(x) === norm(t)); return i < 0 ? null : i / (TIERS.length - 1); };
  // 1–5 rankings (5 = rarest), one number or several averaged. 1 → rarity 0, 5 → rarity 100.
  function rankValue(v) {
    const arr = (Array.isArray(v) ? v : [v]).map(Number).filter((x) => !isNaN(x));
    return arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 1;
  }
  function rankRarity(v) {
    const clamped = Math.max(1, Math.min(TIERS.length, rankValue(v)));
    return ((clamped - 1) / (TIERS.length - 1)) * 100;
  }
  const people = (() => {
    let list = DATA.people || [];
    // data.js can group names by tier instead: tiers: { "Plankton": [...], "Deep Cut": [...] }
    if (DATA.tiers) list = Object.entries(DATA.tiers).flatMap(([t, names]) => names.map((nm) => ({ name: nm, tier: t })));
    // or raw 1-5 rankings (5 = rarest), one number or several (averaged): ranks: { "Name": [3, 4, 2] }
    // A rank of 5 marks the One in a Krillion pool. Each game keeps just one of them there.
    if (DATA.ranks) list = Object.entries(DATA.ranks).map(([nm, v]) => ({ name: nm, rarity: rankRarity(v), krillion: rankValue(v) >= 5 }));
    const n = list.length, seen = new Set(), out = [];
    list.forEach((e, i) => {
      const o = typeof e === 'string' ? { name: e } : e;
      const key = norm(o.name); if (!key || seen.has(key)) return; seen.add(key);
      const tr = o.tier != null ? tierRarity(o.tier) : null;
      const r = o.rarity != null ? Math.max(0, Math.min(100, Number(o.rarity))) / 100 : tr != null ? tr : (n === 1 ? 0.5 : i / (n - 1));
      const krillion = !!o.krillion || (o.tier != null && norm(String(o.tier)) === norm(TIERS[TIERS.length - 1]));
      out.push({ name: o.name, key, rarity: r, krillion });
    });
    return out;
  })();
  const categories = people.length ? [{ name: PROMPT, answers: people }] : [];

  function tier(r) {
    if (r < 0.25) return { label: 'Common', cls: 't-common' };
    if (r < 0.5) return { label: 'Uncommon', cls: 't-uncommon' };
    if (r < 0.8) return { label: 'Rare', cls: 't-rare' };
    return { label: 'Legendary', cls: 't-legend' };
  }
  // points per rank 1–5 (Plankton, Schooler, Rare, Deep Cut, One in a Krillion). EDIT HERE to change the scaling.
  const FILL = [10, 30, 60, 85, 100];
  const fillFor = (r) => { const x = Math.max(0, Math.min(1, r)) * (FILL.length - 1), i = Math.min(Math.floor(x), FILL.length - 2); return Math.round(FILL[i] + (FILL[i + 1] - FILL[i]) * (x - i)); };

  // A query matches a name when its words are a contiguous run of that name's words
  // ("De Oliveira", "Tonomura-MacDonald", "Par Vicente"). Hyphens and apostrophes count as spaces.
  const spans = (q, pool) => {
    const qt = q.split(' ');
    return pool.filter((p) => {
      const t = p.key.split(' ');
      for (let i = 0; i <= t.length - qt.length; i++) {
        if (qt.every((w, k) => t[i + k] === w)) return true;
      }
      return false;
    });
  };
  function findMatch(input, pool) {
    const q = norm(input); if (!q) return null;
    let hit = pool.filter((p) => p.key === q);
    if (hit.length === 1) return hit[0];
    if (hit.length > 1) return { ambiguous: true };
    if (!q.includes(' ')) {
      hit = pool.filter((p) => p.key.split(' ')[0] === q);
      if (hit.length === 1) return hit[0];
      if (hit.length > 1) return { ambiguous: true };
    }
    hit = spans(q, pool);
    if (hit.length === 1) return hit[0];
    if (hit.length > 1) return { ambiguous: true };
    if (!q.includes(' ') && q.length >= 4) {
      const close = pool.filter((p) => lev(q, p.key.split(' ')[0]) <= 1);
      if (close.length === 1) return close[0];
    }
    const tol = Math.max(1, Math.floor(q.length / 6));
    let best = null, bestD = Infinity, tie = false;
    for (const p of pool) { const d = lev(q, p.key); if (d < bestD) { best = p; bestD = d; tie = false; } else if (d === bestD) tie = true; }
    return best && bestD <= tol && !tie ? best : null;
  }

  // ───────── sound + haptics ─────────
  let actx = null, muted = !!ls.get('yp-muted');
  function ctx() {
    if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch { actx = null; } }
    if (actx && actx.state === 'suspended') actx.resume();
    return actx;
  }
  function tone(freq, dur, { type = 'sine', vol = 0.12, slide } = {}) {
    if (muted) return; const a = ctx(); if (!a) return;
    const o = a.createOscillator(), g = a.createGain(), t = a.currentTime;
    o.type = type; o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(slide, t + dur);
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol = 0.4) {
    if (muted) return; const a = ctx(); if (!a) return;
    const buf = a.createBuffer(1, Math.floor(a.sampleRate * dur), a.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2.5);
    const s = a.createBufferSource(), g = a.createGain(), f = a.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 1800; s.buffer = buf; g.gain.value = vol;
    s.connect(f).connect(g).connect(a.destination); s.start();
  }
  const buzz = (p) => { try { if (navigator.vibrate) navigator.vibrate(p); } catch { /* ignore */ } };
  const sfx = {
    tick: (p) => tone(520 + 380 * p, 0.05, { type: 'square', vol: 0.03 + 0.05 * p }),
    good: (r) => { tone(520 + 300 * r, 0.12, { type: 'triangle' }); setTimeout(() => tone(780 + 400 * r, 0.16, { type: 'triangle' }), 90); },
    bad: () => tone(180, 0.22, { type: 'sawtooth', vol: 0.08, slide: 110 }),
    yours: () => { tone(880, 0.08, { type: 'square', vol: 0.06 }); setTimeout(() => tone(1175, 0.1, { type: 'square', vol: 0.06 }), 80); },
    life: () => [660, 880, 1100, 1320].forEach((f, i) => setTimeout(() => tone(f, 0.14, { type: 'triangle', vol: 0.1 }), i * 80)),
    pop: () => { noise(0.6, 0.6); tone(220, 0.4, { vol: 0.2, slide: 40 }); },
    win: () => [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.25, { type: 'triangle', vol: 0.12 }), i * 140)),
    join: () => tone(660, 0.1, { type: 'triangle', vol: 0.08 }),
  };

  // keep the screen awake during a game
  let wake = null;
  async function keepAwake(on) {
    try {
      if (on && !wake && 'wakeLock' in navigator && document.visibilityState === 'visible') { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
      if (!on && wake) { await wake.release(); wake = null; }
    } catch { wake = null; }
  }

  // ───────── state ─────────
  // role: '' (no room), 'host' or 'guest'.  g: the shared game (host's copy is the truth).  h: host-only secrets.
  const ST = { char: null, role: '', code: '', net: null, g: null, h: {}, seat: -1, tok: '', toks: [], name: '', beat: 0, err: '', timer: 0, seen: null, typing: null, typAt: 0 };
  const isHost = () => ST.role === 'host';
  const mySeat = () => (isHost() ? 0 : ST.seat);

  // ───────── the relay ─────────
  const send = (obj) => { if (ST.net) ST.net.send(obj); };
  const broadcast = () => { if (isHost() && ST.g) send({ t: 'state', g: ST.g }); };
  function commit() {
    if (isHost()) { ls.set('yp-host', { code: ST.code, g: ST.g, toks: ST.toks, at: Date.now() }); broadcast(); }
    draw();
  }
  function connect(role, code) {
    closeNet();
    ST.role = role; ST.code = code; ST.err = ''; ST.beat = Date.now();
    ST.net = window.Relay.open({
      ns: NS, code, onMsg,
      onUp: () => { if (role === 'guest') hello(); else broadcast(); draw(); },
      onErr: (e) => { ST.err = e.message || 'The connection failed.'; draw(); },
    });
    startTimer();
  }
  function closeNet() { if (ST.net) ST.net.end(); ST.net = null; }
  const hello = () => send({ t: 'hello', name: ST.name, tok: ST.tok, char: ST.char, v: ST.g ? ST.g.v : 0 });

  function onMsg(m) {
    if (m.t === 'typ') { ST.typing = { seat: m.seat, x: String(m.x || '').slice(0, 40), k: m.k }; drawStatus(); return; }
    if (isHost()) {
      const g = ST.g; if (!g) return;
      if (m.t === 'hello' && typeof m.tok === 'string' && m.tok) {
        let i = ST.toks.indexOf(m.tok);
        if (i < 0 && g.phase === 'lobby' && g.pl.length < MAXP) {
          let nm = cleanName(m.name) || 'Player';
          if (g.pl.some((p) => p.name.toLowerCase() === nm.toLowerCase())) nm = nm.slice(0, 14) + ' 2';
          ST.toks.push(m.tok); g.pl.push({ name: nm, hue: hueFor(g.pl.length), char: validChar(m.char), ready: !!m.char }); g.v++; i = g.pl.length - 1;
          sfx.join();
          send({ t: 'seat', tok: m.tok, seat: i }); commit(); return;
        }
        send({ t: 'seat', tok: m.tok, seat: i }); // -1: game is on or room is full, so watch
        if (m.v !== g.v) broadcast();
      } else if (m.t === 'act' && m.a && typeof m.a === 'object') {
        const i = ST.toks.indexOf(m.tok); if (i < 0) return;
        if (m.a.a === 'answer') { const err = hostAnswer(i, String(m.a.text || '').slice(0, 40)); if (err) send({ t: 'err', tok: m.tok, m: err }); }
        else if (m.a.a === 'leave' && g.phase === 'lobby' && i > 0) drop(i);
        else if (m.a.a === 'char') setChar(i, m.a.c);
        else if (m.a.a === 'name') applyRename(i, m.a.n);
      }
    } else if (ST.role === 'guest') {
      if (m.t === 'state' && m.g) {
        if (ST.g && (m.g.ep || 0) < (ST.g.ep || 0)) return;
        ST.beat = Date.now(); ST.g = m.g; ST.err = ''; draw();
      } else if (m.t === 'beat') {
        ST.beat = Date.now(); if (ST.err && ST.g) { ST.err = ''; draw(); }
        if (!ST.g || m.v !== ST.g.v) hello();
      } else if (m.t === 'seat' && m.tok === ST.tok) {
        ST.seat = m.seat; ls.set('yp-guest', { code: ST.code, tok: ST.tok, at: Date.now() }); draw();
      } else if (m.t === 'err' && m.tok === ST.tok) toast(m.m);
      else if (m.t === 'bye') { ST.err = 'The host closed the room.'; draw(); }
    }
  }

  // ───────── the rules (host only) ─────────
  function newGame(name) {
    return {
      v: 1, ep: Date.now() % 1e9, phase: 'lobby',
      pl: [{ name, hue: hueFor(0), char: validChar(ST.char), ready: true }], game: 0,
      opts: { lives: ls.get('yp-lives') || 2, fuse: ls.get('yp-fuse') || 'normal' },
      turn: 0, round: 0, cat: null, used: [], heat: 0, pop: null, bonus: null, miss: null, winner: -1, cleared: 0,
    };
  }
  const alive = (g) => g.pl.filter((p) => !p.out);
  function nextAlive(g, i) {
    const n = g.pl.length;
    for (let k = 1; k <= n; k++) { const j = (i + k) % n; if (!g.pl[j].out) return j; }
    return i;
  }
  function nextCat() {
    const h = ST.h;
    if (!h.queue || !h.queue.length) {
      h.queue = shuffle(categories);
      if (h.queue.length > 1 && h.queue[0] === h.last) h.queue.push(h.queue.shift());
    }
    h.last = h.queue.shift();
    return h.last;
  }
  function setCat(c) {
    ST.h.cat = c; ST.h.usedKeys = new Set();
    ST.g.cat = { t: c.name, n: c.answers.length }; ST.g.used = [];
  }
  function newRound(now) {
    const g = ST.g, h = ST.h;
    g.round++; g.phase = 'play'; g.pop = null; g.heat = 0;
    setCat(nextCat());
    const [a, b] = FUSE[g.opts.fuse] || FUSE.normal;
    h.total = (a + Math.random() * (b - a)) * 1000; h.end = now + h.total;
    g.v++;
  }
  function startGame() {
    const g = ST.g;
    if (g.pl.length < 2) { toast('You need at least 2 players.'); return; }
    if (!categories.length) { toast('No names in data.js.'); return; }
    if (g.pl.some((p) => !p.ready)) { toast('Everyone has to pick a marauder first.'); return; }
    g.game = (g.game || 0) + 1;
    g.pl.forEach((p) => { p.lives = g.opts.lives; p.bar = 0; p.out = false; });
    g.round = 0; g.winner = -1; g.pop = null; g.heat = 0; g.cat = null; g.used = [];
    // There is no solo mode. Every real game (2+ players) spins for the opening seat.
    // The fuse is not armed here: hostTick calls newRound only after the wheel lands.
    g.turn = Math.floor(Math.random() * g.pl.length);
    const sliceDeg = 360 / g.pl.length;
    g.spin = { n: ((g.spin && g.spin.n) || 0) + 1, seat: g.turn, off: ((Math.random() - 0.5) * 16) / sliceDeg };
    g.phase = 'spin';
    ST.h = { queue: [], krillion: rollKrillion(), spinUntil: Date.now() + SPIN_MS + SPIN_HOLD };
    g.v++;
    commit();
  }
  function rollKrillion() {
    const pool = people.filter((p) => p.krillion);
    pool.forEach((p) => { p.rarity = 0.75; });
    if (!pool.length) return '';
    const pick = pool[Math.floor(Math.random() * pool.length)];
    pick.rarity = 1;
    return pick.key;
  }
  function hostAnswer(seat, text) {
    const g = ST.g, h = ST.h;
    if (!g || g.phase !== 'play') return 'Wait for the next round.';
    if (seat !== g.turn) return "It's not your turn.";
    text = text.trim(); if (!text) return '';
    const miss = (msg) => { g.miss = { n: (g.miss ? g.miss.n : 0) + 1, seat, text, msg }; g.v++; commit(); return ''; };
    const m = findMatch(text, h.cat.answers);
    if (m && m.ambiguous) return miss('More than one person by that name. Add a last name.');
    if (m) {
      if (h.usedKeys.has(m.key)) return miss(`${m.name} was already said!`);
      h.usedKeys.add(m.key); g.used.push({ n: m.name, t: tierOf(m.rarity) });
      const p = g.pl[seat], gain = fillFor(m.rarity);
      p.bar += gain; let life = false;
      if (p.bar >= BAR_MAX) { if (p.lives < HEART_CAP) { p.bar -= BAR_MAX; p.lives++; life = true; } else p.bar = BAR_MAX; }
      g.bonus = { n: (g.bonus ? g.bonus.n : 0) + 1, seat, name: m.name, life, t: tierOf(m.rarity) };
      g.turn = nextAlive(g, seat);
      const now = Date.now();
      if (h.end - now < FLOOR) h.end = now + FLOOR;
      if (h.usedKeys.size >= h.cat.answers.length) { setCat(nextCat()); g.cleared++; } // everyone named: start the list over
      g.v++; commit(); return '';
    }
    const pm = findMatch(text, people);
    return miss(pm && !pm.ambiguous ? `${pm.name} isn't on the list for this one.` : `"${text}" isn't in the yearbook.`);
  }
  function pop(now) {
    const g = ST.g, h = ST.h, victim = g.pl[g.turn];
    victim.lives = Math.max(0, victim.lives - 1);
    if (!victim.lives) victim.out = true;
    g.pop = {
      n: (g.pop ? g.pop.n : 0) + 1, at: g.round, seat: g.turn, name: victim.name, lives: victim.lives, out: !!victim.out,
      cat: g.cat.t,
    };
    g.pops = (g.pops || 0) + 1;
    g.phase = 'pop'; g.heat = 1; h.resume = now + POP_PAUSE;
    g.v++; commit();
  }
  function hostTick() {
    const g = ST.g, h = ST.h; if (!g || !isHost()) return;
    const now = Date.now();
    if (g.phase === 'spin') {
      if (now >= (h.spinUntil || 0)) { newRound(now); commit(); }
    } else if (g.phase === 'play' && h.end) {
      if (now >= h.end) { pop(now); return; }
      const heat = Math.floor(Math.max(0, Math.min(1, 1 - (h.end - now) / h.total)) * 20) / 20;
      if (heat !== g.heat) { g.heat = heat; g.v++; commit(); }
    } else if (g.phase === 'pop' && now >= (h.resume || 0)) {
      const left = alive(g);
      if (left.length <= 1) { g.pl.forEach((p) => { p.ready = false; }); g.phase = 'over'; g.winner = left.length ? g.pl.indexOf(left[0]) : -1; g.v++; commit(); return; }
      if (g.pl[g.turn].out) g.turn = nextAlive(g, g.turn);
      newRound(now); commit();
    }
    if (now - ST.beat > 3000) { ST.beat = now; send({ t: 'beat', v: g.v }); }
  }
  function startTimer() {
    clearInterval(ST.timer);
    ST.timer = setInterval(() => {
      if (isHost()) hostTick();
      else if (ST.role === 'guest' && Date.now() - ST.beat > 15000 && !ST.err) {
        ST.err = ST.g ? 'Lost the host. Still trying…' : `No answer from room ${ST.code} yet. Check the code, and that the host still has the room open. Still trying…`;
        draw(); hello();
      }
    }, 200);
  }
  function hostNew() {
    ST.tok = newTok(); ST.toks = [ST.tok]; ST.seat = 0; ST.h = {};
    ST.g = newGame(ST.name); ST.seen = null;
    connect('host', newCode());
    commit();
  }
  function drop(i) {
    const g = ST.g; g.pl.splice(i, 1); ST.toks.splice(i, 1);
    g.pl.forEach((p, k) => { p.hue = hueFor(k); });
    g.v++;
    ST.toks.forEach((t, k) => { if (k > 0) send({ t: 'seat', tok: t, seat: k }); });
    commit();
  }
  function setChar(i, c) {
    const g = ST.g; if (!g || !g.pl[i] || g.phase !== 'lobby') return;
    g.pl[i].char = validChar(c); g.pl[i].ready = true; g.v++; commit();
  }
  function rememberName(n) {
    ST.name = n; ls.set('yp-name', n);
    if (el.name && document.activeElement !== el.name) el.name.value = n;
  }
  // Host-only. Blank names are rejected. A clash gets the same " 2" suffix as a join.
  // Hearts, turn, and the fuse are left alone.
  function applyRename(i, raw) {
    const g = ST.g; if (!g || !g.pl[i]) return '';
    const base = cleanName(raw);
    const tell = (msg) => { if (i === 0) toast(msg); else if (ST.toks[i]) send({ t: 'err', tok: ST.toks[i], m: msg }); };
    if (!base) { tell('Type a name first.'); return ''; }
    const taken = (name) => g.pl.some((p, k) => k !== i && p.name.toLowerCase() === name.toLowerCase());
    let nm = base;
    if (taken(nm)) {
      nm = nm.slice(0, 14) + ' 2';
      if (taken(nm)) { tell('That name is taken.'); return ''; }
      tell(`That name was taken, so you're ${nm}.`);
    }
    if (g.pl[i].name === nm) return nm;
    g.pl[i].name = nm;
    if (g.pop && g.pop.seat === i) g.pop.name = nm;
    g.v++; commit();
    if (i === 0) rememberName(nm);
    return nm;
  }
  function rename(raw) {
    const n = cleanName(raw);
    if (!n) { toast('Type a name first.'); return false; }
    const i = mySeat();
    if (!ST.g || i < 0) { rememberName(n); if (el.name) el.name.value = n; draw(); return true; }
    if (isHost()) return !!applyRename(0, n);
    send({ t: 'act', tok: ST.tok, a: { a: 'name', n } });
    return true;
  }
  function myDisplayName() {
    const g = ST.g, i = mySeat();
    if (g && i >= 0 && g.pl[i]) return g.pl[i].name;
    return ST.name || cleanName(el.name && el.name.value);
  }
  function openNameEditor() {
    const cur = myDisplayName();
    showModal('name', `
      <h2>Your name</h2>
      <p class="modal-sub">Everyone in the room sees this.</p>
      <form id="name-edit-form" class="name-edit" autocomplete="off">
        <input id="name-edit" maxlength="16" autocomplete="off" autocapitalize="words" enterkeyhint="done" aria-label="Your name" value="${esc(cur)}">
        <button class="big" type="submit">Save</button>
      </form>
      <button class="ghost" id="name-cancel" type="button">Cancel</button>`);
    const input = $('#name-edit');
    input.focus(); input.select();
    $('#name-edit-form').addEventListener('submit', (e) => {
      e.preventDefault();
      if (rename(input.value)) closeNameEditor();
    });
    $('#name-cancel').addEventListener('click', closeNameEditor);
  }
  function closeNameEditor() { hideModal(); draw(); }
  function pickChar(id) {
    ST.char = validChar(id); ls.set('yp-char', ST.char);
    if (ST.g && ST.g.phase === 'lobby') { if (isHost()) setChar(0, ST.char); else send({ t: 'act', tok: ST.tok, a: { a: 'char', c: ST.char } }); }
    draw();
  }
  const wins = () => Number(ls.get('yp-wins')) || 0;
  function charGrid(box, sel) {
    const w = wins();
    box.innerHTML = CHARS.map((c, i) => {
      const locked = w < c.wins;
      return `<button type="button" class="char${c.id === sel ? ' on' : ''}${locked ? ' locked' : ''}" data-c="${c.id}"${locked ? ' disabled' : ''}>
        <span class="char-av fr${i}"><i>${locked ? '🔒' : c.icon}</i></span><b>${c.name}</b><small>${locked ? `${c.wins} wins` : c.id === sel ? 'Picked' : ''}</small></button>`;
    }).join('');
  }
  function winsLine() {
    const w = wins(), next = CHARS.find((c) => c.wins > w);
    return `🏆 ${w} win${w === 1 ? '' : 's'}${next ? ` · next unlock at ${next.wins}` : ' · all unlocked!'}`;
  }
  function act(a) {
    if (isHost()) { if (a.a === 'answer') { const err = hostAnswer(0, a.text); if (err) toast(err); } }
    else send({ t: 'act', tok: ST.tok, a });
  }
  function leave() {
    if (isHost()) { send({ t: 'bye' }); ls.set('yp-host', null); }
    if (ST.role === 'guest') { if (ST.g && ST.g.phase === 'lobby') send({ t: 'act', tok: ST.tok, a: { a: 'leave' } }); ls.set('yp-guest', null); }
    const net = ST.net; ST.net = null; setTimeout(() => { if (net) net.end(); }, 400);
    clearInterval(ST.timer);
    Object.assign(ST, { role: '', code: '', g: null, h: {}, seat: -1, err: '', seen: null, typing: null });
    feed.kind = ''; overSeen = '';
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    keepAwake(false); hideModal(); draw();
  }
  function join(code) {
    const c = String(code || '').toUpperCase().replace(/[^A-Z]/g, '');
    if (c.length !== 4) { toast('Room codes are 4 letters.'); return; }
    const nm = cleanName($('#name').value);
    if (!nm) { toast('Type your name first.'); $('#name').focus(); return; }
    $('#name').value = nm; rememberName(nm);
    const old = ls.get('yp-guest');
    ST.tok = old && old.code === c ? old.tok : newTok();
    ST.g = null; ST.seat = -1; ST.seen = null;
    ctx(); connect('guest', c); draw();
  }

  // ───────── drawing ─────────
  const el = {
    screens: { home: $('#home'), lobby: $('#lobby'), game: $('#game') },
    name: $('#name'), code: $('#code'), rejoin: $('#rejoin'), homeNet: $('#home-net'),
    lobbyCode: $('#lobby-code'), lobbyNet: $('#lobby-net'), lobbyCount: $('#lobby-count'), lobbyPlayers: $('#lobby-players'),
    lobbySettings: $('#lobby-settings'), lobbyOpts: $('#lobby-opts'), start: $('#start'), lobbyWait: $('#lobby-wait'),
    lives: $('#opt-lives'), fuse: $('#opt-fuse'),
    roomTag: $('#room-tag'), round: $('#round-label'), category: $('#category'), left: $('#left-count'),
    arena: $('#arena'), seats: $('#seats'), move: $('#puffer-move'), wrap: $('#puffer-wrap'), body: $('#body'), burst: $('#burst'),
    status: $('#status'), form: $('#answer-form'), answer: $('#answer'), feedback: $('#feedback'),
    used: $('#used'), gameNet: $('#game-net'), overlay: $('#overlay'), modal: $('#modal'), toast: $('#toast'), mute: $('#mute'),
  };

  let current = '';
  function show(name) {
    if (current === name) return;
    current = name;
    Object.entries(el.screens).forEach(([k, s]) => s.classList.toggle('active', k === name));
    window.scrollTo(0, 0);
  }

  function netLine() {
    if (!ST.role) return '';
    const up = ST.net && ST.net.up;
    if (ST.err) return `<span class="bad">${esc(ST.err)}</span>`;
    if (!up) return `Connecting to room ${esc(ST.code)}…`;
    return isHost() ? `<span class="ok">● Room ${esc(ST.code)} is open</span>` : `<span class="ok">● In room ${esc(ST.code)}</span>`;
  }

  function draw() {
    const g = ST.g;
    syncOwnName();
    if (!ST.role || !g) { drawHome(); show('home'); return; }
    if (g.phase === 'lobby') { drawLobby(g); show('lobby'); if (el.modal.dataset.kind !== 'name') hideModal(); return; }
    show('game'); drawGame(g);
  }
  function syncOwnName() {
    const g = ST.g, i = mySeat();
    if (!g || i < 0 || !g.pl[i]) return;
    const nm = g.pl[i].name;
    if (!nm || nm === ST.name) return;
    rememberName(nm);
  }
  function paintNameChip(btn) {
    if (!btn) return;
    const n = myDisplayName();
    const span = btn.querySelector('span');
    if (span) span.textContent = n || 'Name';
    btn.title = n ? `Change name (${n})` : 'Change name';
  }

  function drawHome() {
    charGrid($('#char-grid'), ST.char); $('#wins-label').textContent = winsLine();
    el.homeNet.innerHTML = ST.role ? netLine() : '';
    const savedHost = ls.get('yp-host'), savedGuest = ls.get('yp-guest');
    const fresh = (s) => s && Date.now() - (s.at || 0) < 3 * 3600 * 1000;
    if (!ST.role && fresh(savedHost) && savedHost.g) { el.rejoin.textContent = `Reopen your room ${savedHost.code}`; el.rejoin.dataset.kind = 'host'; el.rejoin.classList.remove('hidden'); }
    else if (!ST.role && fresh(savedGuest)) { el.rejoin.textContent = `Rejoin room ${savedGuest.code}`; el.rejoin.dataset.kind = 'guest'; el.rejoin.classList.remove('hidden'); }
    else el.rejoin.classList.add('hidden');
  }

  function drawLobby(g) {
    const meP = g.pl[mySeat()], needPick = !!meP && !meP.ready;
    $('#lobby-pick').classList.toggle('hidden', !needPick);
    if (needPick) { charGrid($('#lobby-grid'), null); $('#lobby-wins').textContent = winsLine(); }
    el.lobbyCode.textContent = ST.code;
    el.lobbyNet.innerHTML = netLine();
    paintNameChip($('#lobby-name'));
    el.lobbyCount.textContent = `Players ${g.pl.length} of ${MAXP}`;
    const me = mySeat();
    el.lobbyPlayers.innerHTML = g.pl.map((p, i) => `
      <li style="--h:${p.hue}">
        <span class="av-sm fr${charIdx(p.char)}">${charOf(p.char).icon}</span>
        ${i === me ? `<button type="button" class="name-hit" data-rename aria-label="Change your name">${esc(p.name)} ✎</button>` : `<b>${esc(p.name)}</b>`}
        ${p.ready ? '' : '<small class="picking">PICKING…</small>'}${i === 0 ? '<small>HOST</small>' : ''}${i === me ? '<small class="you">YOU</small>' : ''}
        ${isHost() && i > 0 ? `<button class="remove" data-kick="${i}" aria-label="Remove ${esc(p.name)}">✕</button>` : ''}
      </li>`).join('');
    el.lobbySettings.classList.toggle('hidden', !isHost());
    el.lives.value = String(g.opts.lives); el.fuse.value = g.opts.fuse; if (el.lives._sync) { el.lives._sync(); el.fuse._sync(); }
    el.lobbyOpts.textContent = isHost() ? '' : `${g.opts.lives} heart${g.opts.lives === 1 ? '' : 's'} each · ${g.opts.fuse} fuse`;
    el.start.classList.toggle('hidden', !isHost());
    const notReady = g.pl.filter((p) => !p.ready).length;
    el.start.disabled = g.pl.length < 2 || notReady > 0;
    el.start.textContent = g.pl.length < 2 ? 'Waiting for players…' : notReady ? `Waiting for ${notReady} to pick a marauder…` : `Start game (${g.pl.length} players)`;
    el.lobbyWait.classList.toggle('hidden', isHost());
    el.lobbyWait.textContent = mySeat() < 0 ? 'The room is full or a game is on. You can watch.' : 'Waiting for the host to start…';
  }

  const hearts = (n) => (n > 0 ? '❤️'.repeat(Math.min(n, 5)) + (n > 5 ? `+${n - 5}` : '') : '');

  let feed = { kind: '' };
  let overSeen = '';
  function drawGame(g) {
    const me = mySeat();
    const seen = ST.seen || (ST.seen = { pop: g.pop ? g.pop.n : 0, bonus: g.bonus ? g.bonus.n : 0, miss: g.miss ? g.miss.n : 0, turnKey: '', cat: '', game: 0 });
    keepAwake(g.phase !== 'over');
    if (seen.game !== g.game) {
      if (seen.game) { el.answer.value = ''; el.feedback.innerHTML = ''; feed.kind = ''; }
      seen.game = g.game;
    }
    el.roomTag.textContent = `Room ${ST.code} · ${alive(g).length} left`;
    paintNameChip($('#game-name'));
    el.round.textContent = g.phase === 'spin' ? 'First turn' : `Round ${g.round}`;
    const catKey = g.round + ':' + (g.cat ? g.cat.t : '');
    if (g.cat) {
      if (seen.cat !== catKey) {
        el.category.textContent = g.cat.t;
        el.category.classList.remove('flash'); void el.category.offsetWidth; el.category.classList.add('flash');
        seen.cat = catKey;
      }
      el.left.textContent = `${g.used.length} said · no repeats this round`;
    } else if (g.phase === 'spin') {
      el.category.textContent = 'Who goes first?';
      el.left.textContent = '';
    }

    drawSeats(g, me);

    el.used.innerHTML = (g.used || []).map((a) => `<span class="chip" style="background:${tc(a.t)}">${esc(a.n)}</span>`).join('');
    el.gameNet.innerHTML = netLine();

    // Prefire: the box stays editable on other people's turns. The draft is never wiped
    // when the turn changes. Pass stays disabled until it's actually your turn, and there
    // is no suggestion list (autocomplete would make the game too easy).
    const meP = me >= 0 ? g.pl[me] : null;
    const inHand = !!meP && !meP.out;
    const playing = g.phase === 'play' || g.phase === 'pop';
    const mine = g.phase === 'play' && g.turn === me && inHand;
    el.form.classList.toggle('hidden', !(playing && inHand));
    el.form.classList.toggle('prefire', playing && inHand && !mine);
    const passBtn = el.form.querySelector('button');
    if (passBtn) passBtn.disabled = !mine;
    el.answer.disabled = false;
    el.answer.readOnly = false;
    el.answer.placeholder = mine ? 'Name a classmate…' : 'Prefire ready — waits for your turn';
    el.answer.enterKeyHint = mine ? 'send' : 'done';
    el.arena.classList.toggle('mine', mine);
    const turnKey = g.round + ':' + g.turn + ':' + (g.used ? g.used.length : 0) + ':' + g.cleared + ':' + g.phase;
    if (seen.turnKey !== turnKey) {
      if (mine) {
        setTimeout(() => { if (el.modal.dataset.kind !== 'name' && g.phase === 'play' && g.turn === mySeat()) el.answer.focus({ preventScroll: true }); }, 40);
        if (seen.turnKey && el.answer.value) send({ t: 'typ', seat: me, x: el.answer.value.slice(0, 40), k: g.round + ':' + g.turn + ':' + g.used.length });
        if (seen.turnKey) { sfx.yours(); buzz(60); }
      }
      seen.turnKey = turnKey; ST.typing = null;
    }
    drawStatus();

    // events. The feed is repainted from the seat's current name so a rename updates it.
    let feedFresh = false;
    if (g.bonus && g.bonus.n > seen.bonus) {
      seen.bonus = g.bonus.n; const b = g.bonus;
      if (b.life) sfx.life(); else sfx.good(0.5);
      bonusFx(b, b.seat === me);
      passFx();
      feed = { kind: 'bonus' }; feedFresh = true;
    }
    if (g.miss && g.miss.n > seen.miss) {
      seen.miss = g.miss.n; const m = g.miss;
      if (m.seat === me) { sfx.bad(); shake(); buzz(40); }
      feed = { kind: 'miss' }; feedFresh = true;
    }
    renderFeed(g, me, feedFresh);
    if (g.pop && g.pop.n > seen.pop) { seen.pop = g.pop.n; popFx(g.pop, me); }

    const kind = el.modal.dataset.kind || '';
    const naming = kind === 'name' || kind === 'confirm';
    if (g.phase === 'play') { el.wrap.classList.remove('popped'); if (!el.overlay.classList.contains('hidden') && !naming) hideModal(); }
    if (g.phase === 'spin' && !naming) showSpin(g);
    if (g.phase === 'pop' && g.pop && !naming) showPop(g.pop, me);
    if (g.phase === 'over' && kind !== 'name') showOver(g, me);
  }
  function renderFeed(g, me, fresh) {
    if (!feed.kind) return;
    let html = '';
    if (feed.kind === 'bonus' && g.bonus && g.pl[g.bonus.seat]) {
      const b = g.bonus;
      const who = b.seat === me ? 'You' : esc(g.pl[b.seat].name);
      html = `${who}: <b class="tname" style="color:${tc(b.t)}">${esc(b.name)}</b> ✓${b.life ? ' <span class="pill t-life">+1 ❤️</span>' : ''}`;
    } else if (feed.kind === 'miss' && g.miss && g.pl[g.miss.seat]) {
      const m = g.miss;
      html = m.seat === me
        ? `<span class="bad">${esc(m.msg)}</span>`
        : `<span class="muted">${esc(g.pl[m.seat].name)} tried "${esc(m.text)}" ✕</span>`;
    }
    if (!html) return;
    if (fresh) say(html);
    else if (el.feedback.dataset.src !== html) { el.feedback.dataset.src = html; el.feedback.innerHTML = html; }
  }

  function seatPos(i, n, me) {
    const ang = Math.PI / 2 + ((i - (me < 0 ? 0 : me)) * 2 * Math.PI) / n;
    return { x: Math.cos(ang), y: Math.sin(ang) };
  }

  function drawSeats(g, me) {
    const n = g.pl.length;
    el.seats.style.setProperty('--sz', n <= 6 ? 1 : n <= 8 ? 0.88 : 0.78);
    el.seats.innerHTML = g.pl.map((p, i) => {
      const { x, y } = seatPos(i, n, me);
      const hot = (g.phase === 'play' || g.phase === 'pop') && i === g.turn;
      return `<div class="seat${hot ? ' hot' : ''}${p.out ? ' out' : ''}${i === me ? ' me' : ''}" style="left:${50 + x * 39}%;top:${50 + y * 37}%;--h:${p.hue};--bar:${Math.min(100, ((p.bar || 0) / BAR_MAX) * 100)}%">
        <div class="av"><span class="fr${charIdx(p.char)}">${p.out ? '💀' : charOf(p.char).icon}</span>${p.out ? '' : `<em class="hb">❤${p.lives}</em>`}</div>
        <div class="sname">${i === me ? `<button type="button" class="name-hit" data-rename aria-label="Change your name">${esc(p.name)}</button>` : esc(p.name)}</div>
      </div>`;
    }).join('');
    // the puffer drifts toward whoever holds it
    const { x, y } = seatPos(g.turn, n, me);
    const r = el.arena.clientWidth * 0.08;
    el.move.style.transform = `translate(${(x * r).toFixed(1)}px, ${(y * r).toFixed(1)}px)`;
  }

  function drawStatus() {
    const g = ST.g; if (!g || current !== 'game') return;
    const me = mySeat();
    if (g.phase === 'over') { el.status.innerHTML = ''; return; }
    if (g.phase === 'spin') { el.status.innerHTML = '<span class="big-status">Spinning for first turn…</span>'; return; }
    if (g.phase === 'pop') { el.status.innerHTML = '<span class="big-status">💥 KABOOM!</span>'; return; }
    const holder = g.pl[g.turn];
    if (g.turn === me) { el.status.innerHTML = '<span class="big-status you">Your turn! Name someone</span>'; return; }
    const k = g.round + ':' + g.turn + ':' + g.used.length;
    const ty = ST.typing && ST.typing.seat === g.turn && ST.typing.k === k ? ST.typing.x : '';
    const tail = me >= 0 && g.pl[me] && g.pl[me].out ? '<small>You are out. Watch the rest.</small>' : me < 0 ? '<small>Watching</small>' : '';
    el.status.innerHTML = `<span class="big-status" style="--h:${holder.hue}"><b>${esc(holder.name)}</b> has the puffer</span>
      <span class="typing">${ty ? esc(ty) + '<i>|</i>' : '<em>thinking…</em>'}</span>${tail}`;
  }

  function say(html) {
    el.feedback.dataset.src = html;
    el.feedback.innerHTML = html;
    el.feedback.classList.remove('in'); void el.feedback.offsetWidth; el.feedback.classList.add('in');
  }
  function shake() { el.form.classList.remove('shake'); void el.form.offsetWidth; el.form.classList.add('shake'); }
  function passFx() { el.wrap.classList.remove('passed'); void el.wrap.offsetWidth; el.wrap.classList.add('passed'); }
  function bonusFx(b, mine) {
    if (!b.life) return; // rarity stays secret: only an earned heart gets a callout
    $$('.bonus-float').forEach((x) => x.remove());
    const d = document.createElement('div');
    d.className = 'bonus-float';
    d.innerHTML = '<b>+1 ❤️</b>';
    el.arena.appendChild(d); setTimeout(() => d.remove(), 1500);
    if (mine) buzz([40, 40, 80]);
  }

  function popFx(p, me) {
    el.wrap.classList.add('popped');
    el.burst.innerHTML = Array.from({ length: 22 }, (_, i) => {
      const a = (i / 22) * Math.PI * 2, d = 90 + Math.random() * 80;
      return `<i style="--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d}px;--d:${Math.random() * 0.12}s"></i>`;
    }).join('');
    sfx.pop(); buzz(p.seat === me ? [150, 60, 250] : 80);
  }

  function popLine(p, me) {
    const g = ST.g;
    const live = g && g.pl[p.seat] ? g.pl[p.seat].name : p.name;
    const who = p.seat === me ? 'You' : live;
    return `${who} ${p.out ? (p.seat === me ? 'are out!' : 'is out!') : `lose${p.seat === me ? '' : 's'} a heart`}`;
  }
  function showPop(p, me) {
    const kind = 'pop' + p.n;
    const line = popLine(p, me);
    if (el.modal.dataset.kind === kind) {
      const big = el.modal.querySelector('.modal-big');
      if (big && big.textContent !== line) big.textContent = line;
      return;
    }
    const who = p.seat === me ? 'You' : esc(ST.g && ST.g.pl[p.seat] ? ST.g.pl[p.seat].name : p.name);
    showModal(kind, `
      <div class="modal-emoji">💥</div>
      <h2>KABOOM!</h2>
      <p class="modal-big">${who} ${p.out ? (p.seat === me ? 'are out!' : 'is out!') : `lose${p.seat === me ? '' : 's'} a heart`}</p>
      <div class="countdown"><i></i></div>
      <p class="modal-sub small">Next round starting…</p>`, true);
  }

  function winnerTitle(g, me) {
    const w = g.winner >= 0 ? g.pl[g.winner] : null;
    if (!w) return 'Game over';
    return g.winner === me ? 'Last marauder standing!' : `${w.name} wins the loot!`;
  }
  function showOver(g, me) {
    const key = 'over:' + (g.ep || 0) + ':' + (g.game || 0) + ':' + g.winner;
    if (el.modal.dataset.kind === 'name') return;
    const title = winnerTitle(g, me);
    if (el.modal.dataset.kind === key) {
      const h = el.modal.querySelector('h2');
      if (h && h.textContent !== title) h.textContent = title;
      return;
    }
    const first = overSeen !== key;
    overSeen = key;
    keepAwake(false);
    let unlock = '';
    if (g.winner === me && me >= 0) {
      const gameKey = `${ST.code}:${g.ep}:${g.game}`, counted = ls.get('yp-counted') || [];
      if (first && !counted.includes(gameKey)) {
        const before = wins(), after = before + 1;
        ls.set('yp-wins', after); ls.set('yp-counted', counted.concat(gameKey).slice(-30));
      }
      if ((ls.get('yp-counted') || []).includes(gameKey)) {
        const c = CHARS.find((x) => x.wins === wins());
        if (c) unlock = `<div class="unlock"><span class="char-av fr${charIdx(c.id)}"><i>${c.icon}</i></span><div><b>Unlocked: ${c.name}!</b><small>${wins()} wins</small></div></div>`;
      }
    }
    if (first) sfx.win();
    const w = g.winner >= 0 ? g.pl[g.winner] : null;
    showModal(key, `
      <div class="modal-emoji">🏴‍☠️</div>
      <h2>${w ? esc(title) : 'Game over'}</h2>
      <p class="modal-sub">Survived ${g.round} round${g.round === 1 ? '' : 's'} · ${winsLine()}</p>
      ${unlock}
      ${isHost() ? '<button class="big" id="to-lobby">Next game: pick marauders</button>' : '<p class="modal-sub">Waiting for the host…</p>'}
      <button class="ghost" id="over-name" type="button">Change name</button>
      <button class="ghost" id="over-leave">Leave room</button>`);
    const lobby = $('#to-lobby');
    if (lobby) lobby.addEventListener('click', () => { const gg = ST.g; gg.phase = 'lobby'; gg.pl.forEach((p) => { p.out = false; }); gg.v++; hideModal(); commit(); });
    $('#over-name').addEventListener('click', openNameEditor);
    $('#over-leave').addEventListener('click', leave);
  }

  function wheelLabel(name, n) {
    const max = n <= 2 ? 14 : n <= 4 ? 11 : n <= 6 ? 9 : n <= 8 ? 7 : 6;
    const s = String(name || '');
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  }
  function showSpin(g) {
    const spin = g.spin || { n: 1, seat: g.turn || 0, off: 0 };
    const key = 'spin' + spin.n;
    const n = g.pl.length;
    if (n < 2) return;
    if (el.modal.dataset.kind === key) {
      g.pl.forEach((p, i) => {
        const t = el.modal.querySelector(`[data-label="${i}"]`);
        if (t) t.textContent = wheelLabel(p.name, n);
      });
      const cap = $('#spin-caption');
      if (cap && el.modal.classList.contains('spin-landed')) {
        const who = g.pl[spin.seat] ? g.pl[spin.seat].name : '';
        cap.textContent = `${who} goes first!`;
      }
      return;
    }
    const seat = Math.max(0, Math.min(n - 1, spin.seat | 0));
    const slice = 360 / n;
    const off = Math.max(-0.45, Math.min(0.45, Number(spin.off) || 0));
    const final = 360 * 5 - (seat + 0.5 + off) * slice;
    const cx = 100, cy = 100, r = 96;
    const rest = ((final % 360) + 360) % 360;
    const paths = g.pl.map((p, i) => {
      const a0 = (-90 + i * slice) * Math.PI / 180;
      const a1 = (-90 + (i + 1) * slice) * Math.PI / 180;
      const large = slice > 180 ? 1 : 0;
      const x0 = cx + r * Math.cos(a0), y0 = cy + r * Math.sin(a0);
      const x1 = cx + r * Math.cos(a1), y1 = cy + r * Math.sin(a1);
      const d = `M ${cx} ${cy} L ${x0.toFixed(2)} ${y0.toFixed(2)} A ${r} ${r} 0 ${large} 1 ${x1.toFixed(2)} ${y1.toFixed(2)} Z`;
      const fs = n <= 2 ? 13 : n <= 4 ? 11 : n <= 6 ? 9 : n <= 8 ? 8 : 7;
      const place = (i + 0.5) * slice;
      let orient = (place + rest) % 360; if (orient < 0) orient += 360;
      const flip = orient > 90 && orient < 270 ? 180 : 0;
      return `<path data-seat="${i}" d="${d}" fill="hsl(${p.hue} 70% 46%)" stroke="rgba(4,16,32,.55)" stroke-width="0.8"></path>
        <g transform="rotate(${place.toFixed(2)} ${cx} ${cy})">
          <text data-label="${i}" x="${cx}" y="40" text-anchor="middle" fill="#fff" font-size="${fs}" font-weight="700" font-family="Baloo 2, system-ui, sans-serif" transform="rotate(${flip} ${cx} 40)">${esc(wheelLabel(p.name, n))}</text>
        </g>`;
    }).join('');
    if (isHost() && ST.h && !ST.h.spinArmed) {
      ST.h.spinArmed = true;
      ST.h.spinUntil = Date.now() + SPIN_MS + SPIN_HOLD;
    }
    showModal(key, `
      <h2>Who goes first?</h2>
      <div class="wheel-wrap">
        <div class="wheel-pointer" aria-hidden="true"></div>
        <svg class="spin-wheel" viewBox="0 0 200 200" role="img" aria-label="Spinning to pick who goes first">
          <g class="spin-rotor">${paths}
            <circle cx="100" cy="100" r="18" fill="#0b2238" stroke="#ffd23f" stroke-width="3"></circle>
          </g>
        </svg>
      </div>
      <p class="modal-sub" id="spin-caption">Spinning…</p>`);
    el.modal.classList.add('spin');
    const rotor = el.modal.querySelector('.spin-rotor');
    if (!rotor) return;
    rotor.setAttribute('transform', 'rotate(0 100 100)');
    const t0 = performance.now();
    const ease = (t) => 1 - Math.pow(1 - t, 4);
    const step = (now) => {
      if (el.modal.dataset.kind !== key || !rotor.isConnected) return;
      const t = Math.min(1, (now - t0) / SPIN_MS);
      rotor.setAttribute('transform', `rotate(${(final * ease(t)).toFixed(2)} 100 100)`);
      if (t < 1) requestAnimationFrame(step);
      else {
        const path = rotor.querySelector(`[data-seat="${seat}"]`);
        if (path) path.classList.add('win-slice');
        const cap = $('#spin-caption');
        const who = ST.g && ST.g.pl[seat] ? ST.g.pl[seat].name : '';
        if (cap) cap.textContent = `${who} goes first!`;
        el.modal.classList.add('spin-landed');
      }
    };
    requestAnimationFrame(step);
  }

  function showModal(kind, html, timed) {
    el.modal.classList.remove('spin', 'spin-landed');
    el.modal.dataset.kind = kind; el.modal.innerHTML = html;
    el.overlay.classList.remove('hidden');
    if (timed) { const bar = el.modal.querySelector('.countdown i'); if (bar) bar.style.animationDuration = POP_PAUSE - 400 + 'ms'; }
  }
  function hideModal() {
    el.overlay.classList.add('hidden'); el.modal.innerHTML = ''; el.modal.dataset.kind = '';
    el.modal.classList.remove('spin', 'spin-landed');
  }

  let toastT = 0;
  function toast(msg) {
    el.toast.textContent = msg; el.toast.classList.remove('hidden');
    clearTimeout(toastT); toastT = setTimeout(() => el.toast.classList.add('hidden'), 2600);
  }

  // smooth puffer inflation + fuse ticks, on every phone
  let shown = 0, lastTick = 0;
  function frame(now) {
    const g = ST.g;
    const target = g && (g.phase === 'play' || g.phase === 'pop') ? g.heat || 0 : 0;
    shown += (target - shown) * 0.06;
    el.wrap.style.setProperty('--p', shown.toFixed(3));
    el.body.style.fill = `hsl(${46 - 36 * shown} 95% ${60 - 6 * shown}%)`;
    if (g && g.phase === 'play' && current === 'game' && now - lastTick > 950 - 780 * shown) { lastTick = now; sfx.tick(shown); }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ───────── controls ─────────
  el.name.value = cleanName(ls.get('yp-name') || '');
  if (el.name.value) ST.name = el.name.value;
  const verEl = $('#app-version');
  if (verEl) verEl.textContent = APP_VERSION;
  el.name.addEventListener('input', () => {
    const n = cleanName(el.name.value);
    if (!n || ST.g) return;
    rememberName(n);
  });
  el.name.addEventListener('blur', () => {
    const n = cleanName(el.name.value);
    if (!n) {
      el.name.value = ST.name || '';
      if (!ST.name) toast('Type a name first.');
      return;
    }
    el.name.value = n;
    if (!ST.g) rememberName(n);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && el.modal.dataset.kind === 'name') closeNameEditor();
  });
  const needChar = () => { if (ST.char) return false; toast('Pick your marauder first.'); $('#char-grid').scrollIntoView({ behavior: 'smooth', block: 'center' }); return true; };
  $('#char-grid').addEventListener('click', (e) => { const b = e.target.closest('.char:not(.locked)'); if (b) pickChar(b.dataset.c); });
  $('#lobby-grid').addEventListener('click', (e) => { const b = e.target.closest('.char:not(.locked)'); if (b) pickChar(b.dataset.c); });
  $('#host').addEventListener('click', () => {
    if (needChar()) return;
    const n = cleanName(el.name.value);
    if (!n) { toast('Type your name first.'); el.name.focus(); return; }
    el.name.value = n; rememberName(n);
    ctx(); hostNew();
  });
  $('#join-form').addEventListener('submit', (e) => { e.preventDefault(); if (!needChar()) join(el.code.value); });
  el.code.addEventListener('input', () => { el.code.value = el.code.value.toUpperCase().replace(/[^A-Z]/g, ''); });
  el.rejoin.addEventListener('click', () => {
    if (el.rejoin.dataset.kind === 'host') {
      const s = ls.get('yp-host'); if (!s) return;
      ST.g = s.g; ST.toks = s.toks || []; ST.tok = ST.toks[0]; ST.seat = 0; ST.h = {}; ST.name = s.g.pl[0].name;
      ST.seen = null;
      if (ST.g.phase !== 'lobby') { ST.g.phase = 'lobby'; ST.g.pl.forEach((p) => { p.out = false; }); }
      ST.g.v++; ST.g.ep = (ST.g.ep || 0) + 1;
      ctx(); connect('host', s.code); commit();
    } else {
      const s = ls.get('yp-guest'); if (s) join(s.code);
    }
  });
  $$('.leave').forEach((b) => b.addEventListener('click', () => {
    const playing = ST.g && ST.g.phase !== 'lobby' && ST.g.phase !== 'over';
    if (!playing) { leave(); return; }
    showModal('confirm', `<h2>Abandon ship?</h2>${isHost() ? '<p class="modal-sub">You are the host. Leaving ends the game for everyone.</p>' : ''}
      <button class="big" id="stay">Keep playing</button><button class="ghost" id="go">Leave</button>`);
    $('#stay').addEventListener('click', () => { hideModal(); draw(); });
    $('#go').addEventListener('click', leave);
  }));
  $('#share').addEventListener('click', async () => {
    const url = location.origin + location.pathname + '#' + ST.code;
    try {
      if (navigator.share) { await navigator.share({ title: 'Marauder Madness', text: `Join my Marauder Madness room: ${ST.code}`, url }); return; }
    } catch { /* cancelled */ return; }
    try { await navigator.clipboard.writeText(url); toast('Invite link copied'); } catch { toast(url); }
  });
  $('#lobby-name').addEventListener('click', openNameEditor);
  $('#game-name').addEventListener('click', openNameEditor);
  el.seats.addEventListener('click', (e) => { if (e.target.closest('[data-rename]')) openNameEditor(); });
  el.lobbyPlayers.addEventListener('click', (e) => {
    if (e.target.closest('[data-rename]')) { openNameEditor(); return; }
    const b = e.target.closest('[data-kick]'); if (!b || !isHost()) return;
    const i = Number(b.dataset.kick), t = ST.toks[i];
    if (ST.g.phase === 'lobby' && i > 0) { drop(i); send({ t: 'seat', tok: t, seat: -1 }); }
  });
  // in-page dropdowns instead of the phone/desktop native pickers (the hidden <select> keeps the value)
  const closeDropdowns = () => $$('.dd.open').forEach((d) => { d.classList.remove('open'); d.querySelector('.dd-menu').classList.add('hidden'); });
  function fancySelect(sel) {
    const wrap = document.createElement('div'), btn = document.createElement('button'), menu = document.createElement('div');
    wrap.className = 'dd'; btn.type = 'button'; btn.className = 'dd-btn'; menu.className = 'dd-menu hidden'; menu.setAttribute('role', 'listbox');
    sel.classList.add('hidden'); sel.after(wrap); wrap.append(btn, menu);
    const sync = () => {
      btn.innerHTML = `<span>${esc(sel.options[sel.selectedIndex].text)}</span><i aria-hidden="true"></i>`;
      menu.innerHTML = [...sel.options].map((o) => `<button type="button" role="option" class="dd-opt${o.selected ? ' on' : ''}" data-v="${esc(o.value)}">${esc(o.text)}</button>`).join('');
    };
    btn.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      const opening = !wrap.classList.contains('open'); closeDropdowns();
      if (opening) { sync(); wrap.classList.add('open'); menu.classList.remove('hidden'); }
    });
    menu.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      const o = e.target.closest('.dd-opt'); if (!o) return;
      sel.value = o.dataset.v; sel.dispatchEvent(new Event('change')); sync(); closeDropdowns();
    });
    sel._sync = sync; sync();
  }
  document.addEventListener('click', closeDropdowns);
  fancySelect(el.lives); fancySelect(el.fuse);
  el.lives.addEventListener('change', () => { if (!isHost()) return; ST.g.opts.lives = Number(el.lives.value); ls.set('yp-lives', ST.g.opts.lives); ST.g.v++; commit(); });
  el.fuse.addEventListener('change', () => { if (!isHost()) return; ST.g.opts.fuse = el.fuse.value; ls.set('yp-fuse', el.fuse.value); ST.g.v++; commit(); });
  el.start.addEventListener('click', () => { if (isHost()) startGame(); });

  el.form.addEventListener('submit', (e) => {
    e.preventDefault();
    const g = ST.g, seat = mySeat();
    // Enter before your turn keeps the draft and does not answer (no miss, no penalty).
    if (!g || g.phase !== 'play' || seat < 0 || g.turn !== seat || (g.pl[seat] && g.pl[seat].out)) return;
    const v = el.answer.value.trim(); if (!v) return;
    el.answer.value = '';
    act({ a: 'answer', text: v });
    el.answer.focus({ preventScroll: true });
  });
  el.answer.addEventListener('input', () => {
    const g = ST.g; if (!g || g.phase !== 'play' || g.turn !== mySeat()) return;
    // Typing preview only on your own turn, so a prefire stays private.
    const now = Date.now();
    if (now - ST.typAt > 150) { ST.typAt = now; send({ t: 'typ', seat: mySeat(), x: el.answer.value.slice(0, 40), k: g.round + ':' + g.turn + ':' + g.used.length }); }
  });
  function renderMute() { el.mute.textContent = muted ? '🔇' : '🔊'; }
  el.mute.addEventListener('click', () => { muted = !muted; ls.set('yp-muted', muted); renderMute(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && ST.g && ST.g.phase !== 'lobby') keepAwake(true); });
  window.addEventListener('resize', () => { if (ST.g && current === 'game') drawSeats(ST.g, mySeat()); });

  // spikes
  $('#spikes').innerHTML = Array.from({ length: 20 }, (_, i) => {
    const a = (i / 20) * Math.PI * 2, w = 0.13, r0 = 56, r1 = 82;
    const pt = (ang, r) => `${(Math.cos(ang) * r).toFixed(1)},${(Math.sin(ang) * r).toFixed(1)}`;
    return `<polygon points="${pt(a - w, r0)} ${pt(a, r1)} ${pt(a + w, r0)}"/>`;
  }).join('');

  $('#data-info').textContent = categories.length
    ? `${people.length} classmates loaded${DATA.sample ? ' (sample data)' : ''}`
    : 'No names found in data.js';

  // an invite link (…#ABCD) fills the code in, and joins if we already know your name
  const linkCode = (location.hash || '').replace('#', '').toUpperCase();
  if (/^[A-Z]{4}$/.test(linkCode)) {
    el.code.value = linkCode;
    if (el.name.value.trim() && ST.char) join(linkCode); else if (!ST.char) toast(`Pick your marauder, then tap Join for room ${linkCode}`); else { el.name.focus(); toast(`Type your name, then tap Join for room ${linkCode}`); }
  }

  renderMute();
  draw();
  if (/[?&]debug\b/.test(location.search)) window.__mm = { ST, draw, commit, fillFor, tierOf, rankRarity, people, findMatch, startGame, rename, APP_VERSION, SPIN_MS, SPIN_HOLD }; // layout and scoring checks only
})();
