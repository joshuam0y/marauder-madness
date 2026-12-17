// Marauder Madness: online hot-potato with yearbook categories.
// Room protocol modeled on Starting Five's Hot Shot: the host's phone runs the game and keeps the
// hidden fuse to itself; other phones send answers and get the game state back over relay.js.
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const DATA = window.YEARBOOK || { people: [], categories: {} };

  const APP_VERSION = 'v1.2';
  const NS = 'ybpf';
  const CODE_CH = 'ABCDEFGHJKMNPQRSTUVWXYZ';
  const MAXP = 10;
  const FUSE = { short: [8, 20], normal: [10, 30], long: [20, 45] };
  const FLOOR = 8000;        // the puffer always reaches you with at least this much fuse
  const POP_PAUSE = 5000;    // how long the "POP!" screen shows before the next round
  // Krillion-style scaling (best available info, see HANDOFF.md): 600 points per heart, max 5 hearts
  const BAR_MAX = 600;
  const HEART_CAP = 5;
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

  // Optimal string alignment (restricted Damerau-Levenshtein): a transposition of two adjacent letters costs 1.
  function dlev(a, b) {
    const m = a.length, n = b.length; if (!m) return n; if (!n) return m;
    const d = Array.from({ length: m + 1 }, () => new Uint16Array(n + 1));
    for (let i = 0; i <= m; i++) d[i][0] = i;
    for (let j = 0; j <= n; j++) d[0][j] = j;
    for (let i = 1; i <= m; i++) {
      for (let j = 1; j <= n; j++) {
        let v = d[i - 1][j] + 1;
        const ins = d[i][j - 1] + 1; if (ins < v) v = ins;
        const sub = d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1); if (sub < v) v = sub;
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
          const tr = d[i - 2][j - 2] + 1; if (tr < v) v = tr;
        }
        d[i][j] = v;
      }
    }
    return d[m][n];
  }
  const collapse = (s) => s.replace(/(.)\1+/g, '$1');
  function wordDist(a, b) {
    if (a === b) return 0;
    const ca = collapse(a), cb = collapse(b);
    if (ca.length >= 3 && ca === cb) return 0;
    let d = dlev(a, b);
    // Collapsing doubles is only for real doubled letters ("merril" / "merrill"), not "zzzzz" → "z".
    if ((ca !== a || cb !== b) && ca.length >= 3 && cb.length >= 3) d = Math.min(d, dlev(ca, cb));
    return d;
  }
  const commonPrefix = (a, b) => { let i = 0; while (i < a.length && i < b.length && a[i] === b[i]) i++; return i; };
  // nickname → the formal first names it can stand in for. Also used to keep bare "will" / "william" ambiguous together.
  const NICK_OF = new Map();
  function addNicks(formal, nicks) {
    for (const n of [formal, ...nicks]) {
      if (!NICK_OF.has(n)) NICK_OF.set(n, new Set());
      NICK_OF.get(n).add(formal);
    }
  }
  [
    ['william', ['will', 'bill', 'billy']],
    ['benjamin', ['ben', 'benny']],
    ['samuel', ['sam', 'sammy']],
    ['samantha', ['sam', 'sammy']],
    ['michael', ['mike', 'mikey']],
    ['matthew', ['matt']],
    ['nicholas', ['nick']],
    ['christopher', ['chris']],
    ['daniel', ['dan', 'danny']],
    ['jacob', ['jake']],
    ['joshua', ['josh']],
    ['gabriel', ['gabe']],
    ['joseph', ['joe', 'joey']],
    ['nathan', ['nate']],
    ['nathaniel', ['nate', 'nathan']],
    ['zachary', ['zach', 'zack']],
    ['andrew', ['drew']],
    ['elizabeth', ['liz', 'lizzie', 'eliza']],
    ['elizama', ['liz', 'lizzie', 'eliza']],
    ['katherine', ['kate', 'katie', 'kat']],
    ['katelyn', ['kate', 'katie', 'kat', 'katelin', 'caitlyn', 'katelynn', 'kaitlin']],
    ['kathleen', ['kate', 'katie', 'kat']],
    ['madeline', ['maddie', 'maddy']],
    ['madison', ['maddie', 'maddy']],
    ['thomas', ['tom', 'tommy']],
    ['robert', ['rob', 'bob', 'bobby']],
    ['charles', ['charlie']],
    ['alexander', ['alex']],
    ['alexandra', ['alex']],
    ['gabrielle', ['gabby']],
    ['anthony', ['tony']],
    ['rebecca', ['becca']],
    ['victoria', ['vicky', 'tori', 'vicki']],
    ['cameron', ['cam']],
    ['maxwell', ['max']],
    ['maximilian', ['max']],
    ['leonardo', ['leo']],
    ['theodore', ['theo']],
    ['jonathan', ['jon', 'johnny']],
    ['john', ['jon', 'johnny']],
    ['liliana', ['lily', 'lilly']],
    ['lillian', ['lily', 'lilly']],
  ].forEach(([formal, nicks]) => addNicks(formal, nicks));
  function sameFirst(a, b) {
    if (a === b) return true;
    const fa = NICK_OF.get(a), fb = NICK_OF.get(b);
    if (!fa || !fb) return false;
    for (const x of fa) if (fb.has(x)) return true;
    return false;
  }
  const tokenTol = (len) => (len <= 2 ? 0 : len <= 5 ? 1 : len <= 9 ? 2 : 3);
  const INF = 99;
  // Cost of lining one typed word up with one name word. First names also allow nicknames, 3+ letter prefixes, and a heavier typo budget.
  function tokenCost(qt, nt, isFirst) {
    if (!qt || !nt) return INF;
    if (qt === nt) return 0;
    const cq = collapse(qt), cn = collapse(nt);
    if (cq.length >= 3 && cq === cn) return 0;
    if (isFirst && sameFirst(qt, nt)) return 0;
    if (isFirst && qt.length >= 3 && nt.startsWith(qt) && qt.length < nt.length) return 0;
    if (isFirst && cq.length >= 3 && cn.startsWith(cq) && cq.length < cn.length) return 0;
    const d = wordDist(qt, nt);
    const len = Math.max(qt.length, nt.length);
    let tol = tokenTol(len);
    // "wilalims" → william: a long first name can burn a few edits when the letters are mostly the same length.
    if (isFirst && qt.length >= 6 && Math.abs(qt.length - nt.length) <= 2) tol = Math.max(tol, 4);
    if (Math.min(qt.length, nt.length) < 3) return d <= 1 && len >= 3 && Math.min(qt.length, nt.length) >= 2 ? d : INF;
    return d <= tol ? d : INF;
  }
  // Query words in order against a name, skipping unused middle / extra surname parts ("Liz Santos" → "Liz Mell Santos").
  function alignCost(qTokens, nameTokens) {
    const n = qTokens.length, m = nameTokens.length;
    if (!n || n > m) return INF;
    const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(INF));
    for (let j = 0; j <= m; j++) dp[0][j] = 0;
    for (let i = 1; i <= n; i++) {
      for (let j = 1; j <= m; j++) {
        let v = dp[i][j - 1];
        const c = tokenCost(qTokens[i - 1], nameTokens[j - 1], j === 1);
        if (c < INF && dp[i - 1][j - 1] < INF) v = Math.min(v, dp[i - 1][j - 1] + c);
        dp[i][j] = v;
      }
    }
    return dp[n][m];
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
  function firstNameGroup(q, pool) {
    return pool.filter((p) => sameFirst(q, p.key.split(' ')[0]));
  }
  function tokenFuzzy(qTokens, pool) {
    let best = [], bestC = INF;
    for (const p of pool) {
      const c = alignCost(qTokens, p.key.split(' '));
      if (c >= INF) continue;
      if (c < bestC) { bestC = c; best = [p]; }
      else if (c === bestC) best.push(p);
    }
    if (!best.length) return null;
    if (best.length > 1) return { ambiguous: true };
    return best[0];
  }
  function singleFuzzy(q, pool) {
    if (q.length < 4) return null;
    const tol = q.length <= 5 ? 1 : 2;
    const scored = [];
    for (const p of pool) {
      let d = INF, tok = '';
      for (const t of p.key.split(' ')) {
        const dist = wordDist(q, t);
        if (dist < d) { d = dist; tok = t; }
      }
      if (d > tol) continue;
      // Two edits must still look like the same word. "batman" is 2 from "nathan" and is not a name.
      if (d >= 2 && commonPrefix(q, tok) < 2 && commonPrefix(collapse(q), collapse(tok)) < 2) continue;
      scored.push({ p, d });
    }
    if (!scored.length) return null;
    scored.sort((a, b) => a.d - b.d);
    const bestD = scored[0].d;
    const winners = scored.filter((s) => s.d === bestD);
    if (winners.length > 1) return bestD <= 1 ? { ambiguous: true } : null;
    return winners[0].p;
  }
  function fullFuzzy(q, pool) {
    if (q.length < 4) return null;
    let best = null, bestD = INF, tied = false;
    for (const p of pool) {
      const tol = Math.min(4, Math.max(1, Math.floor(Math.max(q.length, p.key.length) / 4)));
      const d = wordDist(q, p.key);
      if (d > tol) continue;
      if (d < bestD) { bestD = d; best = p; tied = false; }
      else if (d === bestD) tied = true;
    }
    return best && !tied ? best : null;
  }
  function findMatch(input, pool) {
    const q = norm(input); if (!q) return null;
    let hit = pool.filter((p) => p.key === q);
    if (hit.length === 1) return hit[0];
    if (hit.length > 1) return { ambiguous: true };
    // Bare first names: "will" and "william" share a nickname cluster, so either one is ambiguous when several people are in it.
    if (!q.includes(' ')) {
      hit = firstNameGroup(q, pool);
      if (hit.length === 1) return hit[0];
      if (hit.length > 1) return { ambiguous: true };
    }
    hit = spans(q, pool);
    if (hit.length === 1) return hit[0];
    if (hit.length > 1) return { ambiguous: true };
    const qTokens = q.split(' ');
    if (qTokens.length >= 2) {
      const tm = tokenFuzzy(qTokens, pool);
      if (tm) return tm;
    } else if (q.length >= 4) {
      const sm = singleFuzzy(q, pool);
      if (sm) return sm;
    }
    return fullFuzzy(q, pool);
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
  const hostSeatOf = (g) => (g && Number.isInteger(g.hostSeat) ? g.hostSeat : 0);
  const mySeat = () => (isHost() ? hostSeatOf(ST.g) : ST.seat);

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
          let nm = String(m.name || 'Player').trim().slice(0, 16) || 'Player';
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
      }       else if (m.t === 'host' && m.tok === ST.tok && Array.isArray(m.toks) && Number.isInteger(m.seat)) becomeHost(m);
      else if (m.t === 'err' && m.tok === ST.tok) toast(m.m);
      else if (m.t === 'bye') { ST.err = 'The host closed the room.'; draw(); }
    }
  }

  // ───────── the rules (host only) ─────────
  function newGame(name) {
    return {
      v: 1, ep: Date.now() % 1e9, phase: 'lobby', hostSeat: 0,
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
    ST.h.cat = c;
    if (!ST.h.usedKeys) ST.h.usedKeys = new Set();
    ST.g.cat = { t: c.name, n: c.answers.length };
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
    g.round = 0; g.winner = -1; g.turn = Math.floor(Math.random() * g.pl.length);
    g.used = []; g.cleared = 0;
    ST.h = { queue: [], usedKeys: new Set() };
    // One pool name stays One in a Krillion (r = 1). The rest of the pool play this game as Deep Cut (r = 0.75).
    ST.h.krillion = rollKrillion();
    newRound(Date.now());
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
    if (g.phase === 'play' && h.end) {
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
    const g = ST.g;
    const hs = hostSeatOf(g);
    if (i === hs || !g.pl[i]) return;
    g.pl.splice(i, 1); ST.toks.splice(i, 1);
    if (i < hs) g.hostSeat = hs - 1;
    g.pl.forEach((p, k) => { p.hue = hueFor(k); });
    g.v++;
    const host = hostSeatOf(g);
    ST.toks.forEach((t, k) => { if (k !== host) send({ t: 'seat', tok: t, seat: k }); });
    commit();
  }
  function packHost(h) {
    return { used: [...(h.usedKeys || [])], krillion: h.krillion || '', total: h.total || 0, end: h.end || 0, resume: h.resume || 0 };
  }
  function applyKrillion(key) {
    if (!key) return '';
    const pool = people.filter((p) => p.krillion);
    pool.forEach((p) => { p.rarity = 0.75; });
    const pick = pool.find((p) => p.key === key);
    if (pick) pick.rarity = 1;
    return key;
  }
  function unpackHost(raw) {
    const src = raw || {};
    const used = new Set(Array.isArray(src.used) ? src.used : []);
    if (ST.g && ST.g.used) ST.g.used.forEach((a) => used.add(norm(a.n)));
    applyKrillion(src.krillion || '');
    const cat = categories[0] || null;
    return { usedKeys: used, krillion: src.krillion || '', total: src.total || 0, end: src.end || 0, resume: src.resume || 0, cat, queue: [], last: cat };
  }
  function giveHost(i) {
    const g = ST.g;
    if (!isHost() || !g || !g.pl[i] || i === mySeat() || !ST.toks[i]) return;
    const old = mySeat();
    g.hostSeat = i; g.v++;
    send({ t: 'host', tok: ST.toks[i], toks: ST.toks.slice(), seat: i, h: packHost(ST.h) });
    broadcast();
    const myTok = ST.tok;
    ST.role = 'guest'; ST.seat = old; ST.h = {}; ST.toks = []; ST.beat = Date.now();
    ls.set('yp-host', null);
    ls.set('yp-guest', { code: ST.code, tok: myTok, at: Date.now() });
    toast(`${g.pl[i].name} is now the host.`);
    draw();
  }
  function becomeHost(m) {
    ST.role = 'host'; ST.toks = m.toks.slice(); ST.seat = m.seat; ST.beat = Date.now();
    ST.h = unpackHost(m.h);
    ls.set('yp-guest', null);
    if (ST.g) { ST.g.hostSeat = m.seat; commit(); }
    toast('You are the host now.');
  }
  function setChar(i, c) {
    const g = ST.g; if (!g || !g.pl[i] || g.phase !== 'lobby') return;
    g.pl[i].char = validChar(c); g.pl[i].ready = true; g.v++; commit();
  }
  function pickChar(id) {
    ST.char = validChar(id); ls.set('yp-char', ST.char);
    if (ST.g && ST.g.phase === 'lobby') { if (isHost()) setChar(mySeat(), ST.char); else send({ t: 'act', tok: ST.tok, a: { a: 'char', c: ST.char } }); }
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
    if (isHost()) { if (a.a === 'answer') { const err = hostAnswer(mySeat(), a.text); if (err) toast(err); } }
    else send({ t: 'act', tok: ST.tok, a });
  }
  function leave() {
    if (isHost()) { send({ t: 'bye' }); ls.set('yp-host', null); }
    if (ST.role === 'guest') { if (ST.g && ST.g.phase === 'lobby') send({ t: 'act', tok: ST.tok, a: { a: 'leave' } }); ls.set('yp-guest', null); }
    const net = ST.net; ST.net = null; setTimeout(() => { if (net) net.end(); }, 400);
    clearInterval(ST.timer);
    Object.assign(ST, { role: '', code: '', g: null, h: {}, seat: -1, err: '', seen: null, typing: null });
    if (location.hash) history.replaceState(null, '', location.pathname + location.search);
    keepAwake(false); hideModal(); draw();
  }
  function join(code) {
    const c = String(code || '').toUpperCase().replace(/[^A-Z]/g, '');
    if (c.length !== 4) { toast('Room codes are 4 letters.'); return; }
    const nm = $('#name').value.trim();
    if (!nm) { toast('Type your name first.'); $('#name').focus(); return; }
    ls.set('yp-name', nm.slice(0, 16));
    const old = ls.get('yp-guest');
    ST.name = nm.slice(0, 16); ST.tok = old && old.code === c ? old.tok : newTok();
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
    if (!ST.role || !g) { drawHome(); show('home'); return; }
    if (g.phase === 'lobby') { drawLobby(g); show('lobby'); hideModal(); return; }
    show('game'); drawGame(g);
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
    el.lobbyCount.textContent = `Players ${g.pl.length} of ${MAXP}`;
    const hs = hostSeatOf(g);
    el.lobbyPlayers.innerHTML = g.pl.map((p, i) => `
      <li style="--h:${p.hue}">
        <span class="av-sm fr${charIdx(p.char)}">${charOf(p.char).icon}</span>
        <b>${esc(p.name)}</b>${p.ready ? '' : '<small class="picking">PICKING…</small>'}${i === hs ? '<small>HOST</small>' : ''}${i === mySeat() ? '<small class="you">YOU</small>' : ''}
        ${isHost() && i !== hs ? `<button type="button" class="make-host" data-host="${i}">Make host</button><button type="button" class="remove" data-kick="${i}" aria-label="Remove ${esc(p.name)}">✕</button>` : ''}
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

  function drawGame(g) {
    const me = mySeat();
    const seen = ST.seen || (ST.seen = { pop: g.pop ? g.pop.n : 0, bonus: g.bonus ? g.bonus.n : 0, miss: g.miss ? g.miss.n : 0, turnKey: '', cat: '' });
    keepAwake(true);
    el.roomTag.textContent = `Room ${ST.code} · ${alive(g).length} left`;
    el.round.textContent = `Round ${g.round}`;
    const catKey = g.round + ':' + (g.cat ? g.cat.t : '');
    if (g.cat) {
      if (seen.cat !== catKey) {
        el.category.textContent = g.cat.t;
        el.category.classList.remove('flash'); void el.category.offsetWidth; el.category.classList.add('flash');
        seen.cat = catKey;
      }
      el.left.textContent = `${g.used.length} said · no repeats this game`;
    }

    drawSeats(g, me);

    el.used.innerHTML = g.used.map((a) => `<span class="chip" style="background:${tc(a.t)}">${esc(a.n)}</span>`).join('');
    el.gameNet.innerHTML = netLine();

    // whose turn
    const mine = g.phase === 'play' && g.turn === me;
    const turnKey = g.round + ':' + g.turn + ':' + g.used.length + ':' + g.cleared;
    el.form.classList.toggle('hidden', !mine);
    el.arena.classList.toggle('mine', mine);
    if (seen.turnKey !== turnKey) {
      if (mine) { el.answer.value = ''; setTimeout(() => el.answer.focus({ preventScroll: true }), 30); if (seen.turnKey) { sfx.yours(); buzz(60); } }
      seen.turnKey = turnKey; ST.typing = null;
    }
    drawStatus();

    // events
    if (g.bonus && g.bonus.n > seen.bonus) {
      seen.bonus = g.bonus.n; const b = g.bonus;
      if (b.life) sfx.life(); else sfx.good(0.5);
      bonusFx(b, b.seat === me);
      say(`${b.seat === me ? 'You' : esc(g.pl[b.seat].name)}: <b class="tname" style="color:${tc(b.t)}">${esc(b.name)}</b> ✓${b.life ? ' <span class="pill t-life">+1 ❤️</span>' : ''}`);
      passFx();
    }
    if (g.miss && g.miss.n > seen.miss) {
      seen.miss = g.miss.n; const m = g.miss;
      if (m.seat === me) { sfx.bad(); shake(); buzz(40); say(`<span class="bad">${esc(m.msg)}</span>`); }
      else say(`<span class="muted">${esc(g.pl[m.seat].name)} tried "${esc(m.text)}" ✕</span>`);
    }
    if (g.pop && g.pop.n > seen.pop) { seen.pop = g.pop.n; popFx(g.pop, me); }

    if (g.phase === 'play') { el.wrap.classList.remove('popped'); if (!el.overlay.classList.contains('hidden') && el.modal.dataset.kind !== 'confirm') hideModal(); }
    if (g.phase === 'pop' && g.pop) showPop(g.pop, me);
    if (g.phase === 'over') showOver(g, me);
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
        <div class="sname">${i === me ? 'You' : esc(p.name)}</div>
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

  function showPop(p, me) {
    if (el.modal.dataset.kind === 'pop' + p.n) return;
    const who = p.seat === me ? 'You' : esc(p.name);
    showModal('pop' + p.n, `
      <div class="modal-emoji">💥</div>
      <h2>KABOOM!</h2>
      <p class="modal-big">${who} ${p.out ? (p.seat === me ? 'are out!' : 'is out!') : `lose${p.seat === me ? '' : 's'} a heart`}</p>
      <div class="countdown"><i></i></div>
      <p class="modal-sub small">Next round starting…</p>`, true);
  }

  function showOver(g, me) {
    const key = 'over' + g.round + ':' + g.winner;
    if (el.modal.dataset.kind === key) return;
    const w = g.pl[g.winner];
    sfx.win(); keepAwake(false);
    let unlock = '';
    if (g.winner === me && me >= 0) {
      const gameKey = `${ST.code}:${g.ep}:${g.game}`, counted = ls.get('yp-counted') || [];
      if (!counted.includes(gameKey)) {
        const before = wins(), after = before + 1;
        ls.set('yp-wins', after); ls.set('yp-counted', counted.concat(gameKey).slice(-30));
        const c = CHARS.find((x) => x.wins === after);
        if (c) unlock = `<div class="unlock"><span class="char-av fr${charIdx(c.id)}"><i>${c.icon}</i></span><div><b>Unlocked: ${c.name}!</b><small>${after} wins</small></div></div>`;
      }
    }
    showModal(key, `
      <div class="modal-emoji">🏴‍☠️</div>
      <h2>${w ? (g.winner === me ? 'Last marauder standing!' : `${esc(w.name)} wins the loot!`) : 'Game over'}</h2>
      <p class="modal-sub">Survived ${g.round} round${g.round === 1 ? '' : 's'} · ${winsLine()}</p>
      ${unlock}
      ${isHost() ? '<button class="big" id="to-lobby">Next game: pick marauders</button>' : '<p class="modal-sub">Waiting for the host…</p>'}
      <button class="ghost" id="over-leave">Leave room</button>`);
    const lobby = $('#to-lobby');
    if (lobby) lobby.addEventListener('click', () => { const gg = ST.g; gg.phase = 'lobby'; gg.pl.forEach((p) => { p.out = false; }); gg.v++; hideModal(); commit(); });
    $('#over-leave').addEventListener('click', leave);
  }

  function showModal(kind, html, timed) {
    el.modal.dataset.kind = kind; el.modal.innerHTML = html;
    el.overlay.classList.remove('hidden');
    if (timed) { const bar = el.modal.querySelector('.countdown i'); if (bar) bar.style.animationDuration = POP_PAUSE - 400 + 'ms'; }
  }
  function hideModal() { el.overlay.classList.add('hidden'); el.modal.innerHTML = ''; el.modal.dataset.kind = ''; }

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
  el.name.value = ls.get('yp-name') || '';
  const needChar = () => { if (ST.char) return false; toast('Pick your marauder first.'); $('#char-grid').scrollIntoView({ behavior: 'smooth', block: 'center' }); return true; };
  $('#char-grid').addEventListener('click', (e) => { const b = e.target.closest('.char:not(.locked)'); if (b) pickChar(b.dataset.c); });
  $('#lobby-grid').addEventListener('click', (e) => { const b = e.target.closest('.char:not(.locked)'); if (b) pickChar(b.dataset.c); });
  $('#host').addEventListener('click', () => {
    if (needChar()) return;
    const n = el.name.value.trim();
    if (!n) { toast('Type your name first.'); el.name.focus(); return; }
    ls.set('yp-name', n.slice(0, 16)); ST.name = n.slice(0, 16);
    ctx(); hostNew();
  });
  $('#join-form').addEventListener('submit', (e) => { e.preventDefault(); if (!needChar()) join(el.code.value); });
  el.code.addEventListener('input', () => { el.code.value = el.code.value.toUpperCase().replace(/[^A-Z]/g, ''); });
  el.rejoin.addEventListener('click', () => {
    if (el.rejoin.dataset.kind === 'host') {
      const s = ls.get('yp-host'); if (!s) return;
      ST.g = s.g; ST.toks = s.toks || [];
      const hs = hostSeatOf(ST.g);
      ST.tok = ST.toks[hs] || ST.toks[0]; ST.seat = hs; ST.h = {}; ST.name = (s.g.pl[hs] && s.g.pl[hs].name) || ST.name;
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
  el.lobbyPlayers.addEventListener('click', (e) => {
    if (!isHost() || !ST.g) return;
    const hostBtn = e.target.closest('[data-host]');
    if (hostBtn) { giveHost(Number(hostBtn.dataset.host)); return; }
    const b = e.target.closest('[data-kick]'); if (!b) return;
    const i = Number(b.dataset.kick), t = ST.toks[i];
    if (ST.g.phase === 'lobby' && i !== hostSeatOf(ST.g)) { drop(i); send({ t: 'seat', tok: t, seat: -1 }); }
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
    const v = el.answer.value.trim(); if (!v) return;
    el.answer.value = '';
    act({ a: 'answer', text: v });
    el.answer.focus({ preventScroll: true });
  });
  el.answer.addEventListener('input', () => {
    const g = ST.g; if (!g) return;
    // let the room watch you type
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
    ? `${people.length} classmates loaded${DATA.sample ? ' (sample data)' : ''} · ${APP_VERSION}`
    : 'No names found in data.js';

  // an invite link (…#ABCD) fills the code in, and joins if we already know your name
  const linkCode = (location.hash || '').replace('#', '').toUpperCase();
  if (/^[A-Z]{4}$/.test(linkCode)) {
    el.code.value = linkCode;
    if (el.name.value.trim() && ST.char) join(linkCode); else if (!ST.char) toast(`Pick your marauder, then tap Join for room ${linkCode}`); else { el.name.focus(); toast(`Type your name, then tap Join for room ${linkCode}`); }
  }

  renderMute();
  draw();
  if (/[?&]debug\b/.test(location.search)) window.__mm = { ST, draw, fillFor, tierOf, rankRarity, people, findMatch, startGame, APP_VERSION }; // layout and scoring checks only
})();
