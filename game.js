(() => {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const DATA = window.YEARBOOK || { people: [], categories: {} };

  const FUSE = { short: [10, 25], normal: [20, 45], long: [35, 70] };
  const BAR_MAX = 100;
  const MAX_PLAYERS = 10;

  // ───────── helpers ─────────
  const norm = (s) => String(s)
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase().replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ').trim();

  function lev(a, b) {
    const m = a.length, n = b.length;
    if (!m) return n; if (!n) return m;
    let prev = Array.from({ length: n + 1 }, (_, j) => j);
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  }

  const shuffle = (arr) => {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };

  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } },
  };

  // ───────── data ─────────
  const categories = Object.entries(DATA.categories || {}).map(([name, list]) => {
    const n = list.length;
    const answers = list.map((e, i) => {
      const o = typeof e === 'string' ? { name: e } : e;
      const r = o.rarity != null
        ? Math.max(0, Math.min(100, Number(o.rarity))) / 100
        : (n === 1 ? 0.5 : i / (n - 1));
      return { name: o.name, key: norm(o.name), rarity: r };
    });
    return { name, answers };
  }).filter((c) => c.answers.length);

  const peopleMap = new Map();
  (DATA.people || []).forEach((p) => peopleMap.set(norm(p), { name: p, key: norm(p) }));
  categories.forEach((c) => c.answers.forEach((a) => { if (!peopleMap.has(a.key)) peopleMap.set(a.key, { name: a.name, key: a.key }); }));
  const people = [...peopleMap.values()];

  function tier(r) {
    if (r < 0.25) return { label: 'Common', cls: 't-common' };
    if (r < 0.5) return { label: 'Uncommon', cls: 't-uncommon' };
    if (r < 0.8) return { label: 'Rare', cls: 't-rare' };
    return { label: 'Legendary', cls: 't-legend' };
  }
  const fillFor = (r) => Math.round(12 + 33 * r); // 12 (most common) → 45 (rarest)

  function findMatch(input, pool) {
    const q = norm(input);
    if (!q) return null;
    let hit = pool.filter((p) => p.key === q);
    if (hit.length === 1) return hit[0];
    const toks = q.split(' ');
    if (toks.length === 1) {
      hit = pool.filter((p) => p.key.split(' ')[0] === q);
      if (hit.length === 1) return hit[0];
      if (hit.length > 1) return { ambiguous: true };
      hit = pool.filter((p) => { const t = p.key.split(' '); return t.length > 1 && t[t.length - 1] === q; });
      if (hit.length === 1) return hit[0];
      if (hit.length > 1) return { ambiguous: true };
      // fuzzy first name (e.g. "hanah")
      if (q.length >= 4) {
        const close = pool.filter((p) => lev(q, p.key.split(' ')[0]) <= 1);
        if (close.length === 1) return close[0];
      }
    }
    const tol = Math.max(1, Math.floor(q.length / 6));
    let best = null, bestD = Infinity, tie = false;
    for (const p of pool) {
      const d = lev(q, p.key);
      if (d < bestD) { best = p; bestD = d; tie = false; } else if (d === bestD) tie = true;
    }
    if (best && bestD <= tol && !tie) return best;
    return null;
  }

  // ───────── sound ─────────
  let actx = null;
  let muted = store.get('yp-muted', false);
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
    const buf = a.createBuffer(1, a.sampleRate * dur, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, 2.5);
    const s = a.createBufferSource(), g = a.createGain(), f = a.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 1800;
    s.buffer = buf; g.gain.value = vol; s.connect(f).connect(g).connect(a.destination); s.start();
  }
  const sfx = {
    tick: (p) => tone(520 + 380 * p, 0.05, { type: 'square', vol: 0.04 + 0.05 * p }),
    good: (r) => { tone(520 + 300 * r, 0.12, { type: 'triangle' }); setTimeout(() => tone(780 + 400 * r, 0.16, { type: 'triangle' }), 90); },
    bad: () => tone(180, 0.22, { type: 'sawtooth', vol: 0.08, slide: 110 }),
    life: () => [660, 880, 1100, 1320].forEach((f, i) => setTimeout(() => tone(f, 0.14, { type: 'triangle', vol: 0.1 }), i * 80)),
    pop: () => { noise(0.6, 0.6); tone(220, 0.4, { type: 'sine', vol: 0.2, slide: 40 }); },
    win: () => [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.25, { type: 'triangle', vol: 0.12 }), i * 140)),
  };

  // ───────── state ─────────
  let roster = store.get('yp-players', []);
  const state = {
    players: [], holder: 0, round: 0, cat: null, used: [], usedKeys: new Set(),
    fuse: 0, start: 0, lastTick: 0, phase: 'setup', catQueue: [], lastCat: null,
  };

  // ───────── setup screen ─────────
  const el = {
    setup: $('#setup'), game: $('#game'), overlay: $('#overlay'), modal: $('#modal'),
    playerForm: $('#add-player'), playerName: $('#player-name'), playerList: $('#player-list'),
    playerHint: $('#player-hint'), start: $('#start'), dataInfo: $('#data-info'),
    lives: $('#opt-lives'), fuse: $('#opt-fuse'),
    round: $('#round-label'), mute: $('#mute'), quit: $('#quit'),
    category: $('#category'), left: $('#left-count'), holder: $('#holder'),
    wrap: $('#puffer-wrap'), body: $('#body'), spikes: $('#spikes'), burst: $('#burst'),
    answerForm: $('#answer-form'), answer: $('#answer'), feedback: $('#feedback'),
    used: $('#used'), board: $('#scoreboard'),
  };

  el.lives.value = String(store.get('yp-lives', 2));
  el.fuse.value = store.get('yp-fuse', 'normal');
  el.lives.addEventListener('change', () => store.set('yp-lives', Number(el.lives.value)));
  el.fuse.addEventListener('change', () => store.set('yp-fuse', el.fuse.value));

  el.dataInfo.textContent = categories.length
    ? `${people.length} classmates · ${categories.length} categories${DATA.sample ? ' (sample data)' : ''}`
    : 'No categories found in data.js';

  function renderRoster() {
    el.playerList.innerHTML = roster.map((n, i) =>
      `<li><span class="dot" style="--h:${(i * 47) % 360}"></span>${esc(n)}<button type="button" class="remove" data-i="${i}" aria-label="Remove ${esc(n)}">✕</button></li>`).join('');
    const ok = roster.length >= 2 && categories.length > 0;
    el.start.disabled = !ok;
    el.playerHint.textContent = roster.length < 2
      ? `Add at least ${2 - roster.length} more player${roster.length === 1 ? '' : 's'}.`
      : `${roster.length} players · pass the phone clockwise.`;
    store.set('yp-players', roster);
  }

  el.playerForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const n = el.playerName.value.trim();
    if (!n) return;
    if (roster.length >= MAX_PLAYERS) { el.playerHint.textContent = `Max ${MAX_PLAYERS} players.`; return; }
    if (roster.some((r) => r.toLowerCase() === n.toLowerCase())) { el.playerHint.textContent = 'That name is taken.'; return; }
    roster.push(n); el.playerName.value = ''; renderRoster(); el.playerName.focus();
  });
  el.playerList.addEventListener('click', (e) => {
    const b = e.target.closest('.remove'); if (!b) return;
    roster.splice(Number(b.dataset.i), 1); renderRoster();
  });
  el.start.addEventListener('click', () => { ctx(); newGame(); });

  // ───────── game flow ─────────
  function show(screen) {
    [el.setup, el.game].forEach((s) => s.classList.toggle('active', s === screen));
  }

  function newGame() {
    const lives = Number(el.lives.value) || 2;
    state.players = roster.map((name, i) => ({ name, lives, bar: 0, out: false, hue: (i * 47) % 360 }));
    state.holder = Math.floor(Math.random() * state.players.length);
    state.round = 0; state.catQueue = []; state.lastCat = null;
    show(el.game); hideModal(); startRound();
  }

  function nextCat() {
    if (!state.catQueue.length) {
      state.catQueue = shuffle(categories);
      if (state.catQueue.length > 1 && state.catQueue[0] === state.lastCat) state.catQueue.push(state.catQueue.shift());
    }
    state.lastCat = state.catQueue.shift();
    return state.lastCat;
  }

  function setCategory(cat) {
    state.cat = cat; state.used = []; state.usedKeys = new Set();
    el.category.textContent = cat.name;
    el.category.classList.remove('flash'); void el.category.offsetWidth; el.category.classList.add('flash');
    renderUsed();
  }

  function startRound() {
    state.round++;
    el.round.textContent = `Round ${state.round}`;
    setCategory(nextCat());
    const [a, b] = FUSE[el.fuse.value] || FUSE.normal;
    state.fuse = (a + Math.random() * (b - a)) * 1000;
    state.start = performance.now(); state.lastTick = 0;
    state.phase = 'playing';
    el.wrap.classList.remove('popped');
    el.burst.innerHTML = '';
    el.answer.disabled = false; el.answer.value = '';
    say('', '');
    renderBoard(); renderHolder();
    focusAnswer();
    requestAnimationFrame(loop);
  }

  function loop(now) {
    if (state.phase !== 'playing') return;
    const elapsed = now - state.start;
    const p = Math.min(1, elapsed / state.fuse);
    setPuff(p);
    const interval = 950 - 780 * p;
    if (now - state.lastTick > interval) { state.lastTick = now; sfx.tick(p); }
    if (elapsed >= state.fuse) { pop(); return; }
    requestAnimationFrame(loop);
  }

  function setPuff(p) {
    el.wrap.style.setProperty('--p', p.toFixed(3));
    el.body.style.fill = `hsl(${46 - 36 * p} 95% ${60 - 6 * p}%)`;
  }

  const alive = () => state.players.filter((p) => !p.out);
  const holderP = () => state.players[state.holder];
  function nextAliveFrom(i) {
    const n = state.players.length;
    for (let k = 1; k <= n; k++) { const j = (i + k) % n; if (!state.players[j].out) return j; }
    return i;
  }

  function pass() {
    state.holder = nextAliveFrom(state.holder);
    renderHolder(); renderBoard();
    el.wrap.classList.remove('passed'); void el.wrap.offsetWidth; el.wrap.classList.add('passed');
  }

  function submit(raw) {
    if (state.phase !== 'playing') return;
    if (!raw.trim()) return;
    const cat = state.cat;
    const m = findMatch(raw, cat.answers);
    el.answer.value = '';

    if (m && m.ambiguous) { say('More than one person by that name. Add a last name.', 'warn'); return; }

    if (m) {
      if (state.usedKeys.has(m.key)) { say(`${m.name} was already said!`, 'bad'); sfx.bad(); shake(); return; }
      state.usedKeys.add(m.key); state.used.push(m);
      const pl = holderP(); const t = tier(m.rarity); const gain = fillFor(m.rarity);
      pl.bar += gain;
      let lifeUp = false;
      if (pl.bar >= BAR_MAX) { pl.bar -= BAR_MAX; pl.lives++; lifeUp = true; }
      say(`<b>${esc(m.name)}</b> <span class="pill ${t.cls}">${t.label} +${gain}</span>${lifeUp ? ' <span class="pill t-life">+1 life!</span>' : ''}`, t.cls, true);
      if (lifeUp) sfx.life(); else sfx.good(m.rarity);
      renderUsed();
      if (lifeUp) flashLife(state.holder);
      if (state.usedKeys.size >= cat.answers.length) {
        setTimeout(() => { if (state.phase === 'playing') { setCategory(nextCat()); say('Category cleared! New one, and the fuse keeps burning.', 'warn'); } }, 650);
      }
      pass();
      return;
    }

    const pm = findMatch(raw, people);
    if (pm && !pm.ambiguous) say(`${esc(pm.name)} isn't on the list for this one.`, 'bad', true);
    else say(`"${esc(raw.trim())}"? Not in the yearbook.`, 'bad', true);
    sfx.bad(); shake();
  }

  function pop() {
    state.phase = 'popped';
    setPuff(1);
    el.wrap.classList.add('popped');
    spawnBurst();
    sfx.pop();
    if (navigator.vibrate) { try { navigator.vibrate([120, 60, 200]); } catch { /* ignore */ } }
    el.answer.disabled = true;

    const victim = holderP();
    victim.lives--;
    if (victim.lives <= 0) { victim.lives = 0; victim.out = true; }
    renderBoard();

    const remaining = state.cat.answers.filter((a) => !state.usedKeys.has(a.key)).sort((a, b) => b.rarity - a.rarity);
    const left = alive();

    setTimeout(() => {
      if (left.length <= 1) return gameOver(left[0]);
      const chips = remaining.slice(0, 12).map((a) => { const t = tier(a.rarity); return `<span class="chip ${t.cls}">${esc(a.name)}</span>`; }).join('');
      showModal(`
        <div class="modal-emoji">💥</div>
        <h2>POP!</h2>
        <p class="modal-big">${esc(victim.name)} ${victim.out ? '<b>is out!</b>' : `loses a life <span class="hearts">${hearts(victim.lives)}</span>`}</p>
        ${remaining.length ? `<p class="modal-sub">Still unsaid for <em>${esc(state.cat.name)}</em>:</p><div class="chips">${chips}${remaining.length > 12 ? `<span class="chip more">+${remaining.length - 12}</span>` : ''}</div>` : ''}
        <button class="big" id="next-round">Next round</button>
      `);
      $('#next-round').addEventListener('click', () => {
        if (victim.out) state.holder = nextAliveFrom(state.holder);
        hideModal(); startRound();
      });
      $('#next-round').focus();
    }, 900);
  }

  function gameOver(winner) {
    state.phase = 'over';
    sfx.win();
    showModal(`
      <div class="modal-emoji">🏆</div>
      <h2>${winner ? `${esc(winner.name)} wins!` : 'Game over'}</h2>
      <p class="modal-sub">Survived ${state.round} round${state.round === 1 ? '' : 's'}.</p>
      <button class="big" id="again">Play again</button>
      <button class="ghost" id="to-setup">Change players</button>
    `);
    $('#again').addEventListener('click', newGame);
    $('#to-setup').addEventListener('click', () => { hideModal(); show(el.setup); });
    $('#again').focus();
  }

  // ───────── rendering ─────────
  const hearts = (n) => (n > 0 ? '❤️'.repeat(Math.min(n, 6)) + (n > 6 ? `×${n}` : '') : '🖤');

  function renderHolder() {
    const p = holderP();
    el.holder.innerHTML = `<span class="holder-name" style="--h:${p.hue}">${esc(p.name)}</span><span class="holder-sub">has the puffer</span>`;
    el.answer.placeholder = `${p.name}, name someone…`;
  }

  function renderBoard() {
    el.board.innerHTML = state.players.map((p, i) => `
      <li class="${p.out ? 'out' : ''} ${i === state.holder && state.phase !== 'over' ? 'holding' : ''}" data-i="${i}" style="--h:${p.hue}">
        <div class="row"><span class="pname">${i === state.holder && !p.out ? '🐡 ' : ''}${esc(p.name)}</span><span class="hearts">${hearts(p.lives)}</span></div>
        <div class="bar"><div class="fill" style="width:${Math.min(100, (p.bar / BAR_MAX) * 100)}%"></div></div>
      </li>`).join('');
  }

  function renderUsed() {
    const left = state.cat.answers.length - state.usedKeys.size;
    el.left.textContent = `${left} answer${left === 1 ? '' : 's'} left`;
    el.used.innerHTML = state.used.map((a) => `<span class="chip ${tier(a.rarity).cls}">${esc(a.name)}</span>`).join('');
  }

  function say(msg, cls, html) {
    el.feedback.className = cls || '';
    if (html) el.feedback.innerHTML = msg; else el.feedback.textContent = msg;
    el.feedback.classList.remove('in'); void el.feedback.offsetWidth; if (msg) el.feedback.classList.add('in');
  }

  function shake() {
    el.answerForm.classList.remove('shake'); void el.answerForm.offsetWidth; el.answerForm.classList.add('shake');
  }

  function flashLife(i) {
    requestAnimationFrame(() => {
      const li = el.board.querySelector(`li[data-i="${i}"]`);
      if (li) li.classList.add('life-up');
    });
  }

  function spawnBurst() {
    el.burst.innerHTML = Array.from({ length: 18 }, (_, i) => {
      const a = (i / 18) * Math.PI * 2, d = 90 + Math.random() * 70;
      return `<i style="--x:${Math.cos(a) * d}px;--y:${Math.sin(a) * d}px;--d:${Math.random() * 0.15}s"></i>`;
    }).join('');
  }

  function focusAnswer() { setTimeout(() => el.answer.focus({ preventScroll: true }), 50); }

  function showModal(html) { el.modal.innerHTML = html; el.overlay.classList.remove('hidden'); }
  function hideModal() { el.overlay.classList.add('hidden'); el.modal.innerHTML = ''; }

  // ───────── controls ─────────
  el.answerForm.addEventListener('submit', (e) => { e.preventDefault(); submit(el.answer.value); focusAnswer(); });

  function renderMute() { el.mute.textContent = muted ? '🔇' : '🔊'; }
  el.mute.addEventListener('click', () => { muted = !muted; store.set('yp-muted', muted); renderMute(); focusAnswer(); });
  el.quit.addEventListener('click', () => {
    const wasPlaying = state.phase === 'playing';
    const pausedAt = performance.now();
    state.phase = 'paused';
    showModal(`
      <h2>Quit this game?</h2>
      <button class="big" id="keep">Keep playing</button>
      <button class="ghost" id="leave">Quit to menu</button>`);
    $('#keep').addEventListener('click', () => {
      hideModal();
      if (wasPlaying) { state.start += performance.now() - pausedAt; state.phase = 'playing'; focusAnswer(); requestAnimationFrame(loop); }
      else state.phase = 'popped';
    });
    $('#leave').addEventListener('click', () => { hideModal(); state.phase = 'setup'; show(el.setup); });
  });

  // build spikes once
  el.spikes.innerHTML = Array.from({ length: 20 }, (_, i) => {
    const a = (i / 20) * Math.PI * 2, w = 0.13, r0 = 56, r1 = 80;
    const pt = (ang, r) => `${(Math.cos(ang) * r).toFixed(1)},${(Math.sin(ang) * r).toFixed(1)}`;
    return `<polygon points="${pt(a - w, r0)} ${pt(a, r1)} ${pt(a + w, r0)}"/>`;
  }).join('');

  renderMute();
  renderRoster();
})();
