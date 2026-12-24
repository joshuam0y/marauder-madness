// Marauder Madness: online hot-potato with yearbook categories.
// Room protocol modeled on Starting Five's Hot Shot: the host's phone runs the game and keeps the
// hidden fuse to itself; other phones send answers and get the game state back over relay.js.
(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => [...document.querySelectorAll(s)];
  const DATA = window.YEARBOOK || { people: [], categories: {} };
  const CUSTOM_ALIASES = window.CUSTOM_ALIASES || {};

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
  const APP_VERSION = 'v2.6';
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
  // nickname → the formal first names it can stand in for. A bare first name is not accepted.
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
    ['gabriella', ['gabby', 'gaby', 'gabi', 'gabbi']],
    ['gabrielle', ['gabby', 'gaby', 'gabi', 'gabbi']],
    ['gabriela', ['gabby', 'gaby', 'gabi', 'gabbi']],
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
    if (DATA.ranks) list = Object.entries(DATA.ranks).map(([nm, v]) => ({ name: nm, rarity: rankRarity(v), rank: rankValue(v), krillion: rankValue(v) >= 5 }));
    const n = list.length, seen = new Set(), out = [];
    list.forEach((e, i) => {
      const o = typeof e === 'string' ? { name: e } : e;
      const key = norm(o.name); if (!key || seen.has(key)) return; seen.add(key);
      const tr = o.tier != null ? tierRarity(o.tier) : null;
      const r = o.rarity != null ? Math.max(0, Math.min(100, Number(o.rarity))) / 100 : tr != null ? tr : (n === 1 ? 0.5 : i / (n - 1));
      const krillion = !!o.krillion || (o.tier != null && norm(String(o.tier)) === norm(TIERS[TIERS.length - 1]));
      const baseRank = o.rank != null && !isNaN(Number(o.rank)) ? Number(o.rank) : (1 + r * (TIERS.length - 1));
      out.push({ name: o.name, key, rarity: r, baseRarity: r, baseRank, krillion, gender: String((DATA.gender && DATA.gender[o.name]) || o.gender || '') });
    });
    return out;
  })();
  const categories = people.length ? [{ name: PROMPT, answers: people }] : [];
  // Normalized alias strings for each canonical person. "Doban" and "Matt Doban" both point at Matthew Doban.
  const ALIAS_FORMS = new Map();
  {
    const byKey = new Map(people.map((p) => [p.key, p]));
    for (const [canon, list] of Object.entries(CUSTOM_ALIASES)) {
      const p = byKey.get(norm(canon));
      if (!p || !Array.isArray(list)) continue;
      const keys = [];
      const seen = new Set();
      for (const a of list) {
        const k = norm(a);
        if (!k || k === p.key || seen.has(k)) continue;
        seen.add(k);
        keys.push(k);
      }
      if (keys.length) ALIAS_FORMS.set(p.key, keys);
    }
  }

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
  // ("De Oliveira", "Tonomura-MacDonald", "Par Vicente"), or of one of that person's aliases.
  // Hyphens and apostrophes count as spaces.
  function isSpan(qt, tokens) {
    if (qt.length > tokens.length) return false;
    for (let i = 0; i <= tokens.length - qt.length; i++) {
      if (qt.every((w, k) => tokens[i + k] === w)) return true;
    }
    return false;
  }
  function formKeys(p) {
    const extra = ALIAS_FORMS.get(p.key);
    return extra ? [p.key, ...extra] : [p.key];
  }
  const spans = (q, pool) => {
    const qt = q.split(' ');
    return pool.filter((p) => formKeys(p).some((k) => isSpan(qt, k.split(' '))));
  };
  function bestAlign(qTokens, p) {
    let c = INF;
    for (const k of formKeys(p)) {
      const d = alignCost(qTokens, k.split(' '));
      if (d < c) c = d;
    }
    return c;
  }
  function tokenFuzzy(qTokens, pool) {
    let best = [], bestC = INF;
    for (const p of pool) {
      const c = bestAlign(qTokens, p);
      if (c >= INF) continue;
      if (c < bestC) { bestC = c; best = [p]; }
      else if (c === bestC) best.push(p);
    }
    if (!best.length) return null;
    if (best.length > 1) return { ambiguous: true };
    return best[0];
  }
  function fullFuzzy(q, pool) {
    if (q.length < 4) return null;
    let best = null, bestD = INF, tied = false;
    for (const p of pool) {
      let d = INF;
      for (const key of formKeys(p)) {
        const tol = Math.min(4, Math.max(1, Math.floor(Math.max(q.length, key.length) / 4)));
        const dist = wordDist(q, key);
        if (dist <= tol && dist < d) d = dist;
      }
      if (d >= INF) continue;
      if (d < bestD) { bestD = d; best = p; tied = false; }
      else if (d === bestD) tied = true;
    }
    return best && !tied ? best : null;
  }
  function findMatch(input, pool) {
    const q = norm(input); if (!q) return null;
    const qTokens = q.split(' ');
    // One word never counts, except the alias "doban" → Matthew Doban.
    if (qTokens.length < 2) {
      if (q === 'doban') {
        const p = pool.find((x) => x.key === 'matthew doban');
        return p || null;
      }
      return { needFullName: true };
    }
    let hit = pool.filter((p) => formKeys(p).includes(q));
    if (hit.length === 1) return hit[0];
    if (hit.length > 1) return { ambiguous: true };
    hit = spans(q, pool);
    if (hit.length === 1) return hit[0];
    if (hit.length > 1) return { ambiguous: true };
    const tm = tokenFuzzy(qTokens, pool);
    if (tm) return tm;
    return fullFuzzy(q, pool);
  }

  // ───────── daily dive ─────────
  // One scored solo run per local calendar day. All 7 dives are filtered rules, each retiered
  // with exactly one gold name. (Dive 7 used to be "any student", which let people just memorize the rarest names.)
  const DIVE_MS = 20000;
  const DIVE_POINTS = [0, 10, 30, 60, 85, 100];
  const DIVE_SQ = [null, '⬜', '🟦', '🟥', '🟪', '🟨'];
  const DIVE_KEY = 'yp-daily-v2'; // bumped 2026-12-17 to reset everyone's saved dive when dive 7 changed
  let inDive = false;
  let diveClock = 0;
  const DIVE = {
    phase: 'idle', pack: null, index: 0, used: new Set(), rows: [], total: 0,
    deadline: 0, startedAt: 0, error: '', flash: '', tick: 0, gap: 0,
    viewDate: '', shareRec: null, shown: 0, land: 0,
  };

  function hashSeed(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function mulberry32(seed) {
    let a = seed >>> 0;
    return () => {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function seededShuffle(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function localDateKey(d) {
    const dt = d || new Date();
    return dt.getFullYear() + '-' + String(dt.getMonth() + 1).padStart(2, '0') + '-' + String(dt.getDate()).padStart(2, '0');
  }
  function msUntilMidnight() {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth(), n.getDate() + 1) - n;
  }
  function partsOf(p) {
    if (p._parts) return p._parts;
    const tokens = String(p.name).split(/\s+/).filter(Boolean);
    const letters = (s) => (String(s).match(/[A-Za-z]/g) || []).join('');
    const first = tokens[0] || '';
    const last = tokens.slice(1).join(' ');
    p._parts = { first, last, firstLetters: letters(first), lastLetters: letters(last), fullLetters: letters(p.name) };
    return p._parts;
  }
  const NEW_PROMPTS_FROM = '2026-12-20';
  let firstCounts = null;
  function firstNameCounts() {
    if (firstCounts) return firstCounts;
    firstCounts = new Map();
    people.forEach((q) => { const k = partsOf(q).firstLetters.toLowerCase(); if (k) firstCounts.set(k, (firstCounts.get(k) || 0) + 1); });
    return firstCounts;
  }
  function letterRule(which, L) {
    const first = which === 'first';
    return {
      id: which + ':' + L,
      letter: L,
      text: first
        ? `Name a student whose first name starts with ${L}`
        : `Name a student whose last name starts with ${L}`,
      test: (p) => ((first ? partsOf(p).firstLetters : partsOf(p).lastLetters)[0] || '').toUpperCase() === L,
    };
  }
  const TRAIT_RULES = [
    { id: 'double', text: 'Name a student who has a double letter in their name (like ll, nn, tt)', test: (p) => /(.)\1/i.test(partsOf(p).fullLetters) },
    { id: 'short', text: 'Name a student with a short first name (4 letters or fewer)', test: (p) => { const n = partsOf(p).firstLetters.length; return n > 0 && n <= 4; } },
    { id: 'long', text: 'Name a student with a long last name (8+ letters)', test: (p) => partsOf(p).lastLetters.length >= 8 },
    { id: 'compound', text: 'Name a student with a hyphenated or multi-word last name', test: (p) => { const last = partsOf(p).last; return last.includes('-') || last.includes(' '); } },
    { id: 'vowel', text: 'Name a student whose first name ends in a vowel', test: (p) => /[aeiou]$/i.test(partsOf(p).firstLetters) },
    { id: 'same', text: 'Name a student whose first & last name start with the same letter', test: (p) => { const a = partsOf(p); return !!(a.firstLetters[0] && a.lastLetters[0] && a.firstLetters[0].toLowerCase() === a.lastLetters[0].toLowerCase()); } },
    // v2.4 prompts. `from` keeps them out of Daily Dives before that date, so today's
    // and past dives keep the prompts everyone already played.
    { id: 'bookend', from: NEW_PROMPTS_FROM, text: 'Name a student whose first name starts and ends with the same letter (like Anna)', test: (p) => { const f = partsOf(p).firstLetters.toLowerCase(); return f.length > 1 && f[0] === f[f.length - 1]; } },
    { id: 'twin', from: NEW_PROMPTS_FROM, text: 'Name a student who shares a first name with someone else in the yearbook', test: (p) => (firstNameCounts().get(partsOf(p).firstLetters.toLowerCase()) || 0) > 1 },
    { id: 'qxz', from: NEW_PROMPTS_FROM, text: 'Name a student with a Q, X or Z in their name', test: (p) => /[qxz]/i.test(partsOf(p).fullLetters) },
    { id: 'no-e', from: NEW_PROMPTS_FROM, text: 'Name a student with no letter E anywhere in their name', test: (p) => !/e/i.test(partsOf(p).fullLetters) },
    { id: 'has-y', from: NEW_PROMPTS_FROM, text: 'Name a student with a Y in their name', test: (p) => /y/i.test(partsOf(p).fullLetters) },
    { id: 'last-vowel', from: NEW_PROMPTS_FROM, text: 'Name a student whose last name ends in a vowel', test: (p) => /[aeiou]$/i.test(partsOf(p).lastLetters) },
    { id: 'long-first', from: NEW_PROMPTS_FROM, text: 'Name a student with a long first name (7+ letters)', test: (p) => partsOf(p).firstLetters.length >= 7 },
    { id: 'five-first', from: NEW_PROMPTS_FROM, text: 'Name a student whose first name is exactly 5 letters', test: (p) => partsOf(p).firstLetters.length === 5 },
    { id: 'short-last', from: NEW_PROMPTS_FROM, text: 'Name a student with a short last name (5 letters or fewer)', test: (p) => { const n = partsOf(p).lastLetters.length; return n > 0 && n <= 5; } },
    { id: 'same-len', from: NEW_PROMPTS_FROM, text: 'Name a student whose first and last name have the same number of letters', test: (p) => { const a = partsOf(p); return a.firstLetters.length > 0 && a.firstLetters.length === a.lastLetters.length; } },
    { id: 'ends-y', from: NEW_PROMPTS_FROM, text: 'Name a student whose first name ends in Y or IE (like Riley or Katie)', test: (p) => /(y|ie)$/i.test(partsOf(p).firstLetters) },
    { id: 'one-vowel', from: NEW_PROMPTS_FROM, text: 'Name a student whose first name has just one vowel (A, E, I, O, U; Y doesn\'t count)', test: (p) => (partsOf(p).firstLetters.match(/[aeiou]/gi) || []).length === 1 },
    { id: 'boy', from: NEW_PROMPTS_FROM, text: 'Name a boy in the yearbook', test: (p) => p.gender.includes('b') },
    { id: 'girl', from: NEW_PROMPTS_FROM, text: 'Name a girl in the yearbook', test: (p) => p.gender.includes('g') },
    { id: 'all-vowels', from: NEW_PROMPTS_FROM, text: 'Name a student whose full name uses all five vowels: A, E, I, O and U', test: (p) => { const s = partsOf(p).fullLetters.toLowerCase(); return [...'aeiou'].every((v) => s.includes(v)); } },
  ];
  // Deep Cut ~15%, Rare ~30%, Schooler ~35%, Plankton ~20%. At least one Plankton when anyone remains.
  function bucketCounts(n) {
    if (n <= 0) return { 4: 0, 3: 0, 2: 0, 1: 0 };
    if (n === 1) return { 4: 0, 3: 0, 2: 0, 1: 1 };
    const spec = [{ tier: 4, pct: 0.15 }, { tier: 3, pct: 0.30 }, { tier: 2, pct: 0.35 }, { tier: 1, pct: 0.20 }];
    const rows = spec.map((s) => {
      const exact = s.pct * n;
      return { tier: s.tier, exact, count: Math.floor(exact), frac: exact - Math.floor(exact) };
    });
    let used = rows.reduce((s, r) => s + r.count, 0);
    if (rows[3].count < 1) { rows[3].count = 1; used += 1; }
    while (used > n) {
      let donor = null;
      for (const r of rows) if (r.tier !== 1 && r.count > 0 && (!donor || r.count > donor.count)) donor = r;
      if (!donor) break;
      donor.count -= 1; used -= 1;
    }
    const byFrac = rows.slice().sort((a, b) => b.frac - a.frac || a.tier - b.tier);
    let guard = 0;
    while (used < n && guard < 8) { byFrac[guard % byFrac.length].count += 1; used += 1; guard += 1; }
    const out = { 4: 0, 3: 0, 2: 0, 1: 0 };
    rows.forEach((r) => { out[r.tier] = r.count; });
    return out;
  }
  function normalizeTiers(eligible, seed) {
    const ranked = eligible.map((p) => ({ p, rank: p.baseRank, tie: hashSeed(seed + ':tie:' + p.key) }));
    ranked.sort((a, b) => (b.rank - a.rank) || (a.tie - b.tie));
    const top = ranked[0].rank;
    const tied = ranked.filter((d) => d.rank === top);
    const pick = tied[hashSeed(seed + ':krill') % tied.length];
    const rest = ranked.filter((d) => d.p !== pick.p);
    const counts = bucketCounts(rest.length);
    const tiers = new Map();
    tiers.set(pick.p.key, { tier: 5, points: 100 });
    let i = 0;
    for (const tier of [4, 3, 2, 1]) {
      for (let k = 0; k < counts[tier]; k++) {
        tiers.set(rest[i].p.key, { tier, points: DIVE_POINTS[tier] });
        i++;
      }
    }
    while (i < rest.length) { tiers.set(rest[i].p.key, { tier: 1, points: 10 }); i++; }
    return tiers;
  }
  function pickRules(dateKey, count) {
    const rng = mulberry32(hashSeed('pool:' + dateKey));
    const traits = seededShuffle(TRAIT_RULES.filter((r) => (!r.from || dateKey >= r.from) && people.filter(r.test).length >= 12), rng);
    const letters = [];
    for (const L of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      if (people.filter((p) => (partsOf(p).firstLetters[0] || '').toUpperCase() === L).length >= 12) letters.push(letterRule('first', L));
      if (people.filter((p) => (partsOf(p).lastLetters[0] || '').toUpperCase() === L).length >= 12) letters.push(letterRule('last', L));
    }
    const letterBag = seededShuffle(letters, rng);
    const picked = [];
    const usedL = new Set();
    const spare = [];
    const takeTrait = () => { const r = traits.pop(); if (r) picked.push(r); return !!r; };
    const takeLetter = () => {
      while (letterBag.length) {
        const r = letterBag.pop();
        if (usedL.has(r.letter)) { spare.push(r); continue; }
        usedL.add(r.letter);
        picked.push(r);
        return true;
      }
      return false;
    };
    let wantTrait = rng() < 0.5;
    while (picked.length < count) {
      const ok = wantTrait ? (takeTrait() || takeLetter()) : (takeLetter() || takeTrait());
      if (!ok) break;
      wantTrait = !wantTrait;
    }
    while (picked.length < count && spare.length) picked.push(spare.pop());
    while (picked.length < count && traits.length) picked.push(traits.pop());
    return picked;
  }
  function buildDaily(dateKey) {
    const rules = pickRules(dateKey, 7);
    const dives = rules.map((rule, i) => {
      const eligible = people.filter(rule.test);
      return {
        n: i + 1, prompt: rule.text, id: rule.id, final: false,
        keys: new Set(eligible.map((p) => p.key)),
        tiers: normalizeTiers(eligible, dateKey + ':' + rule.id),
      };
    });
    return { date: dateKey, dives };
  }
  function diverRank(total) {
    const avg = total / 7;
    if (avg >= 92.5) return 5;
    if (avg >= 72.5) return 4;
    if (avg >= 45) return 3;
    if (avg >= 20) return 2;
    return 1;
  }
  function rankInk(tier) { return tier === 3 || tier === 4 ? '#fff' : '#142033'; }
  function judgeDive(dive, text, used) {
    const m = findMatch(text, people);
    if (m && m.needFullName) return { error: 'Need first & last name!' };
    if (m && m.ambiguous) return { error: 'More than one person by that name!' };
    if (!m || !m.key) return { error: 'Not in the yearbook!' };
    if (!dive.final && (!dive.keys || !dive.keys.has(m.key))) return { error: "Doesn't match this prompt!" };
    if (used.has(m.key)) return { error: 'Already used!' };
    if (dive.final) {
      if (m.krillion) {
        if (m.key === dive.gold) return { ok: true, name: m.name, key: m.key, tier: 5, points: 100 };
        return { ok: true, name: m.name, key: m.key, tier: 4, points: 85 };
      }
      const tier = tierOf(m.baseRarity) + 1;
      return { ok: true, name: m.name, key: m.key, tier, points: fillFor(m.baseRarity) };
    }
    const t = dive.tiers.get(m.key);
    if (!t) return { error: "Doesn't match this prompt!" };
    return { ok: true, name: m.name, key: m.key, tier: t.tier, points: t.points };
  }

  // ───────── puffer party category prompts ─────────
  // Reuse Daily Dive's letter/trait rules. Party rounds need a bigger remaining pool
  // so several players can answer before the fuse pops, even after names are used.
  const ANY_RULE = { id: 'any', text: PROMPT, test: () => true, any: true };
  const PARTY_MIN_START = 12;
  function partyNeed(g) {
    const n = g && g.pl ? g.pl.length : 2;
    return Math.max(16, n * 2);
  }
  function partyCatalog() {
    const rules = [];
    for (const L of 'ABCDEFGHIJKLMNOPQRSTUVWXYZ') {
      const first = letterRule('first', L);
      const last = letterRule('last', L);
      if (people.filter(first.test).length >= PARTY_MIN_START) rules.push(first);
      if (people.filter(last.test).length >= PARTY_MIN_START) rules.push(last);
    }
    TRAIT_RULES.forEach((r) => { if (people.filter(r.test).length >= PARTY_MIN_START) rules.push(r); });
    return rules;
  }
  function ruleFromId(id) {
    if (!id || id === 'any') return ANY_RULE;
    const letter = /^(first|last):([A-Z])$/.exec(id);
    if (letter) return letterRule(letter[1], letter[2]);
    return TRAIT_RULES.find((r) => r.id === id) || ANY_RULE;
  }
  function remainingFor(rule, used) {
    const skip = used || new Set();
    return people.filter((p) => !skip.has(p.key) && (!rule || rule.any || rule.test(p)));
  }
  function promptsMode(g) {
    return g && g.opts && g.opts.prompts === 'classic' ? 'classic' : 'category';
  }
  function partySeed(g, ruleId) {
    return String(g.ep || 0) + ':' + String(g.game || 0) + ':' + String(ruleId || 'any');
  }
  function diveCounts(rows) {
    const counts = [0, 0, 0, 0, 0, 0];
    (rows || []).forEach((r) => {
      if (r.missed || !r.tier) counts[0]++;
      else if (r.tier >= 1 && r.tier <= 5) counts[r.tier]++;
    });
    return counts;
  }
  function diveShareText(rec) {
    const rows = rec.rows || [];
    const squares = rows.map((r) => (r.missed || !r.tier ? '⬛' : (DIVE_SQ[r.tier] || '⬛'))).join('');
    const counts = diveCounts(rows);
    const dist = [];
    for (let t = 1; t <= 5; t++) if (counts[t]) dist.push(DIVE_SQ[t] + '×' + counts[t]);
    if (counts[0]) dist.push('⬛×' + counts[0]);
    const rank = TIERS[(rec.rank || diverRank(rec.total)) - 1] || 'Plankton';
    const hit = rows.filter((r) => !r.missed && r.tier).length;
    const gold = rows.some((r) => r.tier === 5) ? ' · 🌟 struck gold' : '';
    return `🤿 Marauder Madness Daily Dive #${diveNumber(rec.date)}\n${squares}\n${rec.total}m deep · ${rank} diver\n${hit}/7 found${gold}\n\nCan you dive deeper? ${DIVE_URL}`;
  }
  // Dive #1 is the day Daily Dive shipped. The link opens straight into today's dive.
  const DIVE_URL = 'https://joshuam0y.github.io/marauder-madness/#daily';
  function diveNumber(dateKey) {
    const [y, m, d] = String(dateKey).split('-').map(Number);
    return Math.max(1, Math.round((Date.UTC(y, m - 1, d) - Date.UTC(2026, 11, 17)) / 86400000) + 1);
  }
  function loadDive(date) {
    const all = ls.get(DIVE_KEY) || {};
    const rec = all[date];
    return rec && rec.date === date ? rec : null;
  }
  function persistDive(done) {
    const date = DIVE.pack.date;
    const all = ls.get(DIVE_KEY) || {};
    const rec = {
      date, done: !!done, total: DIVE.total, rank: diverRank(DIVE.total),
      rows: DIVE.rows, used: [...DIVE.used], index: DIVE.rows.length,
      startedAt: done ? 0 : DIVE.startedAt,
    };
    all[date] = rec;
    const keys = Object.keys(all).sort();
    while (keys.length > 10) delete all[keys.shift()];
    ls.set(DIVE_KEY, all);
    return rec;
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
  const ST = {
    char: null, role: '', code: '', net: null, g: null, h: {}, seat: -1, tok: '', toks: [], name: '',
    beat: 0, err: '', timer: 0, seen: null, typing: null, typAt: 0,
    chat: [], chatSeen: new Set(), chatOpen: false, chatUnread: 0,
  };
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
    resetChat();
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

  // Room chat rides the host relay: guests send t:'chat', the host keeps the last 50 and broadcasts them.
  function chatStamp(ts) {
    const d = new Date(ts);
    let h = d.getHours();
    const m = String(d.getMinutes()).padStart(2, '0');
    const ap = h >= 12 ? 'pm' : 'am';
    h = h % 12 || 12;
    return h + ':' + m + ap;
  }
  function cleanChat(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = String(raw.id || '').slice(0, 48);
    const text = String(raw.text || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    const name = cleanName(raw.name) || 'Player';
    if (!id || !text) return null;
    const ts = Number(raw.ts);
    const hue = Number(raw.hue);
    return { id, name, text, ts: Number.isFinite(ts) ? ts : Date.now(), hue: Number.isFinite(hue) ? ((hue % 360) + 360) % 360 : 200 };
  }
  function renderChat() {
    const log = $('#chat-log');
    const badge = $('#chat-badge');
    if (!log || !badge) return;
    const stick = log.scrollHeight - log.scrollTop - log.clientHeight < 48;
    if (!ST.chat.length) log.innerHTML = '<p class="chat-empty">No messages yet.</p>';
    else {
      log.innerHTML = ST.chat.map((m) => `
        <div class="chat-msg" style="--h:${m.hue}">
          <div class="chat-meta"><b>${esc(m.name)}</b><time>${esc(chatStamp(m.ts))}</time></div>
          <p>${esc(m.text)}</p>
        </div>`).join('');
      if (stick) log.scrollTop = log.scrollHeight;
    }
    if (ST.chatUnread > 0 && !ST.chatOpen) {
      badge.textContent = ST.chatUnread > 9 ? '9+' : String(ST.chatUnread);
      badge.classList.remove('hidden');
    } else badge.classList.add('hidden');
  }
  function pushChat(msg, opts) {
    opts = opts || {};
    if (!msg || !msg.id || ST.chatSeen.has(msg.id)) return;
    ST.chatSeen.add(msg.id);
    ST.chat.push(msg);
    if (ST.chat.length > 50) ST.chat.splice(0, ST.chat.length - 50);
    if (!opts.history && !opts.mine && !ST.chatOpen) ST.chatUnread++;
    renderChat();
  }
  function applyChatPanel() {
    const panel = $('#chat-panel');
    const toggle = $('#chat-toggle');
    const input = $('#chat-input');
    const open = !!ST.chatOpen;
    if (panel) { panel.hidden = !open; panel.classList.toggle('hidden', !open); }
    if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (input) input.tabIndex = open ? 0 : -1;
    renderChat();
  }
  function setChatOpen(open) {
    const next = !!open;
    if (!next) {
      const input = $('#chat-input');
      if (input && document.activeElement === input) input.blur();
    } else ST.chatUnread = 0;
    ST.chatOpen = next;
    applyChatPanel();
  }
  function resetChat() {
    ST.chat = [];
    ST.chatSeen = new Set();
    ST.chatUnread = 0;
    ST.chatOpen = false;
    const input = $('#chat-input');
    if (input) {
      if (document.activeElement === input) input.blur();
      input.value = '';
    }
    applyChatPanel();
  }
  function syncChatDock() {
    const root = $('#chat');
    if (!root) return;
    const inRoom = !!(ST.role && ST.g && (current === 'lobby' || current === 'game') && !inDive);
    root.classList.toggle('hidden', !inRoom);
    root.hidden = !inRoom;
    if (!inRoom) {
      const input = $('#chat-input');
      if (input && document.activeElement === input) input.blur();
      return;
    }
    const screen = el.screens[current];
    const actions = screen && screen.querySelector('.top-actions');
    const header = screen && screen.querySelector('.topbar');
    if (actions) { if (actions.firstElementChild !== root) actions.prepend(root); }
    else if (header && root.previousElementSibling !== header) header.after(root);
    applyChatPanel();
  }
  function submitChat(raw) {
    const text = String(raw || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    if (!text || !ST.g || !ST.role) return;
    if (mySeat() < 0) { toast('You can read chat while you watch.'); return; }
    const id = newTok().replace(/[^a-z0-9]/gi, '').slice(0, 40) || String(Date.now());
    const seat = mySeat();
    const p = ST.g.pl[seat];
    if (isHost()) {
      const msg = { id, name: p.name, text, ts: Date.now(), hue: p.hue };
      pushChat(msg, { mine: true });
      send({ t: 'chat', relay: 1, msg });
      return;
    }
    pushChat({ id, name: p.name, text, ts: Date.now(), hue: p.hue }, { mine: true });
    send({ t: 'chat', tok: ST.tok, id, text });
  }
  function hostAcceptChat(m) {
    const text = String(m.text || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    const id = String(m.id || '').slice(0, 48);
    if (!text || !id || ST.chatSeen.has(id) || !ST.g) return;
    const i = ST.toks.indexOf(m.tok);
    if (i < 0 || !ST.g.pl[i]) return;
    const p = ST.g.pl[i];
    const msg = { id, name: p.name, text, ts: Date.now(), hue: p.hue };
    pushChat(msg, { mine: i === mySeat() });
    send({ t: 'chat', relay: 1, msg });
  }
  function sendChatLog(tok) {
    if (!tok) return;
    send({ t: 'chatlog', tok, msgs: ST.chat.slice(-50) });
  }
  function onChat(m) {
    if (m.t === 'chatlog') {
      if (ST.role === 'guest' && m.tok === ST.tok && Array.isArray(m.msgs)) {
        m.msgs.slice(-50).forEach((msg) => { const c = cleanChat(msg); if (c) pushChat(c, { history: true }); });
      }
      return;
    }
    if (!ST.role) return;
    if (m.relay) {
      const msg = cleanChat(m.msg);
      if (msg) pushChat(msg);
      return;
    }
    if (isHost()) hostAcceptChat(m);
  }

  function onMsg(m) {
    if (m.t === 'typ') { ST.typing = { seat: m.seat, x: String(m.x || '').slice(0, 40), k: m.k }; drawStatus(); return; }
    if (m.t === 'chat' || m.t === 'chatlog') { onChat(m); return; }
    if (isHost()) {
      const g = ST.g; if (!g) return;
      if (m.t === 'hello' && typeof m.tok === 'string' && m.tok) {
        let i = ST.toks.indexOf(m.tok);
        if (i < 0 && g.phase === 'lobby' && g.pl.length < MAXP) {
          let nm = cleanName(m.name) || 'Player';
          if (g.pl.some((p) => p.name.toLowerCase() === nm.toLowerCase())) nm = nm.slice(0, 14) + ' 2';
          ST.toks.push(m.tok); g.pl.push({ name: nm, hue: hueFor(g.pl.length), char: validChar(m.char), ready: !!m.char }); g.v++; i = g.pl.length - 1;
          sfx.join();
          send({ t: 'seat', tok: m.tok, seat: i }); sendChatLog(m.tok); commit(); return;
        }
        send({ t: 'seat', tok: m.tok, seat: i }); // -1: game is on or room is full, so watch
        sendChatLog(m.tok);
        if (m.v !== g.v) broadcast();
      } else if (m.t === 'act' && m.a && typeof m.a === 'object') {
        const i = ST.toks.indexOf(m.tok); if (i < 0) return;
        if (m.a.a === 'answer') { const err = hostAnswer(i, String(m.a.text || '').slice(0, 40)); if (err) send({ t: 'err', tok: m.tok, m: err }); }
        else if (m.a.a === 'leave' && g.phase === 'lobby' && i !== hostSeatOf(g)) drop(i);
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
      opts: { lives: ls.get('yp-lives') || 2, fuse: ls.get('yp-fuse') || 'normal', prompts: ls.get('yp-prompts') || 'category' },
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
    const g = ST.g, h = ST.h;
    const used = h.usedKeys || new Set();
    if (promptsMode(g) === 'classic') {
      h.last = ANY_RULE;
      return ANY_RULE;
    }
    const need = partyNeed(g);
    const healthy = (rule) => rule && (rule.any || remainingFor(rule, used).length >= need);
    if (!h.queue || !h.queue.length) {
      const bag = shuffle(partyCatalog().filter((r) => remainingFor(r, used).length >= need));
      // Occasional any-student round so the original prompt still shows up.
      if (bag.length) bag.splice(Math.floor(Math.random() * (bag.length + 1)), 0, ANY_RULE);
      else bag.push(ANY_RULE);
      h.queue = bag;
      if (h.queue.length > 1 && h.last && h.queue[0] && h.queue[0].id === h.last.id) h.queue.push(h.queue.shift());
    }
    while (h.queue.length) {
      const rule = h.queue.shift();
      if (healthy(rule) || (rule && rule.any && remainingFor(ANY_RULE, used).length)) {
        h.last = rule;
        return rule;
      }
    }
    h.last = ANY_RULE;
    return ANY_RULE;
  }
  function setCat(rule) {
    const g = ST.g, h = ST.h;
    if (!h.usedKeys) h.usedKeys = new Set();
    const picked = rule || ANY_RULE;
    const classic = promptsMode(g) === 'classic';
    const category = !classic && picked && !picked.any;
    h.rule = category ? picked : ANY_RULE;
    h.cat = { name: h.rule.text, answers: category ? people.filter(h.rule.test) : people };
    if (category) {
      h.catSeed = partySeed(g, h.rule.id);
      h.tiers = normalizeTiers(people.filter(h.rule.test), h.catSeed);
    } else {
      h.catSeed = '';
      h.tiers = null;
    }
    const left = remainingFor(h.rule, h.usedKeys).length;
    g.cat = {
      t: h.rule.text,
      id: h.rule.id,
      n: h.cat.answers.length,
      left,
      mode: classic ? 'classic' : (category ? 'category' : 'any'),
    };
  }
  function refreshCatLeft() {
    const g = ST.g, h = ST.h;
    if (!g || !g.cat) return;
    if (!h.usedKeys) h.usedKeys = new Set();
    const rule = g.cat.mode === 'category' ? (h.rule || ruleFromId(g.cat.id)) : ANY_RULE;
    const left = remainingFor(rule, h.usedKeys).length;
    g.cat.left = left;
    if (g.cat.mode === 'category' && left <= 0) {
      const remain = remainingFor(ANY_RULE, h.usedKeys).length;
      h.rule = ANY_RULE;
      h.tiers = null;
      h.catSeed = '';
      h.cat = { name: ANY_RULE.text, answers: people };
      g.cat = {
        t: remain ? 'No names left for that prompt. Name anyone still unused' : 'No unused classmates left',
        id: 'any',
        n: people.length,
        left: remain,
        mode: 'open',
      };
    }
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
    g.round = 0; g.winner = -1; g.pop = null; g.heat = 0; g.cat = null; g.used = []; g.cleared = 0;
    // There is no solo mode. Every real game (2+ players) spins for the opening seat.
    // The fuse is not armed here: hostTick calls newRound only after the wheel lands.
    g.turn = Math.floor(Math.random() * g.pl.length);
    const sliceDeg = 360 / g.pl.length;
    g.spin = { n: ((g.spin && g.spin.n) || 0) + 1, seat: g.turn, off: ((Math.random() - 0.5) * 16) / sliceDeg };
    g.phase = 'spin';
    ST.h = { queue: [], usedKeys: new Set(), krillion: rollKrillion(), spinUntil: Date.now() + SPIN_MS + SPIN_HOLD };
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
    if (!h.usedKeys) h.usedKeys = new Set();
    const miss = (msg) => { g.miss = { n: (g.miss ? g.miss.n : 0) + 1, seat, text, msg }; g.v++; commit(); return ''; };
    // Match against the full roster first so a real classmate who misses the prompt
    // gets a category message instead of "isn't in the yearbook."
    const m = findMatch(text, people);
    if (m && m.needFullName) return miss('Need first & last name!');
    if (m && m.ambiguous) return miss('More than one person by that name. Add a last name.');
    if (!m || !m.key) return miss(`"${text}" isn't in the yearbook.`);
    if (h.usedKeys.has(m.key)) return miss(`${m.name} was already said!`);
    const catMode = g.cat && g.cat.mode;
    if (catMode === 'category') {
      const rule = h.rule || ruleFromId(g.cat.id);
      if (!rule.test(m)) return miss(`${m.name} is in the yearbook, but doesn't fit this prompt.`);
    }
    let tIndex, gain;
    if (catMode === 'category' && h.tiers && h.tiers.has(m.key)) {
      const info = h.tiers.get(m.key);
      tIndex = Math.max(0, Math.min(4, (info.tier || 1) - 1));
      gain = info.points || FILL[tIndex];
    } else {
      tIndex = tierOf(m.rarity);
      gain = fillFor(m.rarity);
    }
    h.usedKeys.add(m.key); g.used.push({ n: m.name, t: tIndex });
    const p = g.pl[seat];
    p.bar += gain; let life = false;
    if (p.bar >= BAR_MAX) { if (p.lives < HEART_CAP) { p.bar -= BAR_MAX; p.lives++; life = true; } else p.bar = BAR_MAX; }
    g.bonus = { n: (g.bonus ? g.bonus.n : 0) + 1, seat, name: m.name, life, t: tIndex };
    g.turn = nextAlive(g, seat);
    refreshCatLeft();
    const now = Date.now();
    if (h.end - now < FLOOR) h.end = now + FLOOR;
    g.v++; commit(); return '';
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
    return {
      used: [...(h.usedKeys || [])], krillion: h.krillion || '', total: h.total || 0, end: h.end || 0,
      resume: h.resume || 0, spinUntil: h.spinUntil || 0,
      catId: (h.rule && h.rule.id) || (ST.g && ST.g.cat && ST.g.cat.id) || 'any',
      catSeed: h.catSeed || '',
      catMode: (ST.g && ST.g.cat && ST.g.cat.mode) || '',
      queue: (h.queue || []).map((r) => r.id),
      lastId: (h.last && h.last.id) || '',
    };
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
    const g = ST.g;
    const catMode = src.catMode || (g && g.cat && g.cat.mode) || (promptsMode(g) === 'classic' ? 'classic' : 'any');
    const catId = src.catId || (g && g.cat && g.cat.id) || 'any';
    const rule = catMode === 'category' ? ruleFromId(catId) : ANY_RULE;
    const catSeed = src.catSeed || (g && catMode === 'category' ? partySeed(g, rule.id) : '');
    const tiers = catMode === 'category' && rule && !rule.any ? normalizeTiers(people.filter(rule.test), catSeed) : null;
    const cat = { name: (g && g.cat && g.cat.t) || rule.text, answers: catMode === 'category' ? people.filter(rule.test) : people };
    const queue = Array.isArray(src.queue) ? src.queue.map(ruleFromId) : [];
    return {
      usedKeys: used, krillion: src.krillion || '', total: src.total || 0, end: src.end || 0,
      resume: src.resume || 0, spinUntil: src.spinUntil || 0, cat, rule, tiers, catSeed,
      queue, last: src.lastId ? ruleFromId(src.lastId) : rule,
    };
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
    if (ST.g && ST.g.phase === 'lobby') { if (isHost()) setChar(mySeat(), ST.char); else send({ t: 'act', tok: ST.tok, a: { a: 'char', c: ST.char } }); }
    draw();
  }
  const wins = () => Number(ls.get('yp-wins')) || 0;
  function charGrid(box, sel) {
    const w = wins();
    box.innerHTML = CHARS.map((c, i) => {
      const locked = w < c.wins;
      return `<button type="button" class="char${c.id === sel ? ' on' : ''}${locked ? ' locked' : ''}" data-c="${c.id}"${locked ? ' aria-disabled="true"' : ''}>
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
    resetChat();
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
    screens: { home: $('#home'), lobby: $('#lobby'), game: $('#game'), dive: $('#dive') },
    name: $('#name'), code: $('#code'), rejoin: $('#rejoin'), homeNet: $('#home-net'),
    lobbyCode: $('#lobby-code'), lobbyNet: $('#lobby-net'), lobbyCount: $('#lobby-count'), lobbyPlayers: $('#lobby-players'),
    lobbySettings: $('#lobby-settings'), lobbyOpts: $('#lobby-opts'), start: $('#start'), lobbyWait: $('#lobby-wait'),
    lives: $('#opt-lives'), fuse: $('#opt-fuse'), prompts: $('#opt-prompts'),
    roomTag: $('#room-tag'), round: $('#round-label'), category: $('#category'), left: $('#left-count'),
    arena: $('#arena'), seats: $('#seats'), move: $('#puffer-move'), wrap: $('#puffer-wrap'), body: $('#body'), burst: $('#burst'),
    status: $('#status'), form: $('#answer-form'), answer: $('#answer'), feedback: $('#feedback'),
    used: $('#used'), gameNet: $('#game-net'), overlay: $('#overlay'), modal: $('#modal'), toast: $('#toast'), mute: $('#mute'),
  };

  let current = '';
  function show(name) {
    if (current !== name) {
      current = name;
      Object.entries(el.screens).forEach(([k, s]) => { if (s) s.classList.toggle('active', k === name); });
      window.scrollTo(0, 0);
    }
    const live = name === 'game';
    document.documentElement.classList.toggle('live-game', live);
    document.body.classList.toggle('live-game', live);
    if (!live) hideNamePop();
    syncChatDock();
  }

  function netLine() {
    if (!ST.role) return '';
    const up = ST.net && ST.net.up;
    if (ST.err) return `<span class="bad">${esc(ST.err)}</span>`;
    if (!up) return `Connecting to room ${esc(ST.code)}…`;
    return isHost() ? `<span class="ok">● Room ${esc(ST.code)} is open</span>` : `<span class="ok">● In room ${esc(ST.code)}</span>`;
  }

  function draw() {
    if (inDive) return;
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
    const sub = $('#daily-sub');
    if (sub) {
      const saved = loadDive(localDateKey());
      if (saved && saved.done) sub.textContent = `Done today · ${saved.total} depth`;
      else if (saved) sub.textContent = "Resume today's dive";
      else sub.textContent = '7 timed prompts · one run a day';
    }
  }

  function drawLobby(g) {
    const meP = g.pl[mySeat()], needPick = !!meP && !meP.ready;
    $('#lobby-pick').classList.toggle('hidden', !needPick);
    if (needPick) { charGrid($('#lobby-grid'), null); $('#lobby-wins').textContent = winsLine(); }
    el.lobbyCode.textContent = ST.code;
    el.lobbyNet.innerHTML = netLine();
    paintNameChip($('#lobby-name'));
    el.lobbyCount.textContent = `Players ${g.pl.length} of ${MAXP}`;
    const hs = hostSeatOf(g);
    const me = mySeat();
    el.lobbyPlayers.innerHTML = g.pl.map((p, i) => `
      <li style="--h:${p.hue}">
        <span class="av-sm fr${charIdx(p.char)}">${charOf(p.char).icon}</span>
        ${i === me ? `<button type="button" class="name-hit" data-rename aria-label="Change your name">${esc(p.name)} ✎</button>` : `<b>${esc(p.name)}</b>`}
        ${p.ready ? '' : '<small class="picking">PICKING…</small>'}${i === hs ? '<small>HOST</small>' : ''}${i === me ? '<small class="you">YOU</small>' : ''}
        ${isHost() && i !== hs ? `<button type="button" class="make-host" data-host="${i}">Make host</button><button type="button" class="remove" data-kick="${i}" aria-label="Remove ${esc(p.name)}">✕</button>` : ''}
      </li>`).join('');
    el.lobbySettings.classList.toggle('hidden', !isHost());
    const promptMode = g.opts.prompts === 'classic' ? 'classic' : 'category';
    el.lives.value = String(g.opts.lives); el.fuse.value = g.opts.fuse;
    if (el.prompts) el.prompts.value = promptMode;
    if (el.lives._sync) { el.lives._sync(); el.fuse._sync(); if (el.prompts && el.prompts._sync) el.prompts._sync(); }
    el.lobbyOpts.textContent = isHost() ? '' : `${g.opts.lives} heart${g.opts.lives === 1 ? '' : 's'} each · ${g.opts.fuse} fuse · ${promptMode === 'classic' ? 'any student' : 'category questions'}`;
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
      if (seen.game) { el.answer.value = ''; el.feedback.innerHTML = ''; feed.kind = ''; hideNamePop(); }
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
      const left = Number.isFinite(g.cat.left) ? g.cat.left : Math.max(0, (g.cat.n || people.length) - g.used.length);
      el.left.textContent = g.cat.mode === 'classic'
        ? `${g.used.length} said · no repeats this game`
        : `${left} left · ${g.used.length} said · no repeats this game`;
    } else if (g.phase === 'spin') {
      el.category.textContent = 'Who goes first?';
      el.left.textContent = '';
    }

    drawSeats(g, me);

    // Names stay in g.used for repeat checks and sync. Don't paint a running history.
    if (el.used) el.used.replaceChildren();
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
    el.answer.placeholder = mine ? 'Name a classmate…' : 'Prefire ready. Pass on your turn';
    el.answer.enterKeyHint = mine ? 'send' : 'done';
    el.arena.classList.toggle('mine', mine);
    const turnKey = g.round + ':' + g.turn + ':' + (g.used ? g.used.length : 0) + ':' + g.cleared + ':' + g.phase;
    if (seen.turnKey !== turnKey) {
      if (mine) {
        setTimeout(() => {
          if (document.activeElement && document.activeElement.id === 'chat-input') return;
          if (el.modal.dataset.kind !== 'name' && g.phase === 'play' && g.turn === mySeat()) el.answer.focus({ preventScroll: true });
        }, 40);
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
      setTimeout(() => { if (ST.gainFx && Date.now() >= ST.gainFx.until) draw(); }, 1850);
      if (b.life) sfx.life(); else sfx.good(0.5);
      ST.gainFx = { seat: b.seat, color: tc(b.t), until: Date.now() + 1800 };
      bonusFx(b, b.seat === me);
      passFx();
      ST.catchFx = { seat: g.turn, at: Date.now() };
      showNamePop(b, me, g);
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
      // right after a correct answer the scorer's bar ring glows in the name's tier color (never a number)
      const fx = ST.gainFx && ST.gainFx.seat === i && Date.now() < ST.gainFx.until ? ST.gainFx.color : '';
      // the new holder does a little catch bounce; a negative delay keeps it smooth across redraws
      const caught = hot && ST.catchFx && ST.catchFx.seat === i ? Date.now() - ST.catchFx.at : -1;
      const catching = caught >= 0 && caught < 650;
      return `<div class="seat${catching ? ' catch' : ''}${hot ? ' hot' : ''}${p.out ? ' out' : ''}${i === me ? ' me' : ''}${fx ? ' gain' : ''}" style="left:${50 + x * 39}%;top:${50 + y * 37}%;--h:${p.hue};--bar:${Math.min(100, ((p.bar || 0) / BAR_MAX) * 100)}%${fx ? `;--ring:${fx}` : ''}${catching ? `;--cd:-${caught}ms` : ''}">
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

  function hideNamePop() {
    clearTimeout(ST.namePopT);
    const box = $('#name-pop');
    if (!box) return;
    box.classList.add('hidden');
    box.classList.remove('pop');
    box.innerHTML = '';
  }
  // Accepted names pop in the middle of the puffer so the whole room sees them.
  // pointer-events stay off, so prefire typing and Pass stay usable.
  function showNamePop(b, me, g) {
    const box = $('#name-pop');
    if (!box || !b || !b.name) return;
    const who = b.seat === me ? 'You' : (g.pl[b.seat] ? g.pl[b.seat].name : 'Player');
    box.innerHTML = `<small>${esc(who)}</small><b style="color:${tc(b.t)}">${esc(b.name)}</b>${b.life ? '<span>+1 ❤️</span>' : ''}`;
    box.classList.remove('hidden', 'pop');
    void box.offsetWidth;
    box.classList.add('pop');
    clearTimeout(ST.namePopT);
    ST.namePopT = setTimeout(hideNamePop, 1700);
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
    // screen shake + flash; harder if it blew up in your hands
    const scr = el.screens.game;
    scr.classList.remove('kaboom', 'kaboom-me'); void scr.offsetWidth;
    scr.classList.add('kaboom'); if (p.seat === me) scr.classList.add('kaboom-me');
    clearTimeout(ST.kaboomT); ST.kaboomT = setTimeout(() => scr.classList.remove('kaboom', 'kaboom-me'), 700);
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
      <div class="modal-emoji boom">💥</div>
      <h2 class="kaboom-title">KABOOM!</h2>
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
    const loot = Array.from({ length: 26 }, (_, i) => {
      const a = -Math.PI / 2 + (Math.random() - 0.5) * 2.4, d = 120 + Math.random() * 140;
      return `<i style="--x:${(Math.cos(a) * d).toFixed(0)}px;--y:${(Math.sin(a) * d).toFixed(0)}px;--r:${(Math.random() * 720 - 360).toFixed(0)}deg;--d:${(i * 0.025).toFixed(2)}s">${i % 3 ? '🪙' : i % 2 ? '✨' : '💎'}</i>`;
    }).join('');
    showModal(key, `
      ${w ? `<div class="winner-av"><span class="char-av fr${charIdx(w.char)}"><i>${charOf(w.char).icon}</i></span><b class="crown-tag" aria-hidden="true">👑</b></div>` : '<div class="modal-emoji">🏴‍☠️</div>'}
      <h2 class="over-title">${w ? esc(title) : 'Game over'}</h2>
      <p class="modal-sub">Survived ${g.round} round${g.round === 1 ? '' : 's'} · ${winsLine()}</p>
      ${unlock}
      ${isHost() ? '<button class="big" id="to-lobby">Next game: pick marauders</button>' : '<p class="modal-sub">Waiting for the host…</p>'}
      <button class="ghost" id="over-name" type="button">Change name</button>
      <button class="ghost" id="over-leave">Leave room</button>`);
    if (first) {
      // treasure spills out over the whole popup (lives on the overlay so the card doesn't clip it)
      $$('.loot').forEach((x) => x.remove());
      const box = document.createElement('div');
      box.className = 'loot'; box.setAttribute('aria-hidden', 'true'); box.innerHTML = loot;
      el.overlay.appendChild(box); setTimeout(() => box.remove(), 2200);
    }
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
  // kind: 'bad' (red edge, buzz), 'ok' (green edge), or left out to guess from the wording.
  function toast(msg, kind) {
    const k = kind || (/copied|is now the host|host now/i.test(msg) ? 'ok'
      : /first|taken|need|has to|must|letters|closed|can't|not /i.test(msg) ? 'bad' : '');
    el.toast.textContent = msg;
    el.toast.className = 'toast' + (k ? ' ' + k : '');
    void el.toast.offsetWidth;
    el.toast.classList.add('show');
    if (k === 'bad') buzz(25);
    clearTimeout(toastT);
    toastT = setTimeout(() => {
      el.toast.classList.add('out');
      toastT = setTimeout(() => { el.toast.className = 'toast hidden'; }, 220);
    }, 2600);
  }

  // Magnetic big buttons on mouse/trackpad only (ported from Starting Five's js/ui-motion.js).
  if (matchMedia('(pointer: fine)').matches && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    let mag = null;
    const unmag = () => { if (mag) { mag.style.translate = ''; mag.classList.remove('mo-mag'); mag = null; } };
    document.addEventListener('pointermove', (e) => {
      const b = e.target.closest && e.target.closest('.big:not(:disabled)');
      if (mag && mag !== b) unmag();
      if (!b) return;
      const r = b.getBoundingClientRect();
      const x = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (r.width / 2)));
      const y = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (r.height / 2)));
      mag = b; b.classList.add('mo-mag');
      b.style.translate = `${(x * 6).toFixed(1)}px ${(y * 4).toFixed(1)}px`;
    }, { passive: true });
    document.addEventListener('pointerleave', unmag);
  }

  // ───────── UI-only sheets (rules, joining a room) ─────────
  // Separate from #overlay so game-state redraws never close them.
  const sheet = { box: $('#sheet'), card: $('#sheet-card'), kind: '', watch: 0 };
  function openSheet(kind, html) {
    clearInterval(sheet.watch); sheet.watch = 0;
    sheet.kind = kind;
    sheet.card.dataset.kind = kind;
    sheet.card.innerHTML = html;
    sheet.box.classList.remove('hidden', 'closing');
    sheet.card.querySelectorAll('[data-close]').forEach((b) => b.addEventListener('click', closeSheet));
  }
  function closeSheet() {
    if (!sheet.kind) return;
    clearInterval(sheet.watch); sheet.watch = 0;
    sheet.kind = '';
    sheet.box.classList.add('closing');
    setTimeout(() => { if (!sheet.kind) { sheet.box.classList.add('hidden'); sheet.box.classList.remove('closing'); sheet.card.innerHTML = ''; } }, 180);
  }
  function openRules() {
    const tpl = $('#rules-tpl');
    openSheet('rules', `
      <button type="button" class="sheet-x" data-close aria-label="Close">✕</button>
      <div class="sheet-emoji" aria-hidden="true">🐡</div>
      <h2>How to play</h2>
      <ul class="sheet-rules">${tpl ? tpl.innerHTML : ''}</ul>
      <button type="button" class="big" data-close>Got it</button>`);
  }
  // Invite links land here: a quick card to set your name before boarding.
  function openJoinSheet(code) {
    const nm = cleanName(el.name.value);
    openSheet('join', `
      <button type="button" class="sheet-x" data-close aria-label="Close">✕</button>
      <p class="sheet-kicker">You're invited to</p>
      <div class="sheet-code">${esc(code)}</div>
      <form id="sheet-join" class="name-edit" autocomplete="off">
        <input id="sheet-name" maxlength="16" placeholder="Your name" autocomplete="off" autocapitalize="words" enterkeyhint="go" aria-label="Your name" value="${esc(nm)}">
        <button class="big" type="submit">${ST.char ? 'Board the ship' : 'Next: pick a marauder'}</button>
      </form>
      <button type="button" class="ghost" data-close>Not now</button>`);
    const input = $('#sheet-name');
    if (!nm) setTimeout(() => input.focus(), 250);
    $('#sheet-join').addEventListener('submit', (e) => {
      e.preventDefault();
      const n = cleanName(input.value);
      if (!n) { toast('Type your name first.'); input.focus(); return; }
      el.name.value = n; rememberName(n);
      el.code.value = code;
      closeSheet();
      if (needChar()) return;
      join(code);
      showBoarding(code);
    });
  }
  // While a guest connects, show a little boarding card instead of a silent wait.
  function showBoarding(code) {
    if (!ST.role || ST.g) return;
    openSheet('boarding', `
      <div class="boarding-puffer" aria-hidden="true">🐡</div>
      <h2>Boarding ${esc(code)}…</h2>
      <p class="modal-sub" id="boarding-line">Finding the ship</p>
      <button type="button" class="ghost" id="boarding-cancel">Cancel</button>`);
    $('#boarding-cancel').addEventListener('click', () => { closeSheet(); leave(); });
    const t0 = Date.now();
    sheet.watch = setInterval(() => {
      if (sheet.kind !== 'boarding') return;
      if (!ST.role || (ST.g && ST.seat >= 0) || current !== 'home') { closeSheet(); return; }
      const line = $('#boarding-line');
      if (!line) return;
      if (ST.err) line.innerHTML = `<span class="bad">${esc(ST.err)}</span>`;
      else if (Date.now() - t0 > 6000) line.textContent = 'Still looking. Is the host\'s room open?';
    }, 250);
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

  // ───────── daily dive screen ─────────
  let diveRollover = false;
  function stopDiveTick() { clearInterval(DIVE.tick); DIVE.tick = 0; }
  function stopDiveTimers() { stopDiveTick(); clearTimeout(DIVE.gap); hideDescent(); clearInterval(diveClock); diveClock = 0; }
  function paintPips() {
    const box = $('#dive-pips');
    if (!box || !DIVE.pack) return;
    box.innerHTML = DIVE.pack.dives.map((d, i) => {
      const row = DIVE.rows[i];
      let cls = 'pip';
      let style = '';
      if (row) {
        cls += row.missed ? ' miss' : ' done';
        if (!row.missed && row.tier) style = ` style="background:${TIER_COLORS[row.tier - 1]}"`;
      } else if (i === DIVE.index) cls += ' now';
      return `<i class="${cls}"${style}></i>`;
    }).join('');
  }
  function paintTimer() {
    const left = Math.max(0, DIVE.deadline - Date.now());
    const sec = Math.ceil(left / 1000);
    const num = $('#dive-timer-num');
    const bar = $('#dive-timer-bar');
    if (num) { num.textContent = String(sec); num.classList.toggle('low', sec <= 5); }
    if (bar) bar.style.transform = `scaleX(${Math.max(0, Math.min(1, left / DIVE_MS))})`;
  }
  function paintDive() {
    const play = $('#dive-play');
    const sum = $('#dive-summary');
    if (!play || !DIVE.pack) return;
    const showing = DIVE.phase === 'summary';
    play.classList.toggle('hidden', showing);
    if (sum) sum.classList.toggle('hidden', !showing);
    if (showing) return;
    const dive = DIVE.pack.dives[DIVE.index];
    if (!dive) return;
    $('#dive-count').textContent = `Dive ${Math.min(DIVE.index + 1, 7)} of 7`;
    $('#dive-prompt').textContent = dive.prompt;
    $('#dive-score').textContent = String(DIVE.shown);
    const pct = Math.max(0, Math.min(100, (DIVE.shown / 700) * 100));
    $('#dive-fill').style.width = pct + '%';
    $('#dive-diver').style.left = pct + '%';
    $('#dive-error').textContent = DIVE.error || '';
    $('#dive-flash').innerHTML = DIVE.flash || '';
    const locked = DIVE.phase !== 'prompt';
    $('#dive-input').disabled = locked;
    const btn = $('#dive-form').querySelector('button');
    if (btn) btn.disabled = locked;
    paintPips();
  }
  function pulseDepth(color) {
    const fill = $('#dive-fill');
    const diver = $('#dive-diver');
    const score = $('#dive-score');
    const pct = Math.max(0, Math.min(100, (DIVE.shown / 700) * 100));
    if (fill) { fill.style.background = color; fill.style.width = pct + '%'; }
    if (score) { score.textContent = String(DIVE.shown); score.style.color = color; }
    if (diver) {
      diver.style.left = pct + '%';
      diver.classList.remove('plunge');
      void diver.offsetWidth;
      diver.classList.add('plunge');
    }
  }
  function paintCountdown() {
    const elNext = $('#dive-next');
    if (!elNext || DIVE.phase !== 'summary') return;
    const today = localDateKey();
    if (DIVE.archive) {
      if (!diveRollover) {
        diveRollover = true;
        elNext.innerHTML = `Dive #${diveNumber(DIVE.viewDate)} · ${prettyDate(DIVE.viewDate)} <button type="button" class="pill-btn" id="dive-again">Back to today's dive</button>`;
        const again = $('#dive-again');
        if (again) again.addEventListener('click', () => { diveRollover = false; inDive = false; openDaily(); });
      }
      return;
    }
    if (DIVE.viewDate && today !== DIVE.viewDate) {
      if (!diveRollover) {
        diveRollover = true;
        elNext.innerHTML = 'A new dive is ready. <button type="button" class="pill-btn" id="dive-again">Start today\'s dive</button>';
        const again = $('#dive-again');
        if (again) again.addEventListener('click', () => { diveRollover = false; inDive = false; openDaily(); });
      }
      return;
    }
    const left = msUntilMidnight();
    const s = Math.max(0, Math.ceil(left / 1000));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const sec = s % 60;
    const pad = (n) => String(n).padStart(2, '0');
    elNext.textContent = left <= 0 ? 'A new dive is ready.' : `Next dive in ${h}h ${pad(m)}m ${pad(sec)}s`;
  }
  function prettyDate(key) {
    const [y, m, d] = String(key).split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }
  // Best total a perfect player could get that day. Names can't repeat, so when one person is
  // gold on two prompts the best is below 700. Small search over each prompt's top 4 answers.
  const bestCache = new Map();
  function bestPossible(date) {
    if (bestCache.has(date)) return bestCache.get(date);
    const tops = buildDaily(date).dives.map((d) => [...d.tiers.entries()].sort((a, b) => b[1].points - a[1].points).slice(0, 4));
    let best = 0;
    const used = new Set();
    const go = (i, sum) => {
      if (i === tops.length) { if (sum > best) best = sum; return; }
      let left = 0;
      for (let j = i; j < tops.length; j++) left += tops[j].length ? tops[j][0][1].points : 0;
      if (sum + left <= best) return;
      let any = false;
      for (const [k, t] of tops[i]) {
        if (used.has(k)) continue;
        any = true; used.add(k); go(i + 1, sum + t.points); used.delete(k);
      }
      if (!any) go(i + 1, sum);
    };
    go(0, 0);
    bestCache.set(date, best);
    return best;
  }
  // Past dives: every day from Dive #1 up to yesterday, newest first.
  function pastDates() {
    const today = localDateKey();
    const out = [];
    for (let d = new Date(2026, 11, 17); localDateKey(d) < today; d.setDate(d.getDate() + 1)) out.push(localDateKey(d));
    return out.reverse();
  }
  function paintPast(rec) {
    const box = $('#dive-past');
    if (!box) return;
    const dates = pastDates().filter((d) => d !== rec.date);
    if (!dates.length) { box.innerHTML = ''; return; }
    const all = ls.get(DIVE_KEY) || {};
    const opts = dates.map((d) => {
      const r = all[d];
      const tag = r && r.done ? ` · ✓ ${r.total} m` : r ? ' · in progress' : '';
      return `<option value="${d}">#${diveNumber(d)} · ${esc(prettyDate(d))}${tag}</option>`;
    }).join('');
    box.innerHTML = `<select id="dive-past-sel" aria-label="Play a past dive"><option value="">Play a past dive…</option>${opts}</select>`;
    $('#dive-past-sel').addEventListener('change', (e) => { const v = e.target.value; if (v) { inDive = false; openDaily(v); } });
  }
  function paintSummary(rec) {
    const rank = rec.rank || diverRank(rec.total);
    const bestEl = $('#dive-best');
    if (bestEl) bestEl.textContent = `Best possible ${DIVE.archive ? 'that day' : 'today'}: ${bestPossible(rec.date)} m`;
    paintPast(rec);
    const badge = $('#dive-rank');
    $('#dive-date').textContent = rec.date;
    $('#dive-total').textContent = String(rec.total);
    if (badge) {
      badge.textContent = TIERS[rank - 1] || 'Plankton';
      badge.style.background = TIER_COLORS[rank - 1];
      badge.style.color = rankInk(rank);
    }
    const rows = rec.rows || [];
    const counts = diveCounts(rows);
    const strip = $('#dive-strip');
    const dist = $('#dive-dist');
    if (strip) {
      strip.innerHTML = rows.map((r) => {
        const missed = r.missed || !r.tier;
        const c = missed ? '#5c6d82' : TIER_COLORS[r.tier - 1];
        return `<i style="background:${c}"></i>`;
      }).join('');
    }
    if (dist) {
      const pills = [];
      for (let t = 1; t <= 5; t++) {
        if (!counts[t]) continue;
        pills.push(`<span><i style="background:${TIER_COLORS[t - 1]}"></i>${counts[t]}</span>`);
      }
      if (counts[0]) pills.push('<span><i style="background:#5c6d82"></i>' + counts[0] + '</span>');
      dist.innerHTML = pills.join('');
    }
    // Each prompt with the name you gave, in its tier color. Tap a row to drop down every
    // answer for that prompt, grouped by color, with yours filled in (Josh, 2026-12-17).
    const lists = answerLists(rec);
    $('#dive-rows').innerHTML = rows.map((r, i) => {
      const missed = r.missed || !r.tier;
      const c = missed ? '#5c6d82' : TIER_COLORS[r.tier - 1];
      return `<li><details><summary><i style="background:${c}"></i><div><b>${esc(r.prompt)}</b><small style="color:${c}">${missed ? 'Missed' : esc(r.name || 'Scored') + ' · ' + (TIERS[r.tier - 1] || '') + ' · ' + (r.points || 0) + ' m'}</small></div><span class="chev">▾</span></summary>${lists[i] || ''}</details></li>`;
    }).join('');
    const paste = $('#dive-paste');
    if (paste) paste.textContent = diveShareText(rec);
    paintCountdown();
  }
  // Full answer list per prompt for the end screen only, so it never spoils a run in progress.
  function answerLists(rec) {
    const pack = buildDaily(rec.date);
    const names = new Map(people.map((p) => [p.key, p.name]));
    const rows = rec.rows || [];
    return pack.dives.map((d, i) => {
      const mine = rows[i] && !rows[i].missed ? rows[i].key : '';
      const groups = [[], [], [], [], [], []];
      for (const [k, t] of d.tiers) groups[t.tier].push(k);
      const body = [5, 4, 3, 2, 1].filter((t) => groups[t].length).map((t) => {
        const list = groups[t].map((k) => names.get(k) || k).sort((a, b) => a.localeCompare(b));
        const mineName = mine && groups[t].includes(mine) ? names.get(mine) : '';
        const html = list.map((n) => `<span${n === mineName ? ' class="mine"' : ''}>${esc(n)}</span>`).join('');
        return `<div class="ans-group" style="--c:${TIER_COLORS[t - 1]}"><em>${TIERS[t - 1]} · ${DIVE_POINTS[t]} m · ${list.length} ${list.length === 1 ? 'person' : 'people'}</em><p>${html}</p></div>`;
      }).join('');
      return `<div class="ans-list">${body}</div>`;
    });
  }
  function ensureClock() {
    clearInterval(diveClock);
    diveClock = setInterval(() => {
      if (!inDive || DIVE.phase !== 'summary') { clearInterval(diveClock); return; }
      paintCountdown();
    }, 1000);
  }
  function presentSummary(rec, celebrate) {
    stopDiveTimers();
    DIVE.phase = 'summary';
    DIVE.viewDate = rec.date;
    DIVE.shareRec = rec;
    diveRollover = false;
    const play = $('#dive-play');
    const sum = $('#dive-summary');
    if (play) play.classList.add('hidden');
    if (sum) sum.classList.remove('hidden');
    paintSummary(rec);
    ensureClock();
    if (celebrate) sfx.win();
  }
  // No auto-advance: after each answer the player taps Next (Josh, 2026-12-17).
  // The next prompt's timer only starts on that tap.
  function advanceDive() {
    if (!inDive || DIVE.phase !== 'gap') return;
    hideDescent();
    if (DIVE.rows.length >= 7) presentSummary(persistDive(true), true);
    else armPrompt();
  }
  function showNext() {
    const btn = $('#descent-next');
    if (!btn) return;
    btn.textContent = DIVE.rows.length >= 7 ? 'See results' : 'Next dive';
    btn.classList.remove('hidden');
    btn.focus({ preventScroll: true });
  }
  // After a correct answer the diver sinks through the five tier bands and stops at the
  // answer's band. The points appear only when it lands; until then the name's color is the only hint.
  function hideDescent() {
    clearTimeout(DIVE.land);
    const box = $('#dive-descent');
    if (box) box.classList.add('hidden');
    const btn = $('#descent-next');
    if (btn) btn.classList.add('hidden');
  }
  function showMissPanel() {
    const box = $('#dive-descent');
    if (!box) return;
    const nameEl = $('#descent-name');
    nameEl.className = 'descent-name';
    nameEl.innerHTML = "<b>Time's up</b>";
    $$('#dive-descent .band').forEach((b, i) => { b.className = 'band'; b.style.setProperty('--c', TIER_COLORS[i]); });
    const diver = $('#descent-diver');
    diver.style.transition = 'none'; diver.style.top = '-8%';
    const pts = $('#descent-pts');
    pts.className = 'descent-pts show'; pts.textContent = 'Missed'; pts.style.color = '#8fa3c4';
    box.classList.remove('gold', 'landed');
    box.classList.remove('hidden');
    showNext();
  }
  function runDescent(result, color, onLand) {
    const box = $('#dive-descent');
    if (!box) { onLand(); return 0; }
    const t = Math.max(1, Math.min(5, result.tier));
    const ms = 450 + t * 320;
    const nameEl = $('#descent-name');
    nameEl.className = 'descent-name';
    nameEl.style.removeProperty('--c');
    nameEl.innerHTML = `<b>${esc(result.name)}</b>`;
    const pts = $('#descent-pts');
    pts.textContent = ''; pts.className = 'descent-pts';
    const bands = $$('#dive-descent .band');
    bands.forEach((b, i) => { b.className = 'band'; b.style.setProperty('--c', TIER_COLORS[i]); });
    const diver = $('#descent-diver');
    diver.style.transition = 'none'; diver.style.top = '-8%';
    box.classList.remove('hidden');
    box.classList.toggle('gold', t === 5);
    box.classList.remove('landed');
    void diver.offsetWidth;
    diver.style.transition = `top ${ms}ms cubic-bezier(.45,.05,.55,.95)`;
    diver.style.top = ((t - 0.5) / 5) * 100 + '%';
    bands.forEach((b, i) => { if (i < t) setTimeout(() => b.classList.add('lit'), (ms * (i + 0.3)) / t); });
    DIVE.land = setTimeout(() => {
      if (!inDive) return;
      bands[t - 1].classList.add('land');
      nameEl.style.setProperty('--c', color);
      nameEl.classList.add('pop');
      box.style.setProperty('--c', color);
      box.classList.add('landed');
      pts.textContent = `+${result.points} m`;
      pts.style.color = color;
      pts.classList.add('show');
      onLand();
    }, ms);
    return ms;
  }
  function missCurrent() {
    if (!inDive || DIVE.phase === 'summary' || DIVE.phase === 'gap') return;
    const dive = DIVE.pack && DIVE.pack.dives[DIVE.index];
    if (!dive) { presentSummary(persistDive(true), true); return; }
    DIVE.phase = 'gap';
    stopDiveTick();
    DIVE.error = '';
    DIVE.flash = '<span class="muted">Missed</span>';
    DIVE.rows.push({ prompt: dive.prompt, name: '', key: '', tier: 0, points: 0, missed: true });
    DIVE.index = DIVE.rows.length;
    DIVE.startedAt = 0;
    persistDive(false);
    pulseDepth('#5c6d82');
    paintDive();
    showMissPanel();
  }
  function scoreCurrent(result) {
    const dive = DIVE.pack.dives[DIVE.index];
    DIVE.phase = 'gap';
    stopDiveTick();
    DIVE.error = '';
    const color = TIER_COLORS[result.tier - 1] || TIER_COLORS[0];
    DIVE.flash = '';
    DIVE.rows.push({ prompt: dive.prompt, name: result.name, key: result.key, tier: result.tier, points: result.points, missed: false });
    DIVE.used.add(result.key);
    DIVE.total += result.points;
    DIVE.index = DIVE.rows.length;
    DIVE.startedAt = 0;
    const input = $('#dive-input');
    if (input) input.value = '';
    persistDive(false);
    paintDive();
    runDescent(result, color, () => {
      DIVE.shown = DIVE.total;
      pulseDepth(color);
      sfx.good((result.tier - 1) / 4);
      if (result.tier === 5) buzz([40, 40, 120]);
      showNext();
    });
  }
  function startDiveTick() {
    stopDiveTick();
    DIVE.tick = setInterval(() => {
      if (!inDive || DIVE.phase !== 'prompt') return;
      paintTimer();
      if (Date.now() >= DIVE.deadline) missCurrent();
    }, 100);
  }
  function armPrompt() {
    if (!inDive || !DIVE.pack) return;
    const dive = DIVE.pack.dives[DIVE.index];
    if (!dive) { presentSummary(persistDive(true), true); return; }
    DIVE.phase = 'prompt';
    DIVE.startedAt = Date.now();
    DIVE.deadline = DIVE.startedAt + DIVE_MS;
    DIVE.error = '';
    DIVE.flash = '';
    const input = $('#dive-input');
    if (input) input.value = '';
    persistDive(false);
    paintDive();
    paintTimer();
    startDiveTick();
    if (input) input.focus({ preventScroll: true });
  }
  function resumeDive(saved) {
    DIVE.pack = buildDaily(saved.date);
    DIVE.rows = Array.isArray(saved.rows) ? saved.rows.slice(0, 7) : [];
    DIVE.used = new Set(Array.isArray(saved.used) ? saved.used : DIVE.rows.map((r) => r.key).filter(Boolean));
    DIVE.total = DIVE.rows.reduce((s, r) => s + (r.points || 0), 0);
    DIVE.shown = DIVE.total;
    DIVE.index = DIVE.rows.length;
    DIVE.error = '';
    DIVE.flash = '';
    if (DIVE.index >= 7) { presentSummary(persistDive(true), false); return; }
    const started = Number(saved.startedAt) || 0;
    if (started && Date.now() - started >= DIVE_MS) { DIVE.phase = 'prompt'; missCurrent(); return; }
    if (started) {
      DIVE.phase = 'prompt';
      DIVE.startedAt = started;
      DIVE.deadline = started + DIVE_MS;
      const input = $('#dive-input');
      if (input) input.value = '';
      paintDive();
      paintTimer();
      startDiveTick();
      if (input) input.focus({ preventScroll: true });
      return;
    }
    armPrompt();
  }
  function startFresh(date) {
    DIVE.pack = buildDaily(date);
    DIVE.rows = [];
    DIVE.used = new Set();
    DIVE.total = 0;
    DIVE.shown = 0;
    DIVE.index = 0;
    DIVE.error = '';
    DIVE.flash = '';
    const score = $('#dive-score');
    if (score) score.style.color = '';
    const fill = $('#dive-fill');
    if (fill) fill.style.background = '#4de3ff';
    armPrompt();
  }
  function openDaily(date) {
    stopDiveTimers();
    diveRollover = false;
    const today = localDateKey();
    const day = typeof date === 'string' && date < today ? date : today;
    DIVE.archive = day !== today;
    const saved = loadDive(day);
    inDive = true;
    show('dive');
    if (saved && saved.done) presentSummary(saved, false);
    else if (saved) resumeDive(saved);
    else if (!ls.get('yp-dive-howto')) showHowto(() => startFresh(day));
    else startFresh(day);
  }
  // First Daily Dive ever: a short how-to card. The first prompt's timer waits for "Got it".
  function showHowto(then) {
    const box = $('#dive-howto');
    if (!box) { then(); return; }
    $('#dive-count').textContent = 'Dive 1 of 7';
    $('#dive-prompt').textContent = '';
    box.classList.remove('hidden');
    const btn = $('#dive-howto-ok');
    btn.onclick = () => { ls.set('yp-dive-howto', 1); box.classList.add('hidden'); if (inDive) then(); };
    btn.focus({ preventScroll: true });
  }
  function closeDive() {
    inDive = false;
    const howto = $('#dive-howto');
    if (howto) howto.classList.add('hidden');
    stopDiveTimers();
    DIVE.phase = 'idle';
    const input = $('#dive-input');
    if (input && document.activeElement === input) input.blur();
    draw();
  }
  function onDiveSubmit(e) {
    e.preventDefault();
    if (!inDive || DIVE.phase !== 'prompt' || !DIVE.pack) return;
    if (Date.now() >= DIVE.deadline) { missCurrent(); return; }
    const input = $('#dive-input');
    const text = input.value.trim();
    if (!text) return;
    const judged = judgeDive(DIVE.pack.dives[DIVE.index], text, DIVE.used);
    if (judged.error) {
      DIVE.error = judged.error;
      $('#dive-error').textContent = judged.error;
      const form = $('#dive-form');
      form.classList.remove('shake'); void form.offsetWidth; form.classList.add('shake');
      sfx.bad();
      return;
    }
    scoreCurrent(judged);
  }
  async function copyShare() {
    const rec = DIVE.shareRec;
    if (!rec) return;
    const text = diveShareText(rec);
    if (navigator.share && matchMedia('(pointer: coarse)').matches) {
      try { await navigator.share({ text }); return; } catch (e) { if (e && e.name === 'AbortError') return; }
    }
    try {
      await navigator.clipboard.writeText(text);
      toast('Result copied');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', '');
      ta.style.position = 'fixed'; ta.style.left = '-9999px';
      document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast('Result copied'); }
      catch { toast(text); }
      ta.remove();
    }
  }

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
    if (e.key === 'Escape' && el.modal.dataset.kind === 'name') { closeNameEditor(); return; }
    if (e.key === 'Escape' && ST.chatOpen) setChatOpen(false);
  });
  $('#daily').addEventListener('click', openDaily);
  $('#dive-leave').addEventListener('click', closeDive);
  $('#descent-next').addEventListener('click', advanceDive);
  $('#dive-form').addEventListener('submit', onDiveSubmit);
  $('#dive-input').addEventListener('input', () => {
    if (!DIVE.error) return;
    DIVE.error = '';
    const err = $('#dive-error');
    if (err) err.textContent = '';
  });
  $('#dive-share').addEventListener('click', copyShare);
  $('#chat-toggle').addEventListener('click', () => setChatOpen(!ST.chatOpen));
  $('#chat-close').addEventListener('click', () => setChatOpen(false));
  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    e.stopPropagation();
    const input = $('#chat-input');
    const v = input.value;
    input.value = '';
    submitChat(v);
    if (ST.chatOpen) input.focus({ preventScroll: true });
  });
  const needChar = () => { if (ST.char) return false; toast('Pick your marauder first.'); $('#char-grid').scrollIntoView({ behavior: 'smooth', block: 'center' }); return true; };
  const charTap = (e) => {
    const b = e.target.closest('.char'); if (!b) return;
    if (b.classList.contains('locked')) {
      const c = CHARS.find((x) => x.id === b.dataset.c);
      b.classList.remove('nope'); void b.offsetWidth; b.classList.add('nope');
      if (c) toast(`${c.name} unlocks at ${c.wins} wins.`, 'info');
      return;
    }
    pickChar(b.dataset.c);
    $$(`.char[data-c="${b.dataset.c}"]`).forEach((x) => x.classList.add('just'));
  };
  $('#char-grid').addEventListener('click', charTap);
  $('#lobby-grid').addEventListener('click', charTap);
  $('#host').addEventListener('click', () => {
    if (needChar()) return;
    const n = cleanName(el.name.value);
    if (!n) { toast('Type your name first.'); el.name.focus(); return; }
    el.name.value = n; rememberName(n);
    ctx(); hostNew();
  });
  $('#join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    if (needChar()) return;
    join(el.code.value);
    if (ST.role && !ST.g) showBoarding(ST.code);
  });
  $$('[data-rules]').forEach((b) => b.addEventListener('click', openRules));
  $('#sheet').addEventListener('click', (e) => { if (e.target === e.currentTarget && sheet.kind !== 'boarding') closeSheet(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sheet.kind && sheet.kind !== 'boarding') closeSheet(); });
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
  $('#lobby-name').addEventListener('click', openNameEditor);
  $('#game-name').addEventListener('click', openNameEditor);
  el.seats.addEventListener('click', (e) => { if (e.target.closest('[data-rename]')) openNameEditor(); });
  el.lobbyPlayers.addEventListener('click', (e) => {
    if (e.target.closest('[data-rename]')) { openNameEditor(); return; }
    if (!isHost() || !ST.g) return;
    const hostBtn = e.target.closest('[data-host]');
    if (hostBtn) { giveHost(Number(hostBtn.dataset.host)); return; }
    const b = e.target.closest('[data-kick]'); if (!b) return;
    const i = Number(b.dataset.kick), t = ST.toks[i];
    if (ST.g.phase === 'lobby' && i !== hostSeatOf(ST.g)) { drop(i); send({ t: 'seat', tok: t, seat: -1 }); }
  });
  // in-page dropdowns instead of the phone/desktop native pickers (the hidden <select> keeps the value)
  const closeDropdowns = () => $$('.dd.open').forEach((d) => { d.classList.remove('open', 'up'); d.querySelector('.dd-menu').classList.add('hidden'); });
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
      if (opening) {
        sync(); wrap.classList.add('open'); menu.classList.remove('hidden');
        const box = (wrap.closest('.screen-body') || document.documentElement).getBoundingClientRect();
        const m = menu.getBoundingClientRect(), w = wrap.getBoundingClientRect();
        if (m.bottom > Math.min(box.bottom, innerHeight) && w.top - m.height - 6 > box.top) wrap.classList.add('up');
      }
    });
    menu.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      const o = e.target.closest('.dd-opt'); if (!o) return;
      sel.value = o.dataset.v; sel.dispatchEvent(new Event('change')); sync(); closeDropdowns();
    });
    sel._sync = sync; sync();
  }
  document.addEventListener('click', closeDropdowns);
  fancySelect(el.lives); fancySelect(el.fuse); if (el.prompts) fancySelect(el.prompts);
  el.lives.addEventListener('change', () => { if (!isHost()) return; ST.g.opts.lives = Number(el.lives.value); ls.set('yp-lives', ST.g.opts.lives); ST.g.v++; commit(); });
  el.fuse.addEventListener('change', () => { if (!isHost()) return; ST.g.opts.fuse = el.fuse.value; ls.set('yp-fuse', el.fuse.value); ST.g.v++; commit(); });
  if (el.prompts) el.prompts.addEventListener('change', () => { if (!isHost()) return; ST.g.opts.prompts = el.prompts.value === 'classic' ? 'classic' : 'category'; ls.set('yp-prompts', ST.g.opts.prompts); ST.g.v++; commit(); });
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
    ? `${people.length} classmates loaded${DATA.sample ? ' (sample data)' : ''} · ${APP_VERSION}`
    : 'No names found in data.js';

  // an invite link (…#ABCD) fills the code in, and joins if we already know your name
  const linkCode = (location.hash || '').replace('#', '').toUpperCase();
  if (linkCode === 'DAILY') { history.replaceState(null, '', location.pathname + location.search); openDaily(); }
  else if (/^[A-Z]{4}$/.test(linkCode)) {
    el.code.value = linkCode;
    if (el.name.value.trim() && ST.char) { join(linkCode); showBoarding(linkCode); } else openJoinSheet(linkCode);
  }

  renderMute();
  draw();
  if (/[?&]debug\b/.test(location.search)) window.__mm = { ST, draw, commit, fillFor, tierOf, rankRarity, people, findMatch, startGame, rename, APP_VERSION, SPIN_MS, SPIN_HOLD, buildDaily, judgeDive, diverRank, bestPossible, pastDates, openDaily, partyCatalog, remainingFor, ruleFromId, hostAnswer }; // layout and scoring checks only
  if (globalThis.__MM_TEST__) window.__mmDaily = { buildDaily, judgeDive, bucketCounts, diverRank, localDateKey, diveShareText, people, findMatch, normalizeTiers, partyCatalog, remainingFor, ruleFromId };
})();
