(function () {
  const { CATEGORIES, BONUS_THRESHOLD, score, upperSum, bonus, total } = Scoring;
  const CID = new URLSearchParams(location.search).get('cid');   // nur zum Testen mit mehreren Fenstern: jedes Fenster ist ein eigenes «Handy»
  const STORAGE_KEY = 'yatzy-state-v1' + (CID ? ':' + CID : '');
  const PICK_KEY = 'yatzy-online-pick' + (CID ? ':' + CID : '');
  const PENDING_KEY = 'yatzy-pending-results';
  const CLIENT_KEY = 'yatzy-client-id';
  // Nur zum Testen: eigener Raum, keine Einträge in der Rangliste. Wird die App auf einem Computer im eigenen Netz geöffnet
  // (Testserver, z. B. localhost oder 192.168.…) und ist die echte Verbindung eingerichtet, landet man immer im Testraum «PROBE»,
  // damit nie aus Versehen ein Testspiel in die echte Rangliste kommt. Auf der echten Seite (GitHub) gilt das nicht.
  const LOCAL_HOST = /^(localhost|127\.|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.|\[::1\])/.test(location.hostname);
  const TEST_ROOM = new URLSearchParams(location.search).get('testroom') || (window.YATZY_CONFIG && LOCAL_HOST ? 'PROBE' : null);
  const ROOM = TEST_ROOM ? TEST_ROOM.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) || 'TEST' : 'ENGADIN'; // fester Raum, entsteht automatisch beim ersten Beitritt
  const ONLINE_NAMES = ['Vreni', 'Peter', 'Marco', 'Gast']; // Gast darf einen eigenen Namen eingeben
  const app = document.getElementById('app');
  const PIPS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
  const DEFAULT_NAMES = ['Vreni', 'Peter', 'Marco', 'Gast'];
  const COLORS = ['#2f58b5', '#c4352b', '#3b7a4f', '#c08a24']; // Enzianblau, Geranienrot, Lärchengrün, Arvengold
  const ROW_ORDER = ['ones', 'twos', 'threes', 'fours', 'fives', 'sixes', '_sum', '_bonus',
    'pair', 'twoPairs', 'three', 'four', 'small', 'large', 'full', 'chance', 'yatzy', '_total'];
  const LABELS = { _sum: 'Summe', _bonus: `Bonus ab ${BONUS_THRESHOLD}`, _total: 'Total', pair: '1 Paar', twoPairs: '2 Paare', three: '3 gleiche', four: '4 gleiche', small: 'Kl. Strasse', large: 'Gr. Strasse', yatzy: 'YATZY' };
  const EMPTY_DICE = () => [0, 0, 0, 0, 0];
  const NO_HOLD = () => [false, false, false, false, false];

  const rid = (n = 6) => Math.random().toString(36).slice(2, 2 + n);
  const myId = (() => {
    const q = new URLSearchParams(location.search).get('cid'); // nur zum Testen mit mehreren Tabs
    if (q) return q;
    try {
      let v = localStorage.getItem(CLIENT_KEY);
      if (!v) { v = rid(10); localStorage.setItem(CLIENT_KEY, v); }
      return v;
    } catch { return rid(10); }
  })();

  let state = load() || { phase: 'setup' };
  if (!state.online && state.phase !== 'setup') state = { phase: 'setup' };   // Spiele nur noch online: ein altes Spiel am selben Gerät wird nicht fortgesetzt
  // Nur zum Anschauen: ?vorschau=rechts (3 Spieler, Marco ganz rechts ist dran) oder ?vorschau=rechts4 (4 Spieler, Gast ist dran).
  // Ein Beispielspiel nur auf diesem Gerät: keine Verbindung, nichts wird gespeichert oder eingetragen.
  const DEMO = new URLSearchParams(location.search).get('vorschau');
  if (DEMO === 'rechts' || DEMO === 'rechts4') {
    const four = DEMO === 'rechts4';
    const ps = [
      { id: 'd0', name: 'Vreni', slot: 0, scores: { ones: 3, fours: 12, chance: 22 } },
      { id: 'd1', name: 'Peter', slot: 1, scores: { twos: 6, sixes: 18, pair: 10 } },
      { id: 'd2', name: 'Marco', slot: 2, scores: { threes: 9, full: 23 } },
    ];
    if (four) ps.push({ id: 'd3', name: 'Gast', slot: 3, scores: { fives: 15, small: 15 } });
    if (!four) ps[2].scores = { threes: 9, full: 23 };
    else ps[2].scores = { threes: 9, full: 23, fives: 10 };
    state = { phase: 'game', players: ps, current: ps.length - 1, dice: [3, 3, 5, 5, 5], held: [false, false, true, true, true], rollsLeft: 1, gameId: 'vorschau', seq: 1 };
  }
  let justRolled = [];
  let pendingRoll = null;   // Wurf, der als 3D-Animation gezeigt werden soll (einmalig)
  const has3d = () => !!window.Dice3D;
  let tilts = [0, 1, 2, 3, 4].map(() => newTilt());
  let busy = false;
  let lobby = [];            // Presence-Liste des Raums
  let onlineIds = new Set(); // wer gerade verbunden ist
  let netStatus = '';        // Hinweistext in der Lobby
  let setupError = '';
  let offSince = 0;          // seit wann ist der aktive Spieler offline?
  let chatShow = {};         // Nachrichten, die gerade bei einem Avatar angezeigt werden: Platz -> { kind, value, until }
  let chatTimer = null, lastChatSent = 0;
  const CHAT_TEXTS = ['Bravo!', 'Glück!', 'Danke!', 'Wow!', 'Hee!', 'Ups!'];
  const CHAT_EMOJIS = ['😁', '😜', '😮', '😢', '😠'];
  let takenSlots = new Set(); // Namen, die im Raum schon vergeben sind

  function newTilt() { return { r: Math.round(Math.random() * 70 - 35), x: Math.round(Math.random() * 28 - 14) }; }
  function load() { try { return JSON.parse(localStorage.getItem(STORAGE_KEY)); } catch { return null; } }
  function save() { if (DEMO) return; try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch { /* Speicher nicht verfügbar */ } }
  function set(patch) { state = { ...state, ...patch }; save(); render(); }
  const h = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const label = (id) => LABELS[id] || CATEGORIES.find((c) => c.id === id).label;
  const initial = (p) => (/^Spieler \d$/.test(p.name) ? p.name.slice(-1) : p.name.slice(0, 1).toUpperCase());
  const PHOTOS = { Vreni: 'avatars/vreni.webp', Peter: 'avatars/peter.webp', Marco: 'avatars/marco.webp' };
  // Fotos schon vorab laden und decodieren, damit die Avatare beim Neuzeichnen nicht kurz weiss aufblitzen
  const photoCache = Object.values(PHOTOS).map((u) => { const im = new Image(); im.src = u; im.decode && im.decode().catch(() => {}); return im; });
  // Die Fotos zusätzlich unsichtbar auf der Seite halten: so bleiben sie fertig vorbereitet, und neue Avatare erscheinen ohne leeren Kreis
  (() => { const keep = document.createElement('div'); keep.setAttribute('aria-hidden', 'true');
    keep.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;overflow:hidden;opacity:0.01;pointer-events:none;z-index:-1';
    Object.values(PHOTOS).forEach((u) => { const im = new Image(); im.src = u; im.alt = ''; im.width = 1; im.height = 1; keep.appendChild(im); });
    document.body.appendChild(keep); })();
  const photoOf = (name) => PHOTOS[Object.keys(PHOTOS).find((k) => k.toLowerCase() === String(name || '').trim().toLowerCase())];
  // Farbe nach gewähltem Namen (Platz): Vreni immer blau, Peter rot, Marco grün, Gast gold – auf allen Geräten gleich
  const colorOf = (p, i) => COLORS[p && p.slot >= 0 && p.slot < 4 ? p.slot : i % 4];
  const pcol = (i) => colorOf(state.players && state.players[i], i);
  const avatar = (p, i, cls = '') => photoOf(p.name)
    ? `<div class="avatar photo ${cls}" style="--pc:${colorOf(p, i)}"><img class="av-img" src="${photoOf(p.name)}" alt="" decoding="sync" draggable="false"></div>`   // als Bild, das erst fertig erscheint (kein leerer Kreis)
    : `<div class="avatar ${cls}" style="--pc:${colorOf(p, i)}">${h(initial(p))}</div>`;
  // Gast spielt mit, kommt aber nie in Rangliste, Rekorde, Statistik oder Serien-Auswertung (nur Vreni, Peter, Marco)
  const isGuest = (p) => !!p && (p.slot === 3 || /^\s*gast\s*$/i.test(p.name || ''));
  const isOnline = () => !!state.online;
  const isMyTurn = () => !state.online || (state.players && state.players[state.current] && state.players[state.current].id === myId);
  const getPick = () => { try { return JSON.parse(localStorage.getItem(PICK_KEY)) || {}; } catch { return {}; } };
  const setPick = (p) => { try { localStorage.setItem(PICK_KEY, JSON.stringify({ ...getPick(), ...p })); } catch { /* ignorieren */ } };

  // Gewählter Name (Platz 0–3), springt auf den ersten freien, falls der gewählte vergeben ist
  function currentSlot() {
    let slot = Math.min(Math.max(getPick().slot ?? 0, 0), 3);
    if (takenSlots.has(slot)) {
      const free = [0, 1, 2, 3].find((i) => !takenSlots.has(i));
      if (free !== undefined) slot = free;
    }
    return slot;
  }
  function startPeek() {
    Net.peek(ROOM, (list) => {
      takenSlots = new Set(list.filter((p) => p.id !== myId).map((p) => p.slot));
      if (state.phase !== 'setup') return;
      const slot = currentSlot();
      patchWho(slot);
    });
  }

  // ---------- Rangliste: Resultate, Rekorde und Bilanz ----------
  // Mit echter Online-Verbindung kommt sie aus der gemeinsamen Datenbank (net.js), im lokalen Test-Netz von diesem Computer.
  const REMOTE = !!window.YATZY_CONFIG;
  const BOOK_KEY = 'yatzy-hausbuch-v1';
  function loadBook() { try { const b = JSON.parse(localStorage.getItem(BOOK_KEY)); return b && Array.isArray(b.games) ? b : { games: [] }; } catch { return { games: [] }; } }
  function saveBook(b) { try { localStorage.setItem(BOOK_KEY, JSON.stringify({ games: b.games.slice(-300) })); } catch { /* Speicher voll */ } }
  // Auswertung pro Name (Gross-/Kleinschreibung egal) und der Hausrekord über alle Spiele
  function bookStats() {
    const per = {}; let house = null;
    loadBook().games.forEach((g) => {
      const multi = (g.n || g.rows.length) > 1;
      const top = Math.max(...g.rows.map((r) => r.score));
      const tie = (g.tops || g.rows.filter((r) => r.score === top).length) > 1;
      g.rows.forEach((r) => {
        if (isGuest(r)) return;
        const k = r.name.toLowerCase();
        const e = per[k] || (per[k] = { name: r.name, games: 0, wins: 0, draws: 0, losses: 0, sum: 0, best: 0, yatzys: 0, form: [], solo: 0 });
        e.name = r.name; e.games++; e.sum += r.score; e.best = Math.max(e.best, r.score); if (r.yatzy) e.yatzys++;
        if (!multi) e.solo++;
        else if (r.won ?? r.score === top) { if (tie) { e.draws++; e.form.push('U'); } else { e.wins++; e.form.push('S'); } }
        else { e.losses++; e.form.push('N'); }
        if (!house || r.score > house.score) house = { name: r.name, score: r.score, t: g.t };
      });
    });
    const list = Object.values(per).map((e) => ({ ...e, avg: e.sum / e.games }));
    return { list, house };
  }
  let boardData = null;   // aus der Datenbank geladen (nur mit echter Verbindung)
  function boardNow() { return REMOTE ? (boardData || { list: [], house: null, loading: true }) : bookStats(); }
  async function refreshBoard() {
    if (REMOTE) {
      const d = await Net.fetchBoard();
      if (d) {
        const list = d.map((r) => ({ name: r.name, games: r.games || 0, wins: r.wins || 0, draws: r.draws ?? 0, losses: r.losses ?? Math.max(0, (r.games || 0) - (r.wins || 0) - (r.draws || 0)),
          avg: r.avg ?? null, best: r.best ?? 0, yatzys: r.yatzys ?? null, form: r.form || [], solo: 0 }));
        let house = list.filter((x) => !isGuest(x)).reduce((a, x) => (x.best && (!a || x.best > a.score) ? { name: x.name, score: x.best } : a), null);
        const top = await Net.fetchTopScore();   // Rekord mit Datum direkt aus den Resultaten
        if (top && !isGuest(top) && (!house || top.score >= house.score)) house = { name: top.name, score: top.score, t: Date.parse(top.created_at) };
        boardData = { list, house };
      }
    }
    const el = document.querySelector('.board');
    if (el) el.outerHTML = boardHTML();
  }
  // Resultate für die Datenbank: erst merken, dann senden (falls gerade keine Verbindung besteht, später nochmals)
  function pendingList() { try { return JSON.parse(localStorage.getItem(PENDING_KEY)) || []; } catch { return []; } }
  function setPending(list) { try { localStorage.setItem(PENDING_KEY, JSON.stringify(list)); } catch { /* ignorieren */ } }
  async function flushPending() {
    if (!REMOTE) return;
    const list = pendingList();
    if (!list.length) return;
    const rest = [];
    for (const g of list) { if (!(await Net.saveResult(g.gameId, g.rows))) rest.push(g); }
    setPending(rest);
  }
  // Jedes Spiel nur einmal eintragen, auch wenn alle Geräte es melden (und nach Reload oder Wiederverbinden)
  function maybeRecord() {
    if (TEST_ROOM || state.phase !== 'over' || !state.players || state.players.length < 2 || state.recordedId === state.gameId) return;
    state.recordedId = state.gameId;
    save();
    const totals = state.players.map((p) => total(p.scores));
    const best = Math.max(...totals);
    const tops = totals.filter((t) => t === best).length;
    const rows = state.players.map((p, i) => ({ seat: i, name: p.name, score: totals[i], won: totals[i] === best, yatzy: (p.scores.yatzy || 0) > 0, guest: isGuest(p) }))
      .filter((r) => !r.guest).map(({ guest, ...r }) => r);
    if (!rows.length) return;
    if (REMOTE) { setPending([...pendingList(), { gameId: state.gameId, rows }]); flushPending().then(refreshBoard); return; }
    const b = loadBook();
    if (!b.games.some((g) => g.id === state.gameId)) { b.games.push({ id: state.gameId, t: Date.now(), n: state.players.length, tops, rows }); saveBook(b); }
    refreshBoard();
  }
  // Rekorde vor dem Spiel merken, damit am Ende ein neuer Rekord erkannt wird (auf allen Geräten gleich)
  function snapshotBest(tries = 0) {
    const gid = state.gameId;
    const apply = (st) => {
      if (state.gameId !== gid) return;
      state.prevBest = Object.fromEntries(st.list.map((r) => [r.name.toLowerCase(), r.best]));
      state.prevHouse = st.house ? st.house.score : null;
      save();
    };
    if (!REMOTE) { apply(bookStats()); return; }
    Net.fetchBoard().then((d) => {
      if (state.gameId !== gid) return;
      if (!d) { if (tries < 3) setTimeout(() => snapshotBest(tries + 1), 2000); return; }   // kurzer Netzaussetzer: noch ein paar Mal versuchen
      refreshBoard().then(() => { if (boardData) apply(boardData); });
    });
  }
  function calcRecords(players) {
    const prev = state.prevBest;
    if (!prev || players.length < 2) return [];
    return players.filter((p) => !isGuest(p)).map((p) => ({ name: p.name, score: total(p.scores) }))
      .filter((r) => prev[r.name.toLowerCase()] !== undefined && r.score > prev[r.name.toLowerCase()]);
  }
  const newRecords = () => calcRecords(state.players);
  function clearFx() { document.querySelectorAll('.rec-fx,.my-turn,.ser-pop,.handoff,.bonus-fx,.chala,.finale,.live-rec,.pick-fx,.yatzy-text').forEach((e) => e.remove()); }
  // Live-Hinweis: sobald jemand schon während des Spiels seinen bisherigen Bestwert übertrifft (einmal pro Spiel und Person)
  let liveRecGame = null, liveRecDone = {};
  function checkLiveRecord() {
    if (state.phase !== 'game' || !state.prevBest) return;
    const first = liveRecGame !== state.gameId;
    if (first) { liveRecGame = state.gameId; liveRecDone = {}; }
    const hits = [];
    state.players.forEach((p) => {
      if (isGuest(p)) return;
      const k = p.name.toLowerCase(), best = state.prevBest[k];
      if (best === undefined || liveRecDone[k]) return;
      const sc = total(p.scores);
      if (sc > best) { liveRecDone[k] = true; if (!first) hits.push({ name: p.name, score: sc }); }
    });
    if (hits.length) setTimeout(() => showLiveRecord(hits[0]), 700);
  }
  function showLiveRecord(r) {
    document.querySelectorAll('.live-rec').forEach((e) => e.remove());
    const el = document.createElement('div');
    el.className = 'live-rec';
    el.innerHTML = `${laurelSVG(40, '#e6bb63', false)}<div><b>Persönlicher Rekord!</b><small>${h(r.name)} hat schon ${r.score} Punkte</small></div>`;
    document.body.appendChild(el);
    Sfx.rec();
    setTimeout(() => el.remove(), 3600);
  }

  // Lorbeerkranz (selbst gezeichnet): zwei Zweige mit Blättern, unten zusammengebunden
  function laurelSVG(size, color, animate = true, leaves = 7, R = 38) {
    const cx = 50, cy = 50, f = (n) => n.toFixed(1);
    let out = '', k = 0;
    [-1, 1].forEach((side) => {   // -1 = linker Zweig, 1 = rechter Zweig
      const at = (off, r = R) => { const a = Math.PI / 2 - side * off; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r, a]; };
      const [x0, y0] = at(Math.PI * 0.06), [x1, y1] = at(Math.PI * 0.8);
      out += `<path pathLength="1" d="M${f(x0)} ${f(y0)} A ${R} ${R} 0 0 ${side < 0 ? 1 : 0} ${f(x1)} ${f(y1)}" fill="none" stroke="${color}" stroke-width="1.8" stroke-linecap="round"/>`;
      for (let j = 0; j < leaves; j++) {
        const off = Math.PI * (0.12 + j * (0.62 / (leaves - 1)));
        const sc = 1 - j * 0.035;
        [1, -1].forEach((o) => {   // Blattpaar: eines nach aussen, eines nach innen, beide schräg nach oben
          const [x, y, a] = at(off + o * 0.02, R + o * 5.2 * sc);
          const rot = (a * 180) / Math.PI - side * o * 48;
          out += `<ellipse style="--k:${k++}" cx="${f(x)}" cy="${f(y)}" rx="${f(2.9 * sc)}" ry="${f(7.4 * sc)}" fill="${color}" transform="rotate(${f(rot)} ${f(x)} ${f(y)})"/>`;
        });
      }
      const [tx, ty, ta] = at(Math.PI * 0.83, R);   // Endblatt an der Spitze
      out += `<ellipse style="--k:${k++}" cx="${f(tx)}" cy="${f(ty)}" rx="2.6" ry="6.6" fill="${color}" transform="rotate(${f((ta * 180) / Math.PI)} ${f(tx)} ${f(ty)})"/>`;
    });
    return `<svg class="laurel${animate ? '' : ' still'}" viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true">${out}</svg>`;
  }

  function boardRows() {
    return boardNow().list
      .filter((s) => s.games > s.solo && !isGuest(s))
      .map((s) => ({ ...s, pct: Math.round((100 * s.wins) / (s.games - s.solo)) }))
      .sort((a, b) => b.pct - a.pct || (b.games - b.solo) - (a.games - a.solo) || b.best - a.best || a.name.localeCompare(b.name))
      .slice(0, 6);
  }
  const fmtDate = (t) => { try { return new Date(t).toLocaleDateString('de-CH', { day: 'numeric', month: 'long' }); } catch { return ''; } };
  function boardHTML() {
    const { house, loading } = boardNow();
    const top = boardRows();
    const chev = '<svg class="chev" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5 10.5 8 6 12.5"/></svg>';
    const rows = top.map((s, i) => `<div class="brow" data-stat="${h(s.name)}" role="button" tabindex="0"><span class="rk">${i + 1}</span><span class="bn">${h(s.name)}</span><span class="bp">${s.pct} %</span><span class="br">Rekord ${s.best}</span>${chev}</div>`).join('');
    return `<section class="board panel">
      <div class="bt"><h3 class="eyebrow">Rangliste <span class="bcap">Siege in Prozent</span></h3></div>
      ${house ? `<div class="plaque">${laurelSVG(52, '#e6bb63', false)}<div class="pl2"><span class="pk">Hausrekord</span><span class="pv">${house.score}</span><span class="pn">${h(house.name)}${house.t ? ` · ${fmtDate(house.t)}` : ''}</span></div></div>` : ''}
      ${rows ? `<div class="brows">${rows}</div>` : `<div class="bempty">${loading ? 'Lade …' : 'Noch leer. Das erste Spiel wird hier eingetragen.'}</div>`}
    </section>`;
  }

  // ---------- Statistik einer Person (Antippen in der Rangliste) ----------
  const fmt1 = (n) => (Math.round(n * 10) / 10).toString().replace('.', ',');
  function closePop(el) { if (!el || el.classList.contains('closing')) return; el.classList.add('closing'); setTimeout(() => el.remove(), 200); }
  function openStats(name) {
    const all = boardNow().list;
    const s = all.find((r) => r.name === name);
    if (!s) return;
    const g = s.games - s.solo;
    const w = s.wins, d = s.draws, l = s.losses;
    const pct = (x) => (g ? Math.round((100 * x) / g) : 0);
    const seg = (n, cls) => (n > 0 ? `<i class="${cls}" style="flex:${n}"></i>` : '');
    const cell = (lab, val, sub) => `<div class="sc"><b>${val}</b><span>${lab}</span>${sub ? `<small>${sub}</small>` : ''}</div>`;
    const form = s.form.slice(-8).map((f) => `<span class="fm ${f === 'S' ? 'w' : f === 'N' ? 'l' : 'd'}">${f}</span>`).join('');
    const idx = Math.max(0, DEFAULT_NAMES.findIndex((n) => n.toLowerCase() === s.name.toLowerCase()));
    const el = document.createElement('div');
    el.className = 'pop-overlay';
    el.innerHTML = `<div class="pop stat-pop">
      <div class="st-head">${avatar({ name: s.name }, idx)}<div><h2>${h(s.name)}</h2><div class="st-big"><b>${pct(w)} %</b>Siege</div></div></div>
      ${g ? `<div class="st-bar">${seg(w, 'w')}${seg(d, 'd')}${seg(l, 'l')}</div>
      <div class="st-leg"><span><i class="w"></i>${w} ${w === 1 ? 'Sieg' : 'Siege'}</span><span><i class="d"></i>${d} unentschieden</span><span><i class="l"></i>${l} verloren</span></div>` : ''}
      <div class="st-grid">
        ${cell(s.games === 1 ? 'Spiel' : 'Spiele', s.games)}
        ${cell('Rekord', s.best)}
        ${s.avg != null ? cell('Ø Punkte', Math.round(s.avg)) : ''}
        ${s.yatzys != null ? cell(s.yatzys === 1 ? 'Yatzy' : 'Yatzys', s.yatzys, s.yatzys ? (s.games / s.yatzys <= 1 ? 'in jedem Spiel' : `etwa alle ${fmt1(s.games / s.yatzys)} Spiele`) : '') : ''}
      </div>
      ${form ? `<div class="st-sub">Letzte Spiele</div><div class="st-form">${form}<small>S Sieg · U unentschieden · N verloren</small></div>` : ''}
      <div class="st-sub" id="h2h-t" hidden>Direktvergleich</div><div id="h2h" hidden></div>
      <button class="cta dark" id="st-close">Schliessen</button></div>`;
    document.body.appendChild(el);
    el.onclick = (e) => { if (e.target === el) closePop(el); };
    el.querySelector('#st-close').onclick = () => closePop(el);
    showH2H(el, s.name);
  }
  // Direktvergleich: alle Gegner, gegen die diese Person schon gespielt hat (gemeinsame Spiele aus der Rangliste)
  function h2hRows(me) {
    const k = me.toLowerCase(), per = {};
    loadBook().games.forEach((g) => {
      const a = g.rows.find((r) => r.name.toLowerCase() === k);
      if (!a) return;
      g.rows.forEach((b) => {
        const bk = b.name.toLowerCase(); if (bk === k) return;
        const e = per[bk] || (per[bk] = { b_name: b.name, games: 0, a_wins: 0, b_wins: 0, ties: 0, a_sum: 0, b_sum: 0 });
        e.b_name = b.name; e.games++; e.a_sum += a.score; e.b_sum += b.score;
        if (a.score > b.score) e.a_wins++; else if (b.score > a.score) e.b_wins++; else e.ties++;
      });
    });
    return Object.values(per).map((e) => ({ ...e, a_avg: Math.round(e.a_sum / e.games), b_avg: Math.round(e.b_sum / e.games) })).sort((x, y) => y.games - x.games);
  }
  async function showH2H(el, me) {
    const rows = (REMOTE ? ((await Net.fetchH2H(me)) || []).sort((x, y) => y.games - x.games) : h2hRows(me)).filter((r) => !isGuest({ name: r.b_name }));
    const box = el.querySelector('#h2h');
    if (!rows.length || !box) return;
    const draw = (i) => {
      const r = rows[i];
      const chips = rows.map((x, j) => `<button class="h-chip ${j === i ? 'on' : ''}" data-i="${j}">${h(x.b_name)}</button>`).join('');
      box.innerHTML = `<div class="h-chips">${chips}</div>
        <div class="h-score"><span><b>${r.a_wins}</b>${h(me)}</span><em>${r.games} ${r.games === 1 ? 'Spiel' : 'Spiele'}${r.ties ? ` · ${r.ties} unentschieden` : ''}</em><span><b>${r.b_wins}</b>${h(r.b_name)}</span></div>
        <div class="st-bar">${r.a_wins ? `<i class="w" style="flex:${r.a_wins}"></i>` : ''}${r.ties ? `<i class="d" style="flex:${r.ties}"></i>` : ''}${r.b_wins ? `<i class="l" style="flex:${r.b_wins}"></i>` : ''}</div>
        <div class="h-avg">Ø Punkte in diesen Spielen: <b>${r.a_avg}</b> zu <b>${r.b_avg}</b></div>`;
      box.querySelectorAll('.h-chip').forEach((b) => b.onclick = (e) => { e.stopPropagation(); draw(+b.dataset.i); });
    };
    el.querySelector('#h2h-t').hidden = false; box.hidden = false;
    draw(0);
  }
  document.addEventListener('click', (e) => { const r = e.target.closest && e.target.closest('[data-stat]'); if (r) openStats(r.dataset.stat); });



  // ---------- Online: Verbindung & Nachrichten ----------
  const pub = () => {
    const { players, current, dice, held, rollsLeft, phase, gameId, seq, records, series } = state;
    return { players, current, dice, held, rollsLeft, phase, gameId, seq, records, series };
  };
  const presenceSt = () => (state.phase === 'game' ? 'game' : state.phase === 'over' ? 'over' : 'lobby');

  // ---------- Serie: Zwischenstand über bis zu 5 Online-Spiele ----------
  const SERIES_LEN = Number(new URLSearchParams(location.search).get('serie')) || 4;   // ?serie=2 nur zum Ausprobieren
  const emptySeries = () => ({ games: 0, p: {} });
  // Stand der Serie nach dem (beendeten) aktuellen Spiel; ändert nichts am Original
  function seriesAfter(s, players) {
    const base = s || emptySeries();
    const totals = players.map((p) => total(p.scores));
    const top = Math.max(...totals);
    const out = { games: base.games + 1, p: {} };
    Object.keys(base.p).forEach((k) => { out.p[k] = { ...base.p[k] }; });
    players.forEach((p, i) => {
      if (isGuest(p)) return;
      const e = out.p[p.id] || (out.p[p.id] = { name: p.name, wins: 0, yatzys: 0, best: 0, games: 0 });
      e.name = p.name; e.games++;
      if (totals[i] === top) e.wins++;
      e.yatzys += p.y !== undefined ? p.y : ((p.scores.yatzy || 0) > 0 ? 1 : 0);   // jedes „5 gleiche“ zählt, auch wenn das Yatzy-Feld schon belegt war
      e.best = Math.max(e.best, totals[i]);
    });
    return out;
  }
  // Wer wartet in der Lobby auf die nächste Runde (bereit, nicht im laufenden Spiel)
  const waitingPlayers = () => lobby.filter((p) => p.st === 'lobby' && p.ready && !(state.players || []).some((q) => q.id === p.id)).sort((x, y) => x.ts - y.ts);
  // Spieler der nächsten Runde: bisherige plus Wartende (max. 4); bei Platzmangel zuerst Abwesende ersetzen
  function nextPlayers() {
    const wait = waitingPlayers().map(({ id, name, slot }) => ({ id, name, slot }));
    let keep = state.players.map(({ id, name, slot }) => ({ id, name, slot }));
    if (keep.length + wait.length > 4 && wait.length) {
      const away = keep.filter((p) => !onlineIds.has(p.id));
      while (keep.length + wait.length > 4 && away.length) keep.splice(keep.indexOf(away.shift()), 1);
    }
    const add = wait.slice(0, Math.max(0, 4 - keep.length));
    return { players: keep.concat(add), joined: add.length > 0 };
  }
  function broadcastState(rolled) {
    if (state.online) Net.send({ t: 'state', s: pub(), rolled: rolled || [] });
  }

  function connectOnline() {
    const { room, name, slot } = state.online;
    netStatus = 'Verbinde …';
    Net.join(room, {
      id: myId, name, slot, st: presenceSt(),
      onMsg: onNetMsg,
      onPresence,
      onStatus(st) {
        if (st === 'ok') { netStatus = ''; Net.send({ t: 'hello', id: myId }); }
        else if (st === 'NO_LIB') netStatus = 'Online-Modul konnte nicht geladen werden (Internet?)';
        else netStatus = 'Verbindung unterbrochen – verbinde neu …';
        if (state.phase === 'lobby') render();
      },
    });
  }

  function leaveRoom(msg) {
    Net.leave();
    clearFx();
    lobby = []; onlineIds = new Set(); offSince = 0;
    setupError = msg || '';
    justRolled = []; busy = false; pendingRoll = null; yatzyRolled = null; setupDrawn = false; lobbyDrawn = false;
    state = { phase: 'setup' };
    save(); render();
  }

  function onPresence(list) {
    lobby = list;
    onlineIds = new Set(list.map((p) => p.id));
    if (!state.online) return;
    if (state.phase === 'lobby') {
      const myIdx = list.findIndex((p) => p.id === myId);
      if (myIdx >= 4) { leaveRoom('Der Raum ist voll (max. 4 Spieler).'); return; }
      // Derselbe Name zweimal (gleichzeitig gewählt)? Wer später kam, wählt neu.
      if (myIdx > 0 && list.slice(0, myIdx).some((p) => p.slot === list[myIdx].slot)) { leaveRoom('Dieser Name ist gerade vergeben. Bitte einen anderen wählen.'); return; }
      // Läuft schon eine Runde im Raum, wartet man in der Lobby (Warteliste), bis sie vorbei ist und neu gestartet wird.
      // Sonst: alle bereit (mindestens 2)? Der erste in der festen Reihenfolge startet für alle.
      const shown = list.filter((p) => p.st === 'lobby').slice(0, 4);
      if (!list.some((p) => p.st !== 'lobby') && shown.length >= 2 && shown.every((p) => p.ready) && shown[0].id === myId) { startOnlineGame(shown); return; }
      render();
    } else if (!busy) {
      render(); // Avatare abdunkeln und Offline-Hinweis aktualisieren
    }
  }

  function beginOnline(m) {
    state = {
      online: state.online, phase: 'game',
      players: m.players.map((p) => ({ id: p.id, name: p.name, slot: p.slot, scores: {} })),
      current: 0, dice: EMPTY_DICE(), held: NO_HOLD(), rollsLeft: 3, gameId: m.gameId, seq: 0, series: m.series || emptySeries(),
    };
    justRolled = []; busy = false; offSince = 0; lastHot = null; fireHoldUntil = 0; bubKey = null; pendingRoll = null; yatzyRolled = null;
    clearFx();
    save(); render();
    snapshotBest();
    setTimeout(() => { if (state.gameId === m.gameId && state.phase === 'game' && state.rollsLeft === 3 && state.current === 0) showHandoff(0); }, 300);
  }

  function onNetMsg(m) {
    if (!state.online || !m) return;
    if (m.t === 'start') {
      if (m.gameId === state.gameId || !m.players.some((p) => p.id === myId)) return;
      // Zwei fast gleichzeitige Starts: das Spiel mit der kleineren Nummer gilt, damit alle dasselbe spielen
      if (state.phase === 'game' && state.seq === 0 && state.gameId < m.gameId) return;
      beginOnline(m);
    } else if (m.t === 'state') {
      applyRemote(m);
    } else if (m.t === 'hello') {
      // Nur Mitspieler des laufenden Spiels bekommen den Stand (beim Wiederverbinden), nicht Fremde in der Lobby
      if (state.gameId && (state.phase === 'game' || state.phase === 'over') && state.players.some((p) => p.id === m.id)) broadcastState([]);
    } else if (m.t === 'chat') {
      if (m.gameId === state.gameId && state.phase !== 'lobby') showChat(m.seat, m.kind, m.value);
    } else if (m.t === 'pick') {
      showPick(m);
    } else if (m.t === 'nudge') {
      if (m.gameId === state.gameId && state.phase === 'game' && !isMyTurn()) showTurnToast(`${state.players[state.current].name} ist dran`);
    } else if (m.t === 'ping') {
      if (state.gameId === m.gameId && state.seq > m.seq) broadcastState([]);
    }
  }

  // Grosser "YATZY!"-Schriftzug zur Explosion; hängt am Seitenrand, damit er das Neuzeichnen überlebt
  function yatzyText(el) {
    const r = el.getBoundingClientRect();
    const t = document.createElement('div');
    t.className = 'yatzy-text';
    t.textContent = 'YATZY!';
    t.style.left = (r.left + r.width / 2) + 'px';
    t.style.top = (r.top + r.height / 2) + 'px';
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 1300);
  }

  // Effekt der Punktewahl bei den anderen: Zahl in der Zelle + Burst + Ton
  let pickPlayed = false;
  function showPick(m) {
    if (m.gameId !== state.gameId || state.phase !== 'game') return;
    const cell = document.querySelector(`[data-cell="${state.current}:${m.cat}"]`);
    if (cell) {
      cell.innerHTML = `<span class="peek picked">${m.pts}</span>`;
      pickFx(cell, state.current);
      if (m.cat === 'yatzy' && m.pts > 0) yatzyText(cell);
    }
    if (m.cat === 'yatzy' && m.pts > 0) Sfx.yatzy(); else Sfx.score(m.pts);
    pickPlayed = true;
  }

  function applyRemote(m) {
    const s = m.s;
    if (!s || !s.players) return;
    if (s.gameId !== state.gameId) {
      // Ein laufendes oder neues Spiel, in dem ich mitspiele (z. B. nach Wiederverbinden)
      if (state.phase === 'lobby' || state.phase === 'over') {
        if (s.players.some((p) => p.id === myId)) {
          state = { ...state, ...s, recordedId: undefined };
          justRolled = []; busy = false; save(); render();
        }   // sonst: in der Lobby auf der Warteliste bleiben
      }
      return;
    }
    if (s.seq <= state.seq) return;
    const prev = state;
    justRolled = m.rolled || [];
    tilts = tilts.map((t, i) => (justRolled[i] ? newTilt() : t));
    pendingRoll = justRolled.some(Boolean) && s.dice.some(Boolean) ? { values: s.dice.slice(), mask: justRolled.slice() } : null;
    // Fünf Gleiche gewürfelt (von jemand anderem): die Feier kommt, sobald die Würfel liegen
    if (pendingRoll && s.current === prev.current && s.dice.every((d) => d && d === s.dice[0])) { yatzyRolled = s.current; if (!has3d()) setTimeout(celebrateRoll, 480); }
    const turnEnded = prev.phase === 'game' && prev.players && s.players.length === prev.players.length && (s.current !== prev.current || s.phase === 'over');
    if (turnEnded) afterTurn(prev, { ...state, ...s });
    state = { ...state, ...s };
    busy = false;
    document.querySelectorAll('.my-turn:not([data-keep])').forEach((t) => t.remove());   // „… ist dran“ verschwindet, sobald der aktive Spieler etwas gemacht hat
    // Töne für Züge der anderen
    if (s.current === prev.current && s.rollsLeft < prev.rollsLeft) { if (!has3d()) Sfx.roll(); }
    else if (s.current !== prev.current || (s.phase === 'over' && prev.phase !== 'over')) {
      if (!pickPlayed) { // Ton nur, falls die Auswahl-Meldung nicht angekommen ist
        const who = prev.players[prev.current];
        const after = s.players[prev.current];
        const key = Object.keys(after.scores).find((k) => who.scores[k] === undefined);
        const pts = key ? after.scores[key] : 0;
        if (key === 'yatzy' && pts > 0) Sfx.yatzy(); else Sfx.score(pts);
      }
      pickPlayed = false;
    }
    if (s.phase === 'over' && prev.phase !== 'over') setTimeout(() => Sfx.win(), 250);
    save();
    maybeRecord();
    render();
  }

  function enterLobby() {
    const slot = currentSlot();
    const name = ONLINE_NAMES[slot];
    setupError = '';
    state = { phase: 'lobby', online: { room: ROOM, name, slot } };
    lobbyDrawn = false;
    save(); render();
    connectOnline();
  }
  function startOnlineGame(players, series) {
    const m = { gameId: rid(), players: players.map(({ id, name, slot }) => ({ id, name, slot })), series: series || emptySeries() };
    beginOnline(m);
    Net.send({ t: 'start', ...m });
  }

  // ---------- Spiel-Logik ----------
  function roll() {
    if (state.rollsLeft === 0 || state.phase !== 'game' || busy || !isMyTurn()) return;
    if (has3d() && Dice3D.busy()) return;   // erst wenn die Würfel liegen
    const dice = state.dice.map((d, i) => (state.held[i] && d ? d : 1 + Math.floor(Math.random() * 6)));
    justRolled = dice.map((_, i) => !(state.held[i] && state.dice[i]));
    tilts = tilts.map((t, i) => (justRolled[i] ? newTilt() : t));
    const held = state.held; // gehaltene Würfel bleiben auch nach dem letzten Wurf gerade
    pendingRoll = { values: dice.slice(), mask: justRolled.slice() };
    if (dice.every((d) => d === dice[0])) yatzyRolled = state.current;   // fünf Gleiche: sobald die Würfel liegen, gibt es die Feier
    set({ dice, held, rollsLeft: state.rollsLeft - 1, seq: state.seq + 1 });
    if (yatzyRolled !== null && !has3d()) setTimeout(celebrateRoll, 480);
    broadcastState(justRolled);
    if (has3d()) Sfx.rollHaptic(); else Sfx.roll();   // mit 3D-Würfeln kommt der Ton vom Aufprall
  }

  let seenHoldHint = (() => { try { return localStorage.getItem('yatzy-hold-hint') === '1'; } catch { return false; } })();
  function toggleHold(i) {
    if (state.rollsLeft === 3 || state.rollsLeft === 0 || busy || !isMyTurn()) return;
    if (!seenHoldHint) { seenHoldHint = true; try { localStorage.setItem('yatzy-hold-hint', '1'); } catch { /* ignorieren */ } }
    const held = state.held.slice();
    held[i] = !held[i];
    if (held[i]) Sfx.hold(); else Sfx.release();
    justRolled = [];
    set({ held, seq: state.seq + 1 });
    broadcastState([]);
  }

  function commit(catId) {
    const who = state.current;
    const players = state.players.map((pl, i) => {
      if (i !== who) return pl;
      const scores = { ...pl.scores, [catId]: score(catId, state.dice) };
      return { ...pl, scores, hist: [...(pl.hist || []), total(scores)], y: (pl.y || 0) + (state.dice.every((d) => d && d === state.dice[0]) ? 1 : 0) };   // y: wie oft 5 gleiche gewürfelt wurden; hist: Punktestand nach jeder Runde (für den Spielverlauf)
    });
    const done = players.every((pl) => Object.keys(pl.scores).length === CATEGORIES.length);
    const next = {
      players,
      current: done ? who : (who + 1) % players.length,
      dice: EMPTY_DICE(), held: NO_HOLD(), rollsLeft: 3,
      phase: done ? 'over' : 'game',
      seq: state.seq + 1,
      records: done ? calcRecords(players) : undefined, // Rekord-Effekt sehen alle gleich
    };
    justRolled = []; busy = false;
    afterTurn(state, { ...state, ...next });
    set(next);
    broadcastState([]);
    if (done) { maybeRecord(); setTimeout(() => Sfx.win(), 250); }
  }

  // Was nach jedem Zug auf allen Geräten zu sehen ist (eigener Zug oder Zug eines Mitspielers).
  // Wird aufgerufen, bevor der neue Stand gezeichnet wird.
  function afterTurn(prev, next) {
    const who = prev.current, before = prev.players[who], after = next.players[who];
    if (!before || !after) return;
    const key = Object.keys(after.scores).find((k) => before.scores[k] === undefined);
    if (key) lastPick = { i: who, cat: key };
    if (next.phase !== 'game') return;
    const gotBonus = !bonus(before.scores) && bonus(after.scores) > 0;
    const left = (list) => CATEGORIES.length - Math.min(...list.map((pl) => Object.keys(pl.scores).length));
    const finalStarts = left(next.players) === FINAL_ROUNDS && left(prev.players) === FINAL_ROUNDS + 1;   // eben wurde die letzte Runde vor dem Endspurt fertig
    const finaleWait = gotBonus ? 1900 : 260;   // Reihenfolge: (Bonus,) Notiz «Endspurt», Feuer, dann «X ist dran»
    const handoffWait = finaleWait + (finalStarts ? 2600 : 0);
    if (finalStarts) fireHoldUntil = Date.now() + finaleWait + 1200;   // erst die Notiz, dann das Feuer
    if (gotBonus) showBonus(after, who);
    const gid = next.gameId, cur = next.current;
    const still = () => state.phase === 'game' && state.gameId === gid;
    // «X ist dran» nur, solange X noch nicht gewürfelt hat
    if (cur !== who) setTimeout(() => { if (still() && state.current === cur && state.rollsLeft === 3) showHandoff(cur); }, handoffWait);
    if (finalStarts) {
      setTimeout(() => { if (still()) showFinale(); }, finaleWait);
      setTimeout(() => { if (still()) render(); }, finaleWait + 1250);
    }
  }

  // Burst-Effekt auf dem Feld, danach eintragen
  function choose(catId, bubble) {
    const p = state.players[state.current];
    if (busy || !isMyTurn() || p.scores[catId] !== undefined || state.rollsLeft === 3) return;
    busy = true;
    bubble.classList.add('pressed');
    pickFx(bubble.parentElement, state.current);
    const pts = score(catId, state.dice);
    if (catId === 'yatzy' && pts > 0) yatzyText(bubble);
    if (catId === 'yatzy' && pts > 0) Sfx.yatzy(); else Sfx.score(pts);
    if (state.online) Net.send({ t: 'pick', gameId: state.gameId, cat: catId, pts }); // alle sehen den Effekt
    setTimeout(() => commit(catId), 380);
  }
  // Ring und Funken in der Spielerfarbe; hängen am Seitenrand, damit sie das Neuzeichnen überleben
  function pickFx(cell, i) {
    const r = cell.getBoundingClientRect();
    const fx = document.createElement('div');
    fx.className = 'pick-fx';
    fx.style.cssText = `left:${r.left + r.width / 2}px;top:${r.top + r.height / 2}px;--pc:${pcol(i)}`;
    fx.innerHTML = `<div class="ripple"></div><div class="sparks">${[0, 45, 90, 135, 180, 225, 270, 315].map((a) => `<i style="--a:${a}deg"></i>`).join('')}</div>`;
    document.body.appendChild(fx);
    setTimeout(() => fx.remove(), 700);
  }

  // ---------- Rendering ----------
  function soundIcon() {
    return Sfx.isOn()
      ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor"/><path d="M15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/></svg>'
      : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z" fill="currentColor"/><path d="M16 9.5l5 5M21 9.5l-5 5"/></svg>';
  }
  // Wortmarke (selbst gezeichnet): YATZY aus lauter Würfelaugen, jeder Buchstabe in einem Raster von 5 × 7 Punkten
  const WM_DOTS = [[0,0,0.00],[40,0,2.20],[0,10,0.25],[40,10,2.45],[10,20,1.05],[30,20,2.15],[20,30,1.85],[20,40,2.10],[20,50,2.35],[20,60,2.60],[70,0,3.85],[80,0,4.40],[90,0,4.95],[60,10,3.55],[100,10,5.75],[60,20,3.80],[100,20,6.00],[60,30,4.05],[70,30,4.60],[80,30,5.15],[90,30,5.70],[100,30,6.25],[60,40,4.30],[100,40,6.50],[60,50,4.55],[100,50,6.75],[60,60,4.80],[100,60,7.00],[120,0,6.60],[130,0,7.15],[140,0,7.70],[150,0,8.25],[160,0,8.80],[140,10,7.95],[140,20,8.20],[140,30,8.45],[140,40,8.70],[140,50,8.95],[140,60,9.20],[180,0,9.90],[190,0,10.45],[200,0,11.00],[210,0,11.55],[220,0,12.10],[220,10,12.35],[210,20,12.05],[200,30,11.75],[190,40,11.45],[180,50,11.15],[180,60,11.40],[190,60,11.95],[200,60,12.50],[210,60,13.05],[220,60,13.60],[240,0,13.20],[280,0,15.40],[240,10,13.45],[280,10,15.65],[250,20,14.25],[270,20,15.35],[260,30,15.05],[260,40,15.30],[260,50,15.55],[260,60,15.80]];
  function wordmark() {
    return `<svg class="wm" viewBox="-7 -7 300 74" role="img" aria-label="Yatzy"><defs><radialGradient id="wmPip" cx="38%" cy="32%" r="75%"><stop offset="0" stop-color="#4a5056"/><stop offset=".55" stop-color="#24282c"/><stop offset="1" stop-color="#121417"/></radialGradient></defs>${WM_DOTS.map(([x, y, k]) => `<circle class="dt" style="--k:${k}" cx="${x}" cy="${y}" r="4.3"/>`).join('')}</svg>`;
  }
  const MINI_PIPS = { 1: [[50, 50]], 2: [[30, 30], [70, 70]], 3: [[30, 30], [50, 50], [70, 70]], 4: [[30, 30], [70, 30], [30, 70], [70, 70]],
    5: [[30, 30], [70, 30], [50, 50], [30, 70], [70, 70]], 6: [[30, 27], [70, 27], [30, 50], [70, 50], [30, 73], [70, 73]] };


  // Teilen: zuerst das Teilen-Fenster des Geräts (iPhone), sonst Link kopieren, sonst den Link zum Abschreiben zeigen
  async function shareApp() {
    const url = location.origin + location.pathname; // ohne Zusätze wie ?testroom
    if (navigator.share) {
      try { await navigator.share({ title: 'Yatzy', text: 'Spiel mit uns Yatzy!', url }); return; }
      catch (e) { if (e && e.name === 'AbortError') return; }   // selbst abgebrochen: nichts weiter tun
    }
    if (await copyText(url)) { bigBanner('Link kopiert ✓', 1700, true); return; }
    showLinkPop(url);
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* weiter mit dem zweiten Weg */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text; ta.setAttribute('readonly', ''); ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
      document.body.appendChild(ta); ta.select(); ta.setSelectionRange(0, text.length);
      const ok = document.execCommand('copy'); ta.remove(); return ok;
    } catch { return false; }
  }
  function showLinkPop(url) {
    const el = document.createElement('div');
    el.className = 'pop-overlay';
    el.innerHTML = `<div class="pop"><h2>Link zum Spiel</h2><input class="link-field" readonly value="${h(url)}"><button class="cta dark" id="lk-close">Schliessen</button></div>`;
    document.body.appendChild(el);
    const f = el.querySelector('.link-field'); setTimeout(() => { f.focus(); f.select(); }, 50);
    el.onclick = (e) => { if (e.target === el || e.target.closest('#lk-close')) closePop(el); };
  }
  function wireSound() {
    document.getElementById('snd').onclick = (e) => {
      Sfx.setOn(!Sfx.isOn());
      e.currentTarget.innerHTML = soundIcon();
      Sfx.hold();
    };
  }

  let setupDrawn = false;   // Logo nur beim ersten Mal mit Bewegung zeigen
  let lobbyDrawn = false;   // im Warteraum: Logo beim Betreten mit Bewegung, danach ruhig (er zeichnet sich oft neu)
  const topBar = (fresh, share = true) => `<div class="s-top"><div class="hero ${fresh ? '' : 'still'}">${wordmark()}</div>
    ${share ? '<button class="icon-btn" id="share" aria-label="Link teilen"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3.5M7.5 8 12 3.5 16.5 8"/><path d="M6 11H5.5A1.5 1.5 0 0 0 4 12.5v6A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5v-6a1.5 1.5 0 0 0-1.5-1.5H18"/></svg></button>' : ''}
    <button class="icon-btn" id="snd" aria-label="Ton an/aus">${soundIcon()}</button></div>`;

  // Startseite: «Wer bist du?» – Namen, die im Raum schon vergeben sind, lassen sich nicht wählen
  function whoTile(i, slot) {
    const taken = takenSlots.has(i);
    const nm = ONLINE_NAMES[i];   // Gast heisst einfach «Gast»
    return `<button class="who-tile ${i === slot && !taken ? 'on' : ''} ${taken ? 'taken' : ''}" data-slot="${i}" style="--pc:${COLORS[i]}" ${taken ? 'disabled' : ''} aria-pressed="${i === slot}">
      ${avatar({ name: nm, slot: i }, i)}<span class="wn">${h(nm)}</span><span class="ws">${taken ? 'besetzt' : ''}</span></button>`;
  }
  // Beim Beobachten des Raums nur die Kacheln auffrischen (das Namensfeld behält dabei den Fokus)
  function patchWho(slot) {
    document.querySelectorAll('[data-slot]').forEach((b) => {
      const i = +b.dataset.slot, taken = takenSlots.has(i);
      b.classList.toggle('on', i === slot && !taken);
      b.classList.toggle('taken', taken);
      b.disabled = taken;
      const ws = b.querySelector('.ws'); if (ws) ws.textContent = taken ? 'besetzt' : '';
    });
    const j = document.getElementById('ojoin');
    if (j) j.disabled = takenSlots.size >= 4;
    const f = document.getElementById('full');
    if (f) f.hidden = takenSlots.size < 4;
  }
  function renderSetup() {
    const fresh = !setupDrawn; setupDrawn = true;
    const slot = currentSlot();
    app.innerHTML = `
      <div class="setup">
        ${topBar(fresh)}
        <section class="panel who-card">
          <h3 class="eyebrow">Wer bist du?</h3>
          <div class="who">${[0, 1, 2, 3].map((i) => whoTile(i, slot)).join('')}</div>
          <div class="err" id="full" ${takenSlots.size >= 4 ? '' : 'hidden'}>Der Raum ist voll (4 Spieler).</div>
          ${setupError ? `<div class="err">${h(setupError)}</div>` : ''}
        </section>
        <button class="cta" id="ojoin" ${takenSlots.size >= 4 ? 'disabled' : ''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><circle cx="8.5" cy="8.5" r="1.4" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/></svg>Zum Spiel</button>
        ${boardHTML()}
      </div>`;
    wireSound();
    document.getElementById('share').onclick = shareApp;
    app.querySelectorAll('[data-slot]').forEach((b) => b.onclick = () => { if (b.disabled) return; setupError = ''; setPick({ slot: +b.dataset.slot }); render(); });
    document.getElementById('ojoin').onclick = enterLobby;
    startPeek();
    if (REMOTE) refreshBoard();
  }

  // Warteraum: wer ist da, wer ist bereit; läuft schon eine Runde, kommt man auf die Warteliste
  function renderLobby() {
    const playing = lobby.filter((p) => p.st !== 'lobby');
    const running = playing.length > 0;
    const inLobby = lobby.filter((p) => p.st === 'lobby');
    const waitOrder = inLobby.filter((p) => p.ready).sort((x, y) => x.ts - y.ts);
    const me = lobby.find((p) => p.id === myId);
    const iReady = !!(me && me.ready);
    const row = (p, tag, cls = '') => `<div class="lrow ${cls}" data-key="${h(p.id)}" data-sig="${h(p.name)}|${p.slot}">${avatar(p, p.slot)}<span class="nm">${h(p.name)}${p.id === myId ? '<em>du</em>' : ''}</span>${tag}</div>`;
    const shown = running ? lobby : inLobby.slice(0, 4);
    const rows = running
      ? playing.map((p) => row(p, '<span class="tag play">spielt</span>')).join('')
        + inLobby.map((p) => row(p, p.ready ? `<span class="tag on">Warteliste ${waitOrder.indexOf(p) + 1}</span>` : '<span class="tag">wartet</span>', p.ready ? 'ready' : '')).join('')
      : shown.map((p) => row(p, p.ready ? '<span class="tag on">bereit ✓</span>' : '<span class="tag">noch nicht bereit</span>', p.ready ? 'ready' : '')).join('')
        + Array.from({ length: Math.max(0, 4 - shown.length) }, (_, k) => `<div class="lrow free" data-key="frei${k}" data-sig="frei"><span class="slot-free"></span><span class="nm">frei</span></div>`).join('');
    const hint = netStatus
      || (running
        ? (iReady ? 'Du bist auf der Warteliste. Sobald die Runde vorbei ist und jemand «Nochmals spielen» tippt, bist du dabei.'
          : 'Gerade läuft eine Runde. Tippe unten: Du kommst auf die Warteliste und spielst die nächste Runde mit.')
        : inLobby.length < 2 ? 'Warte auf Mitspieler. Es braucht mindestens zwei.'
          : iReady ? 'Das Spiel startet, sobald alle bereit sind.' : 'Tippe auf «Ich bin bereit». Das Spiel startet, sobald alle bereit sind.');
    const card = `<section class="panel lobby-card">
          <div class="bt"><h3 class="eyebrow">${running ? 'Spielraum' : 'Warteraum'}</h3><span class="eyebrow cnt">${Math.min(lobby.length, 4)} von 4</span></div>
          <div class="lplayers">${rows || '<div class="bempty">Verbinde …</div>'}</div>
          <p class="lhint">${h(hint)}</p>
        </section>`;
    const ready = `<button class="cta ${iReady ? 'dark' : ''}" id="oready" ${me ? '' : 'disabled'}>${running ? (iReady ? 'Auf der Warteliste ✓' : 'Auf die Warteliste') : iReady ? 'Bereit ✓' : 'Ich bin bereit'}${iReady ? '<small>Tippen zum Abbrechen</small>' : ''}</button>`;
    const lobbyEl = app.querySelector('.setup.lobby');
    if (lobbyDrawn && lobbyEl) {
      // Warteraum steht schon: nur Liste und Knopf erneuern, das Logo (und seine Bewegung) bleibt unberührt
      const c = lobbyEl.querySelector('.lobby-card'), r = lobbyEl.querySelector('#oready');
      patchLobbyCard(c, card);
      if (r.outerHTML.replace(/<input[^>]*>/g, '') !== ready) r.outerHTML = ready;
    } else {
      app.innerHTML = `
      <div class="setup lobby">
        ${topBar(true, false)}
        ${card}
        ${ready}
        <button class="ghost" id="oleave">Verlassen</button>
      </div>`;
      wireSound();
      document.getElementById('oleave').onclick = () => leaveRoom();
      lobbyDrawn = true;
    }
    document.getElementById('oready').onclick = () => Net.setReady(!iReady);
  }

  // Warteraum aktualisieren, ohne Bestehendes neu zu bauen: wer schon da ist, bleibt als Zeile stehen (Foto flackert nicht),
  // nur Text und Markierung werden angepasst; neue Zeilen werden eingeblendet, verschwundene entfernt.
  function patchLobbyCard(c, html) {
    const tmp = document.createElement('div'); tmp.innerHTML = html;
    const nc = tmp.firstElementChild;
    ['.bt', '.lhint'].forEach((sel) => { const o = c.querySelector(sel), n = nc.querySelector(sel); if (o && n && o.innerHTML !== n.innerHTML) o.replaceWith(n); });
    const box = c.querySelector('.lplayers'), nbox = nc.querySelector('.lplayers');
    if (!box || !nbox) { c.replaceWith(nc); return; }
    const old = new Map([...box.children].filter((e) => e.dataset.key).map((e) => [e.dataset.key, e]));
    const next = [...nbox.children].map((n) => {
      const o = old.get(n.dataset.key);
      if (!o || o.dataset.sig !== n.dataset.sig) return n;   // neu (oder anderer Name): frisch einblenden
      old.delete(n.dataset.key);
      o.className = n.className + ' still';
      const on = o.querySelector('.nm'), nn = n.querySelector('.nm');
      if (on && nn && on.innerHTML !== nn.innerHTML) on.innerHTML = nn.innerHTML;
      const ot = o.querySelector('.tag'), nt = n.querySelector('.tag');
      if (ot && nt) { if (ot.outerHTML !== nt.outerHTML) ot.replaceWith(nt); } else if (nt) o.appendChild(nt); else if (ot) ot.remove();
      return o;
    });
    // nur einfügen oder entfernen, was sich geändert hat; bestehende Zeilen bleiben, wo sie sind
    next.forEach((e, k) => { if (box.children[k] !== e) box.insertBefore(e, box.children[k] || null); });
    while (box.children.length > next.length) box.lastElementChild.remove();
  }

  function dieHTML(v, i) {
    const cls = ['die', state.held[i] ? 'held' : '', !v ? 'empty' : '', justRolled[i] ? 'roll' : ''].join(' ');
    const t = tilts[i];
    const pips = Array.from({ length: 9 }, (_, k) => `<span class="c2">${v && PIPS[v].includes(k) ? '<span class="pip"></span>' : ''}</span>`).join('');
    return `<button class="${cls}" style="--r:${t.r}deg;--x:${t.x}px" data-die="${i}" aria-label="Würfel ${v || 'leer'}">${pips}</button>`;
  }

  function cellValue(p, id) {
    if (id === '_sum') return { v: upperSum(p.scores), soft: false };
    if (id === '_total') return { v: total(p.scores), soft: false };
    if (id === '_bonus') {
      if (bonus(p.scores)) return { v: bonus(p.scores), got: true };
      const filled = CATEGORIES.filter((c) => c.upper && p.scores[c.id] !== undefined);
      if (!filled.length) return { v: '', soft: true };
      const par = filled.reduce((a, c) => a + 3 * (CATEGORIES.indexOf(c) + 1), 0);
      const d = filled.reduce((a, c) => a + p.scores[c.id], 0) - par;
      return { v: d > 0 ? '+' + d : d < 0 ? '−' + -d : '±0', soft: true, up: d >= 0 };
    }
    return { v: p.scores[id] !== undefined ? p.scores[id] : '', nil: p.scores[id] === 0 };
  }

  // ---------- Nachrichten und Emojis (online): erscheinen kurz beim Avatar des Absenders ----------
  const liveChat = (i) => (chatShow[i] && chatShow[i].until > Date.now() ? chatShow[i] : null);
  function showChat(seat, kind, value) {
    if (!state.players || seat < 0 || seat >= state.players.length) return;
    if (kind === 'text' ? !CHAT_TEXTS.includes(value) : !CHAT_EMOJIS.includes(value)) return;   // nur bekannte Nachrichten annehmen
    chatShow[seat] = { kind, value, until: Date.now() + 5000 };
    Sfx.chat();
    if (state.phase === 'game' || state.phase === 'over') render();
    clearTimeout(chatTimer);
    chatTimer = setTimeout(function tick() {
      const now = Date.now(); let left = 0, gone = false;
      Object.keys(chatShow).forEach((k) => { if (chatShow[k].until <= now) { delete chatShow[k]; gone = true; } else left++; });
      if (gone && (state.phase === 'game' || state.phase === 'over')) render();   // nur neu zeichnen, wenn etwas verschwindet (sonst startet die Animation immer wieder neu)
      if (left) chatTimer = setTimeout(tick, 400);
    }, 5100);
  }
  function sendChat(kind, value) {
    const now = Date.now();
    if (!state.online || now - lastChatSent < 1200) return;   // höchstens eine Nachricht alle 1,2 Sekunden
    lastChatSent = now;
    const seat = state.players.findIndex((p) => p.id === myId);
    if (seat < 0) return;
    Net.send({ t: 'chat', gameId: state.gameId, seat, kind, value });
    showChat(seat, kind, value);
  }
  function openChat() {
    const el = document.createElement('div');
    el.className = 'pop-overlay';
    el.innerHTML = `<div class="chat-pop">
      <div class="ct">${CHAT_TEXTS.map((t) => `<button data-t="${h(t)}">${h(t)}</button>`).join('')}</div>
      <div class="ce">${CHAT_EMOJIS.map((e) => `<button data-e="${e}" aria-label="Emoji">${e}</button>`).join('')}</div></div>`;
    document.body.appendChild(el);
    el.onclick = (e) => { if (e.target === el) el.remove(); };
    el.querySelectorAll('[data-t]').forEach((b) => b.onclick = () => { el.remove(); sendChat('text', b.dataset.t); });
    el.querySelectorAll('[data-e]').forEach((b) => b.onclick = () => { el.remove(); sendChat('emoji', b.dataset.e); });
  }

  const offline = (p) => state.online && onlineIds.size > 0 && p.id !== myId && !onlineIds.has(p.id);

  let bubKey = null, lastHot = null;
  const FINAL_ROUNDS = 3;   // so viele Runden vor Schluss beginnt der Endspurt
  let fireHoldUntil = 0;    // das Feuer wartet, bis die Notiz «Endspurt» zu sehen war
  function renderGame() {
    checkLiveRecord();
    const n = state.players.length;
    const cols = Math.max(n, 3); // 1–2 Spieler: leere Spalten, damit das Blatt wie bei 3 Spielern aussieht
    const pad = (cell) => cell.repeat(cols - n);
    const rolled = state.rollsLeft < 3;
    const mine = isMyTurn();
    const curColor = pcol(state.current);
    const cur = state.players[state.current];
    const curName = cur.name;
    const settling = has3d() && (!!pendingRoll || Dice3D.busy());   // Würfel rollen noch: Punkte erst zeigen, wenn sie liegen
    const actives = rolled && state.phase === 'game' && !settling; // Vorschau für alle: Blasen für den, der dran ist, Zahlen für die anderen
    let optIndex = 0;
    const just = lastPick; lastPick = null;
    const bk = actives ? `${state.gameId}:${state.current}:${state.rollsLeft}` : null;   // Blasen nur nach einem neuen Wurf einblenden, nicht bei jedem Halten
    const bubIn = bk && bk !== bubKey; bubKey = bk;

    const header = `<div class="row hd" style="--n:${cols}"><span></span>${state.players.map((_, i) => `<span class="c ${i === state.current ? 'act' : ''}" style="--pc:${pcol(i)}"></span>`).join('')}${pad('<span class="c" style="background:none"></span>')}</div>`;
    // Endspurt: ab 3 Runden vor Schluss brennt unten das Total des Führenden (bei Gleichstand alle Führenden)
    const roundsLeft = CATEGORIES.length - Math.min(...state.players.map((p) => Object.keys(p.scores).length));
    const tots = state.players.map((p) => total(p.scores)), topT = Math.max(...tots);
    const hot = n > 1 && state.phase === 'game' && roundsLeft <= FINAL_ROUNDS && topT > 0 && Date.now() >= fireHoldUntil ? tots.map((t, i) => (t === topT ? i : -1)).filter((i) => i >= 0) : [];
    const hotKey = hot.join(',');
    if (lastHot && hotKey && hotKey !== lastHot) setTimeout(() => Sfx.fire(), 350);   // Feuer springt zu einem anderen Spieler über
    const ignite = lastHot === '' && !!hotKey;   // Feuer entfacht gerade: von unten aufsteigen lassen
    lastHot = hotKey;
    const now = Date.now() / 1000, dl = (dur, off = 0) => `-${((now + off) % dur).toFixed(2)}s`;   // Bewegung läuft beim Neuzeichnen nahtlos weiter
    const fire = hot.map((i) => `<div class="fire ${i === cols - 1 ? 'edge' : ''} ${ignite ? 'ignite' : ''}" style="--i:${i};--cols:${cols}">
        ${[0, 1, 2, 3, 4].map((k) => `<b style="left:${12 + ((k * 37) % 76)}%;animation-duration:${(2.6 + (k % 3) * 0.5).toFixed(1)}s;animation-delay:${dl(2.6 + (k % 3) * 0.5, k * 0.9)}"></b>`).join('')}
        <div class="flames">${[0, 1, 2, 3, 4, 5].map((k) => `<i style="animation-delay:${dl(0.9, k * 0.31)}"></i>`).join('')}</div></div>`).join('');
    const up = upperSum(cur.scores);
    const meter = `<span class="meter ${up >= BONUS_THRESHOLD ? 'full' : ''}"><i style="width:${Math.min(100, Math.round((100 * up) / BONUS_THRESHOLD))}%"></i></span>`;

    const rows = ROW_ORDER.map((id) => {
      const special = id.startsWith('_');
      const free = !special && cur.scores[id] === undefined && actives;
      const s = free ? score(id, state.dice) : 0;
      const cells = state.players.map((p, i) => {
        const isCur = i === state.current;
        const cv = cellValue(p, id);
        let inner = cv.v;
        if (free && isCur) {
          if (mine) {
            // Feste Seite pro Feld (Einser links, Zweier rechts, Dreier links, …), egal was schon eingetragen ist
            const side = CATEGORIES.findIndex((c) => c.id === id) % 2 === 0 ? 'L' : 'R';
            inner = `<button class="bubble ${side} ${s ? '' : 'zero'} ${bubIn ? 'in' : ''}" data-cat="${id}" style="--k:${optIndex++}" aria-label="${h(label(id))}: ${s} Punkte">${s}</button>${s ? `<span class="peek">${s}</span>` : ''}`; // Blase und Zahl im Feld
          } else {
            inner = s ? `<span class="peek">${s}</span>` : ''; // Mitspieler sehen nur Zahlen, keine Nullen
          }
        } else if (just && just.i === i && just.cat === id) inner = `<span class="ink">${inner}</span>`;
        const cls = ['c', isCur ? 'act' : '', id === '_total' && hot.includes(i) ? 'hot' : '', free && isCur && s > 0 ? 'optc' : '', cv.soft ? 'soft' : '', cv.up ? 'up' : '', cv.got ? 'got' : '', cv.nil ? 'nil' : '', just && just.i === i && just.cat === id ? 'just' : ''].join(' ');
        return `<div class="${cls}" data-cell="${i}:${id}" style="--pc:${pcol(i)}">${inner}</div>`;
      }).join('') + pad('<div class="c"></div>');
      const cls = ['row', free && s > 0 ? 'opt' : '', id === '_bonus' ? 'rule soft-lab' : '', id === '_sum' ? 'top3 strong' : '', id === '_total' ? 'top3 tot strong' : '', id === 'sixes' || id === 'yatzy' ? 'nob' : '', id === 'yatzy' ? 'ytz' : ''].join(' ');
      const lab = special ? (id === '_sum' ? `${label(id)}${meter}` : label(id)) : label(id);
      return `<div class="${cls}" style="--n:${cols}"><div class="lab">${lab}</div>${cells}</div>`;
    }).join('');

    const players = state.players.map((p, i) => {
      const c = liveChat(i);
      return `
      <div class="pl ${i === state.current ? 'cur' : ''} ${offline(p) ? 'off' : ''} ${hot.includes(i) ? 'hot' : ''}" style="--ad:-${Date.now() % 1800}ms">${c && c.kind === 'emoji' ? `<div class="avatar emoji"><span class="em e${CHAT_EMOJIS.indexOf(c.value)}">${c.value}</span></div>` : avatar(p, i)}
        <div class="pi"><div class="nm">${h(p.name)}</div><div class="ps">${total(p.scores)}<span> Punkte</span></div></div>
        ${c && c.kind === 'text' ? `<div class="chat-bubble">${h(c.value)}</div>` : ''}</div>`;
    }).join('');

    const hint = state.phase === 'game' && mine && state.rollsLeft < 3 && state.rollsLeft > 0 && !settling && !state.held.some(Boolean) && state.rollsLeft === 2 && !seenHoldHint
      ? '<div class="dice-hint">Würfel antippen<br>zum Behalten</div>' : '';
    const pips = [0, 1, 2].map((k) => `<i class="${k < 3 - state.rollsLeft ? 'used' : ''}"></i>`).join('');
    const oldPl = app.querySelector('.players');   // Avatare nur neu bauen, wenn sich etwas an ihnen ändert (sonst zucken die Fotos beim Antippen)
    const plT = performance.now(), plAnim = oldPl ? oldPl.getAnimations({ subtree: true }).map((a) => [a.effect.target, a.animationName, a.currentTime]) : [];
    const plSig = players.replace(/--ad:[^"]*/g, '').replace(/class="pl [^"]*"/g, 'class="pl"').replace(/<div class="ps">.*?<\/div>/g, '');   // „dran“, „offline“ und Punktestand gehören nicht zur Signatur
    app.innerHTML = `
      <div class="game ${n >= 4 ? 'many' : 'few'} n${n}">
        <section class="card" style="--ac:${curColor};--n:${cols}">${fire}${header}${rows}</section>
        <aside class="side" style="--mt:${(n === 1 ? 50 : 8) + n * (n >= 4 ? 34 : 46) + 64}px">
          <div class="sky"><div class="orb"></div></div>
          <div class="players">${players}</div>
          <div class="dice" id="diceArea">${has3d() ? '' : state.dice.map(dieHTML).join('')}${hint}</div>
          <div class="btns">
            <button class="round big ${rolled || !mine ? '' : 'pulse'}" style="--pc:${curColor}" id="roll" aria-label="Würfeln, noch ${state.rollsLeft} Würfe" ${state.rollsLeft === 0 || state.phase !== 'game' || !mine ? 'disabled' : ''}>
              <span class="nm" style="font-size:${curName.length <= 5 ? 17 : curName.length <= 7 ? 15 : 12}px">${state.rollsLeft === 0 && state.phase === 'game' ? 'Wählen' : h(curName)}</span>
              <span class="rl">${pips}</span>
            </button>
            <div class="sm">
              ${state.online ? '<button class="round" id="chat" aria-label="Nachricht"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 3C6.5 3 2.5 6.6 2.5 11c0 2.3 1.1 4.3 2.9 5.7L4.6 21l4.3-2.2c1 .3 2 .4 3.1.4 5.5 0 9.5-3.6 9.5-8S17.5 3 12 3z"/></svg></button>' : ''}
              <button class="round" id="menu" aria-label="Menü"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M5 8h14M5 16h14"/></svg></button>
            </div>
          </div>
        </aside>
      </div>`;
    const newPl = app.querySelector('.players');
    if (oldPl && oldPl.dataset.sig === plSig) {
      newPl.replaceWith(oldPl);
      // Spielerwechsel: nur die Markierungen umschalten, die Avatare (und ihre Fotos) bleiben stehen
      oldPl.querySelectorAll('.pl').forEach((e, i) => {
        e.classList.toggle('cur', i === state.current);
        e.classList.toggle('off', !!offline(state.players[i]));
        e.classList.toggle('hot', hot.includes(i));
        if (e.classList.contains('cur') && !plAnim.some((x) => x[0] === e.querySelector('.avatar'))) e.style.setProperty('--ad', `-${Date.now() % 1800}ms`);
        const ps = e.querySelector('.ps'); if (ps) ps.innerHTML = `${total(state.players[i].scores)}<span> Punkte</span>`;
      });
      // Einsetzen startet die Animationen neu: Puls und Ring dort weiterlaufen lassen, wo sie waren
      oldPl.getAnimations({ subtree: true }).forEach((a) => { const o = plAnim.find((x) => x[0] === a.effect.target && x[1] === a.animationName); if (o) a.currentTime = o[2] + (performance.now() - plT); });
    } else newPl.dataset.sig = plSig;

    app.querySelectorAll('[data-die]').forEach((b) => b.onclick = () => toggleHold(+b.dataset.die));
    if (has3d()) {   // 3D-Würfel: eine dauerhafte Zeichenfläche, die bei jedem Neuaufbau in den neuen Würfelbereich umzieht
      Dice3D.mount(document.getElementById('diceArea'));
      if (pendingRoll) { const r = pendingRoll; pendingRoll = null; Dice3D.roll(r.values, r.mask); }
      else Dice3D.setDice(state.dice, state.held);
    }
    // Punkte-Blase: gedrückt halten markiert sie, Finger wegwischen bricht ab, erst Loslassen auf der Blase wählt sie.
    // Die Entscheidung fällt nur beim Loslassen und nur nach der letzten bekannten Fingerposition (auch wenn der durchsichtige
    // Vibrations-Schalter unter der Blase beim Drücken schon einen Klick auslöst, wird dieser frühe Klick ignoriert).
    app.querySelectorAll('[data-cat]').forEach((b) => {
      b.style.touchAction = 'none';
      let down = false, lx = 0, ly = 0, sx = 0, sy = 0, st = 0, fired = 0;
      const pt = (e) => (e.changedTouches && e.changedTouches[0]) || (e.touches && e.touches[0]) || e;
      const inside = () => { const r = b.getBoundingClientRect(), m = 6; return lx >= r.left - m && lx <= r.right + m && ly >= r.top - m && ly <= r.bottom + m; };
      const pick = () => { if (Date.now() - fired < 500) return; fired = Date.now(); choose(b.dataset.cat, b); };
      const track = (e) => { const p = pt(e); lx = p.clientX; ly = p.clientY; if (down) b.classList.toggle('arm', inside()); };
      const stop = () => {
        window.removeEventListener('pointermove', track, true); window.removeEventListener('touchmove', track, true);
        window.removeEventListener('pointerup', up, true); window.removeEventListener('touchend', up, true); window.removeEventListener('pointercancel', cancel, true);
        down = false; b.classList.remove('arm');
      };
      const up = (e) => { if (!down) return; track(e); const ok = inside(); stop(); if (ok) pick(); };
      const cancel = () => {   // vom System abgebrochen: nur als Tipp werten, wenn der Finger kaum bewegt wurde
        const still = Math.abs(lx - sx) < 10 && Math.abs(ly - sy) < 10 && Date.now() - st < 500;
        const ok = inside(); stop(); if (ok && still) pick();
      };
      b.onpointerdown = (e) => {
        if (busy || !isMyTurn() || e.button > 0 || down) return;
        down = true; st = Date.now(); lx = sx = e.clientX; ly = sy = e.clientY; b.classList.add('arm');
        window.addEventListener('pointermove', track, true); window.addEventListener('touchmove', track, true);
        window.addEventListener('pointerup', up, true); window.addEventListener('touchend', up, true); window.addEventListener('pointercancel', cancel, true);
      };
      b.onclick = (e) => {
        if (down) return;                                  // früher Klick während des Drückens: ignorieren
        if (e.detail === 0 && !st) { pick(); return; }     // Tastatur / Hilfsfunktion ohne Fingerberührung
        if (st && Date.now() - st < 1500 && inside()) pick();   // Klick nach dem Loslassen (falls Loslassen nicht gemeldet wurde)
      };
    });
    document.getElementById('roll').onclick = roll;
    document.getElementById('menu').onclick = openMenu;
    const chatBtn = document.getElementById('chat'); if (chatBtn) chatBtn.onclick = openChat;
  }

  // Hinweis für alle, wenn der Spieler, der dran ist, offline ist (erst nach 2 Sekunden, damit kurze Aussetzer nicht stören)
  let offTimer = null;
  function updateOfflinePop() {
    const old = document.getElementById('offpop');
    const cur = state.players && state.players[state.current];
    const cond = state.online && state.phase === 'game' && cur && offline(cur);
    if (!cond) { if (old) old.remove(); offSince = 0; clearTimeout(offTimer); offTimer = null; return; }
    if (!offSince) offSince = Date.now();
    const wait = 2000 - (Date.now() - offSince);
    if (wait > 0) {
      if (!offTimer) offTimer = setTimeout(() => { offTimer = null; updateOfflinePop(); }, wait);
      return;
    }
    const names = state.players.filter(offline).map((p) => p.name).join(', ');
    const html = `<div class="offbox"><div class="offt">Verbindung weg</div><div class="offn">${h(names)}</div><div class="offm">${h(cur.name)} ist dran. Das Spiel wartet, bis die Verbindung wieder steht.</div></div>`;
    if (old) { old.innerHTML = html; return; }
    const el = document.createElement('div');
    el.id = 'offpop'; el.className = 'pop-overlay soft';
    el.innerHTML = html;
    document.body.appendChild(el);
  }

  function openMenu() {
    const el = document.createElement('div');
    const rounds = state.players ? Math.min(CATEGORIES.length, Object.keys(state.players[state.current].scores).length + 1) : 1;
    el.className = 'pop-overlay';
    const main = () => `
      <h2>Pause</h2>
      <div class="sub">Runde ${rounds} von ${CATEGORIES.length}</div>
      <div class="progress">${CATEGORIES.map((_, k) => `<i class="${k < rounds - 1 ? 'on' : ''}"></i>`).join('')}</div>
      <button class="mi" id="pm-sound" data-silent>${soundIcon()}<span>Ton und Vibration</span><i class="tgl ${Sfx.isOn() ? 'on' : ''}"></i></button>
      <button class="mi danger" id="pm-new"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h4.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H14M10 16l-4-4 4-4M6 12h10"/></svg><span>Spiel verlassen</span></button>
      <button class="cta" id="pm-back">Weiterspielen</button>`;
    el.innerHTML = `<div class="pop">${main()}</div>`;
    document.body.appendChild(el);
    const pop = el.querySelector('.pop');
    el.onclick = (e) => { if (e.target === el) closePop(el); };
    const wire = () => {
      pop.querySelector('#pm-back').onclick = () => closePop(el);
      pop.querySelector('#pm-sound').onclick = (e) => {
        Sfx.setOn(!Sfx.isOn());
        e.currentTarget.querySelector('.tgl').classList.toggle('on', Sfx.isOn());
        e.currentTarget.querySelector('svg').outerHTML = soundIcon();
        Sfx.hold();
      };
      pop.querySelector('#pm-new').onclick = () => {
        pop.innerHTML = `<h2>Spiel wirklich verlassen?</h2>
          <button class="cta dark" id="pm-no">Nein, weiterspielen</button>
          <button class="ghost danger" id="pm-yes">Ja, verlassen</button>`;
        pop.querySelector('#pm-no').onclick = () => closePop(el);
        pop.querySelector('#pm-yes').onclick = () => { el.remove(); clearFx(); leaveRoom(); };
      };
    };
    wire();
  }

  // Zwischenstand bis Spiel 3 (Streifen auf der Gewinnerseite), Resultat nach Spiel 4 und nach jedem weiteren Spiel der Serie
  let seriesShownFor = null;
  function showSeriesPopup(gid) {
    if (state.gameId !== gid || state.phase !== 'over' || !state.online) return;
    document.querySelectorAll('.ser-pop').forEach((e) => e.remove());
    const after = seriesAfter(state.series, state.players);
    const list = state.players.map((p) => after.p[p.id]).filter(Boolean).sort((x, y) => y.wins - x.wins || y.best - x.best);
    const wins = (n) => `${n} ${n === 1 ? 'Sieg' : 'Siege'}`;
    const el = document.createElement('div');
    if (after.games < SERIES_LEN) return;
    const names = (arr) => arr.map((e) => h(e.name)).join(' & ');
    const topScore = Math.max(...list.map((e) => e.best)), topY = Math.max(...list.map((e) => e.yatzys));
    let rank = 0, prev = null;
    const rows = list.map((e, i) => { if (e.wins !== prev) { rank = i; prev = e.wins; } return `<div class="ser-row ${rank === 0 ? 'first' : ''}"><span class="medal">${rank + 1}</span><span class="nm">${h(e.name)}</span><b>${wins(e.wins)}</b></div>`; }).join('');
    el.className = 'pop-overlay ser-pop';
    el.innerHTML = `<div class="pop ser-box">
      <button class="ser-x" aria-label="Schliessen">✕</button>
      <h2>Resultat der Serie<small>nach ${after.games} Spielen</small></h2>
      <div class="ser-rows">${rows}</div>
      <div class="ser-facts">
        <div><span>Höchste Punktzahl</span><b>${names(list.filter((e) => e.best === topScore))} · ${topScore}</b></div>
        <div><span>Meiste Yatzys</span><b>${topY ? `${names(list.filter((e) => e.yatzys === topY))} · ${topY}` : 'keiner'}</b></div>
      </div></div>`;
    el.querySelector('.ser-x').onclick = () => el.remove();
    el.onclick = (e) => { if (e.target === el) el.remove(); };
    document.body.appendChild(el);
    Sfx.rec();
  }

  // Zwischenstand (Spiel 1–4 einer Serie): fester Streifen auf der Gewinnerseite, zwischen Rangliste und „Erneut spielen“
  function seriesStrip() {
    if (!isOnline() || state.players.length < 2) return '';
    const after = seriesAfter(state.series, state.players);
    if (after.games >= SERIES_LEN) return '';
    const list = state.players.map((p) => after.p[p.id]).filter(Boolean).sort((x, y) => y.wins - x.wins || y.best - x.best);
    const topNow = Math.max(...state.players.map((p) => total(p.scores)));
    const last = new Set(state.players.filter((p) => total(p.scores) === topNow).map((p) => p.name));
    return `<div class="ser-strip"><b>Zwischenstand · Spiel ${after.games}/${SERIES_LEN}</b><div class="ser-chips">${list.map((e) => `<span${last.has(e.name) ? ' class="lw"' : ''}>${h(e.name)} <em>${e.wins}</em></span>`).join('')}</div></div>`;
  }
  const waitNote = () => { const w = waitingPlayers(); return w.length ? `${w.map((p) => h(p.name)).join(' und ')} ${w.length > 1 ? 'warten' : 'wartet'} und ${w.length > 1 ? 'spielen' : 'spielt'} die nächste Runde mit.` : ''; };

  // Spielverlauf: Punktestand jedes Spielers nach jeder Runde als Linie
  function chartHTML(ranked) {
    const hs = state.players.map((p) => [0, ...(p.hist || [])]);
    if (hs.every((x) => x.length < 3)) return '';
    const max = Math.max(...hs.flat(), 1), W = 300, H = 92, steps = CATEGORIES.length;
    const pt = (k, v) => [(k / steps) * W, H - (v / max) * H];
    const lines = hs.map((x, i) => `<polyline pathLength="1" points="${x.map((v, k) => pt(k, v).map((n) => n.toFixed(1)).join(',')).join(' ')}" stroke="${pcol(i)}"/>`).join('');
    // Wer lag wie oft vorne (nach jeder Runde)?
    let lead = '';
    if (state.players.length > 1) {
      const leadCount = state.players.map(() => 0);
      for (let k = 1; k <= steps; k++) {
        const vals = hs.map((x) => (x[k] !== undefined ? x[k] : x[x.length - 1]));
        const m = Math.max(...vals);
        if (vals.filter((v) => v === m).length === 1) leadCount[vals.indexOf(m)]++;
      }
      const w = ranked[0].i, nm = h(state.players[w].name);
      const tieEnd = ranked.length > 1 && ranked[1].t === ranked[0].t;
      lead = tieEnd ? 'Kopf an Kopf bis zum letzten Wurf.'
        : leadCount[w] === steps ? `${nm} lag von Anfang bis Ende vorne.`
          : leadCount[w] <= 1 ? `Aufholjagd! ${nm} ging erst ganz am Schluss in Führung.`
            : leadCount[w] <= 6 ? `Aufholjagd! ${nm} lag nur ${leadCount[w]} von ${steps} Runden vorne.`
              : `${nm} lag ${leadCount[w]} von ${steps} Runden vorne.`;
    }
    if (state.players.length === 1 && state.prevHouse != null) {
      const t = ranked[0].t, d = state.prevHouse - t;
      lead = d > 0 ? `Bis zum Hausrekord (${state.prevHouse}) fehlten noch ${d} Punkte.` : d === 0 ? 'Genau so viel wie der Hausrekord!' : `${d * -1} Punkte über dem alten Hausrekord!`;
    }
    return `<section class="w-chart panel"><h3 class="eyebrow">Spielverlauf</h3><svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><line class="axis" x1="0" y1="${H}" x2="${W}" y2="${H}"/>${lines}</svg>${lead ? `<div class="lead">${lead}</div>` : ''}</section>`;
  }

  function renderOver() {
    const old = document.querySelector('.win');
    if (old && old.dataset.gid === String(state.gameId)) {   // Seite steht schon: nicht neu aufbauen (sonst flackert sie), nur den Wartehinweis auffrischen
      const t = isOnline() ? waitNote() : '', n = old.querySelector('.waitnote');
      if (!t && n) n.remove();
      else if (t && n) { if (n.innerHTML !== t) n.innerHTML = t; }
      else if (t) old.querySelector('#again').insertAdjacentHTML('beforebegin', `<div class="waitnote">${t}</div>`);
      return;
    }
    clearFx();
    const ranked = state.players.map((p, i) => ({ p, i, t: total(p.scores) })).sort((a, b) => b.t - a.t);
    const tops = ranked.filter((r) => r.t === ranked[0].t);   // bei Gleichstand teilen sich alle Besten den Sieg
    const solo = ranked.length < 2;
    const tie = !solo && tops.length > 1;
    const w = ranked[0], rest = ranked.filter((r) => r.t < ranked[0].t);
    const place = (r) => 1 + ranked.filter((q) => q.t > r.t).length;
    const medal = (r) => `<div class="medal" style="--pc:${pcol(r.i)}">${laurelSVG(200, tie ? '#4a4f55' : '#b7832a', true, 8, 42)}${avatar(r.p, r.i, 'big-av')}</div>`;
    // Rekorde: Hausrekord (über alle Spiele auf diesem Gerät) oder persönlicher Rekord
    const recs = state.records && state.records.length ? state.records : newRecords();
    const house = state.prevHouse != null && w.t > state.prevHouse && !tops.some((r) => isGuest(r.p));
    const myRec = recs.find((r) => tops.some((t) => t.p.name === r.name));
    const stamp = house ? `<div class="stamp">Neuer Hausrekord<b>${w.t}</b></div>` : myRec ? `<div class="stamp">Persönlicher Rekord<b>${myRec.score}</b></div>` : '';
    const petalCols = ['#c4352b', '#dd4a3e', '#b7832a', '#e6bb63', '#2f58b5', '#3b7a4f'];
    const petals = solo ? '' : Array.from({ length: 22 }, (_, k) => `<i style="--x:${Math.round(Math.random() * 100)}%;--c:${petalCols[k % 6]};--d:${(6 + Math.random() * 5).toFixed(1)}s;--dl:-${(Math.random() * 10).toFixed(1)}s"></i>`).join('');
    const el = document.createElement('div');
    el.className = 'win';
    el.dataset.gid = String(state.gameId);
    el.innerHTML = `<div class="w-rays"></div><div class="petals">${petals}</div>
      <button class="w-end" id="wmenu"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h4.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H14M10 16l-4-4 4-4M6 12h10"/></svg>Beenden</button>
      <div class="w-hero">
        <div class="medals n${tie ? tops.length : 1}">${(tie ? tops : [w]).map(medal).join('')}</div>
        <div class="ribbon${tie ? ' tie' : ''}">${solo ? 'Geschafft' : tie ? 'Unentschieden' : 'Gewonnen'}</div>
        <div class="w-name${tops.length > 2 ? ' sm' : ''}">${tie ? tops.map((r) => h(r.p.name)).join(' &amp; ') : h(w.p.name)}</div>
        <div class="w-pts"><b id="wcount">0</b><span>Punkte</span></div>
        ${stamp}
      </div>
      ${rest.length ? `<div class="w-list">${rest.map((r, k) => `<div class="w-row" style="animation-delay:${1.05 + k * 0.12}s"><span class="place">${place(r)}</span>${avatar(r.p, r.i)}<span class="nm">${h(r.p.name)}</span><span class="gap">−${w.t - r.t}</span><span class="p">${r.t}</span></div>`).join('')}</div>` : ''}
      ${chartHTML(ranked)}
      ${seriesStrip()}
      ${isOnline() && waitNote() ? `<div class="waitnote">${waitNote()}</div>` : ''}
      <div class="w-actions"><button class="cta again" id="again"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v5h-5"/></svg>Nochmals spielen</button></div>`;
    document.body.appendChild(el);
    // Punkte zählen hoch, mit leisem Holz-Ticken
    const wc = el.querySelector('#wcount'); const t0 = performance.now();
    (function tick(now) {
      const p = Math.min(1, ((now || performance.now()) - t0 - 900) / 1300);
      const v = Math.round(w.t * Math.max(0, 1 - Math.pow(1 - p, 3)));
      if (wc.textContent !== String(v)) { wc.textContent = v; if (p > 0 && p < 1) Sfx.tick(); }
      if (p < 1 && document.body.contains(el)) requestAnimationFrame(tick); else wc.textContent = w.t;
    })();
    setTimeout(() => { wc.textContent = w.t; }, 2600);   // Sicherung, falls das Hochzählen unterbrochen wird
    const recNew = stamp && state.recShown !== state.gameId;
    if (recNew) { state.recShown = state.gameId; save(); setTimeout(() => { if (el.isConnected) Sfx.rec(); }, 2150); }
    else if (stamp) el.querySelector('.stamp').style.setProperty('--sd', '0s');
    if (isOnline() && state.players.length > 1 && seriesShownFor !== state.gameId) {
      seriesShownFor = state.gameId;
      const gid = state.gameId;
      setTimeout(() => showSeriesPopup(gid), recNew ? 4500 : 2600);
    }
    el.querySelector('#again').onclick = () => {
      if (state.phase !== 'over' || state.gameId !== el.dataset.gid) return;
      el.remove();
      // Neue Runde mit den Wartenden dazu; neue Person: Serie von vorn, sonst weiterzählen
      const nx = nextPlayers();
      const after = seriesAfter(state.series, state.players);
      startOnlineGame(nx.players, nx.joined ? emptySeries() : after);   // nach 4 Spielen läuft die Serie weiter (Spiel 5, 6, …), bis man den Raum verlässt
    };
    el.querySelector('#wmenu').onclick = () => { el.remove(); leaveRoom(); };
  }

  // Kurzer „Du bist dran!“-Schriftzug über den Würfeln (nur online, nur bei dem, der dran ist)
  // ---------- Vibration auf dem iPhone ----------
  // iOS vibriert nur, wenn der Finger selbst einen Schalter (input switch) berührt; Klicks aus dem Programm werden ignoriert.
  // Darum liegt über jeder Taste ein durchsichtiger Schalter, und über jedem antippbaren Würfel ein eigener.
  const HZ_SEL = 'button, [data-cat], [data-slot], [data-mode], [data-count], [data-stat], .lrow';
  function makeSwitch() {
    const i = document.createElement('input');
    i.type = 'checkbox'; i.setAttribute('switch', ''); i.className = 'hz'; i.tabIndex = -1; i.setAttribute('aria-hidden', 'true');
    return i;
  }
  let hzQueued = false;
  function hapticize() {
    hzQueued = false;
    document.querySelectorAll(HZ_SEL).forEach((el) => {
      if (el.querySelector(':scope > .hz') || el.closest('.hz-layer') || el.tagName === 'INPUT') {
        const hz = el.querySelector(':scope > .hz'); if (hz) hz.disabled = !!el.disabled;
        return;
      }
      if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
      const i = makeSwitch(); i.disabled = !!el.disabled;
      el.appendChild(i);
    });
  }
  new MutationObserver(() => { if (!hzQueued) { hzQueued = true; requestAnimationFrame(hapticize); } }).observe(document.body, { childList: true, subtree: true });

  // Schalter über den Würfeln: nur aktiv, solange man Würfel halten darf
  let hzLayer = null;
  function syncDiceSwitches() {
    if (!has3d() || state.phase !== 'game') { if (hzLayer) hzLayer.style.display = 'none'; return; }
    if (!hzLayer) {
      hzLayer = document.createElement('div'); hzLayer.className = 'hz-layer';
      for (let i = 0; i < 5; i++) { const s = makeSwitch(); s.dataset.i = i; s.onclick = () => toggleHold(i); hzLayer.appendChild(s); }
      document.body.appendChild(hzLayer);
    }
    hzLayer.style.display = '';
    const allowed = state.rollsLeft > 0 && state.rollsLeft < 3 && !busy && isMyTurn() && !Dice3D.busy();
    const rs = Dice3D.rects();
    [...hzLayer.children].forEach((s, i) => {
      const r = rs.find((q) => q.i === i);
      if (!r || !allowed) { s.style.pointerEvents = 'none'; s.style.visibility = 'hidden'; return; }
      s.style.pointerEvents = 'auto'; s.style.visibility = '';
      s.style.left = Math.round(r.x - r.r) + 'px'; s.style.top = Math.round(r.y - r.r) + 'px';
      s.style.width = Math.round(r.r * 2) + 'px'; s.style.height = Math.round(r.r * 2) + 'px';
    });
  }
  setInterval(() => { if (window.Dice3D) syncDiceSwitches(); }, 200);

  // ---------- Besondere Momente ----------
  let lastPick = null;        // zuletzt eingetragenes Feld (bekommt beim Zeichnen die «Einritz»-Bewegung)
  let yatzyRolled = null;     // fünf Gleiche gewürfelt: Platz des Spielers, Feier sobald die Würfel liegen

  // Spielerwechsel: Band in der Farbe des nächsten Spielers
  // Spielerwechsel: in der Mitte erscheint kurz nur der runde Avatar dessen, der jetzt dran ist
  function showHandoff(i) {
    document.querySelectorAll('.handoff,.my-turn:not([data-keep])').forEach((e) => e.remove());
    const p = state.players[i];
    if (!p) return;
    const el = document.createElement('div');
    el.className = 'handoff' + (p.id === myId ? ' me' : '');
    el.style.setProperty('--pc', pcol(i));
    el.setAttribute('aria-label', p.id === myId ? 'Du bist dran' : `${p.name} ist dran`);
    el.innerHTML = avatar(p, i, 'ho-av');
    let shown = false;
    const show = () => {   // erst zeigen, wenn das Foto fertig vorbereitet ist (sonst sieht man kurz einen leeren Kreis)
      if (shown) return; shown = true;
      document.querySelectorAll('.handoff').forEach((e) => e.remove());
      document.body.appendChild(el);
      if (!Sfx.quiet()) Sfx.turn();
      setTimeout(() => el.remove(), 1500);
    };
    const url = photoOf(p.name);
    if (!url) { show(); return; }
    const im = el.querySelector('.av-img');
    (im && im.decode ? im.decode() : Promise.resolve()).catch(() => {}).then(show);
    setTimeout(show, 300);   // Sicherung, falls das Vorbereiten hängt
  }

  // Endspurt: kurze Notiz, dass nur noch 3 Runden zu spielen sind
  function showFinale() {
    document.querySelectorAll('.finale').forEach((e) => e.remove());
    const el = document.createElement('div');
    el.className = 'finale';
    el.innerHTML = `<span class="fl"></span><div><b>Endspurt!</b><small>Noch ${FINAL_ROUNDS} Runden zu spielen</small></div>`;
    document.body.appendChild(el);
    Sfx.fire();
    setTimeout(() => el.remove(), 2700);
  }

  // Bonus geschafft: goldenes Medaillon
  function showBonus(p, i) {
    const el = document.createElement('div');
    el.className = 'bonus-fx';
    el.style.setProperty('--pc', pcol(i));
    el.innerHTML = `<div class="rays"></div><div class="medal"><small>Bonus</small><b>+${Scoring.BONUS_POINTS}</b><em>${h(p.name)}</em></div>`;
    document.body.appendChild(el);
    setTimeout(() => Sfx.bonus(), 150);
    setTimeout(() => el.remove(), 2350);
  }

  // Fünf Gleiche gewürfelt: fünf Würfel mit der gewürfelten Zahl fallen nacheinander herein,
  // springen dann als Welle hoch (jeder mit einem eigenen Holzton) und leuchten golden
  function bigDie(v, k) {
    const pips = MINI_PIPS[v].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="9" fill="#24282c"/>`).join('');
    const r0 = Math.round(Math.random() * 60 - 30), r1 = (k % 2 ? 1 : -1) * Math.round(6 + Math.random() * 6);
    return `<svg class="d" style="--k:${k};--r0:${r0}deg;--r1:${r1}deg" viewBox="0 0 100 100" aria-hidden="true"><rect x="5" y="5" width="90" height="90" rx="22" fill="#fbf8f1" stroke="#24282c" stroke-width="5"/><rect x="11" y="11" width="78" height="78" rx="17" fill="none" stroke="#24282c" stroke-opacity=".18" stroke-width="1.5"/>${pips}</svg>`;
  }
  function celebrateRoll() {
    const i = yatzyRolled; yatzyRolled = null;
    if (i === null || state.phase !== 'game' || !state.players[i]) return;
    document.querySelectorAll('.chala').forEach((e) => e.remove());
    const cols = ['#c4352b', '#b7832a', '#2f58b5', '#3b7a4f', '#24282c'];
    const flakes = Array.from({ length: 22 }, (_, k) => { const a = (k / 22) * Math.PI * 2 + Math.random() * 0.3, d = 120 + Math.random() * 160; return `<i style="--c:${cols[k % 5]};--dx:${Math.round(Math.cos(a) * d)}px;--dy:${Math.round(Math.sin(a) * d)}px;animation-delay:${(Math.random() * 0.15).toFixed(2)}s"></i>`; }).join('');
    const el = document.createElement('div');
    el.className = 'chala';
    const v = state.dice[0] || 6, p = state.players[i];
    const info = p.scores.yatzy === undefined ? `Im Feld YATZY: ${score('yatzy', state.dice)} Punkte` : 'Das Yatzy-Feld ist schon belegt';
    el.innerHTML = `<div class="rays"></div><div class="flakes">${flakes}</div><div class="five">${[0, 1, 2, 3, 4].map((k) => bigDie(v, k)).join('')}</div>${wordmark()}<div class="ct"><b>${h(p.name)} würfelt fünf Gleiche!</b><span>${info}</span></div>`;
    document.body.appendChild(el);
    document.body.classList.add('shake'); setTimeout(() => document.body.classList.remove('shake'), 450);
    Sfx.fuenf();
    const close = () => { if (!el.isConnected || el.classList.contains('out')) return; el.classList.add('out'); setTimeout(() => el.remove(), 400); };
    el.onclick = close;
    setTimeout(close, 3300);
  }

  function bigBanner(text, ms = 1700, keep = false) {   // keep: bleibt auch ausserhalb des Spiels (z. B. «Link kopiert»)
    document.querySelectorAll('.my-turn').forEach((t) => t.remove());
    const t = document.createElement('div');
    t.className = 'my-turn';
    if (keep) t.dataset.keep = '1';
    t.textContent = text;
    t.style.animationDuration = ms + 'ms';
    document.body.appendChild(t);
    setTimeout(() => t.remove(), ms + 50);
  }

  // Erinnerung, wenn der aktive Spieler 20 Sekunden nichts tut (online nur auf dem Gerät, das dran ist)
  // „Du bist dran“ / „… ist dran“ verschwindet, sobald auf dem Gerät etwas angetippt wird
  document.addEventListener('pointerdown', () => document.querySelectorAll('.my-turn:not([data-keep])').forEach((t) => t.remove()), true);
  function showTurnToast(text) { bigBanner(text, 2600); }
  let idleTimer = null;
  function armIdle(first = 10000) {   // erste Erinnerung nach 10 Sekunden
    clearTimeout(idleTimer);
    if (state.phase !== 'game' || !isMyTurn()) return;
    idleTimer = setTimeout(() => {
      showTurnToast(isMyTurn() && state.online ? 'Du bist dran – würfle!' : `${state.players[state.current].name} ist dran`);   // auf dem eigenen Gerät persönlich
      Sfx.buzz([20, 60, 20]);
      if (state.online) Net.send({ t: 'nudge', gameId: state.gameId }); // alle anderen sehen es auch
      armIdle(20000); // danach alle 20 Sekunden, bis der Spieler reagiert
    }, first);
  }

  function render() {
    armIdle();
    const keepWin = state.phase === 'over' && document.querySelector('.win')?.dataset.gid === String(state.gameId);
    if (!keepWin) document.querySelectorAll('.win').forEach((o) => o.remove());
    if (state.phase === 'setup') renderSetup();
    else if (state.phase === 'lobby') renderLobby();
    else { renderGame(); if (state.phase === 'over') renderOver(); }
    if (state.phase !== 'game') document.querySelectorAll('.my-turn:not([data-keep])').forEach((t) => t.remove());
    if (state.phase !== 'over') document.querySelectorAll('.ser-pop').forEach((t) => t.remove());
    if (state.online) Net.setMeta(state.phase === 'lobby' ? { st: 'lobby' } : { st: presenceSt(), ready: false });
    updateOfflinePop();
  }

  // 3D-Würfel werden als eigenes Modul geladen; sobald sie bereit sind, zeichnet sich das Spiel einmal neu
  window.addEventListener('dice3d-settled', () => { if (state.phase === 'game') { render(); if (yatzyRolled !== null) setTimeout(celebrateRoll, 120); } });
  window.addEventListener('dice3d-ready', () => { Dice3D.onTap((i) => toggleHold(i)); if (state.phase === 'game' || state.phase === 'over') render(); });
  if (window.Dice3D) Dice3D.onTap((i) => toggleHold(i));

  function hideSplash() {
    clearTimeout(window.__splashTimer);
    const s = document.getElementById('splash');
    if (!s) return;
    s.classList.add('out');
    setTimeout(() => s.remove(), 450);
  }

  // Nach Reload wieder in den Raum, falls ein Online-Spiel offen war
  if (state.online && state.phase !== 'setup') connectOnline();
  render();
  const splashParam = new URLSearchParams(location.search).get('splash');   // ?splash=8 zeigt den Ladebildschirm 8 Sekunden lang (zum Ansehen)
  // Beim Start immer kurz zeigen (mindestens 0,9 s seit dem Öffnen), bei langsamem Laden entsprechend länger
  setTimeout(hideSplash, splashParam === null ? Math.max(0, 1500 - performance.now()) : (Number(splashParam) || 2.5) * 1000);
  // Tageszeit für den Himmel in der Fensternische (Morgen, Tag, Abend, Nacht); ?tod=night zum Ausprobieren
  function setTimeOfDay() {
    const q = new URLSearchParams(location.search).get('tod');
    const hr = new Date().getHours();
    const tod = q || (hr >= 5 && hr < 9 ? 'morning' : hr >= 9 && hr < 17 ? 'day' : hr >= 17 && hr < 21 ? 'evening' : 'night');
    document.documentElement.classList.remove('tod-morning', 'tod-day', 'tod-evening', 'tod-night');
    document.documentElement.classList.add('tod-' + tod);
  }
  setTimeOfDay(); setInterval(setTimeOfDay, 5 * 60 * 1000);

  // Heilt verlorene Nachrichten: alle melden ihren Stand, wer mehr weiss, schickt ihn
  setInterval(() => {
    if (!state.online) return;
    if (state.phase === 'lobby') Net.send({ t: 'hello', id: myId });
    else if (state.gameId) Net.send({ t: 'ping', gameId: state.gameId, seq: state.seq });
  }, 5000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.online) Net.send({ t: 'hello', id: myId });
  });

  // Nur zum Testen und Vorführen: besondere Momente gezielt auslösen (in der Browser-Konsole)
  window.YatzyTest = {
    handoff: (i = 0) => showHandoff(i), endspurt: () => showFinale(), bonus: (i = 0) => showBonus(state.players[i], i),
    fuenf: (i = 0) => { yatzyRolled = i; celebrateRoll(); },
    stand: (s) => { state = { ...state, ...s }; save(); render(); },
  };

  // Sicherung fürs iPhone: Verrutscht die ganze Seite trotzdem einmal, sofort zurück an ihren Platz
  const unshift = () => { if (window.scrollY || window.scrollX || document.documentElement.scrollTop || document.body.scrollTop) { window.scrollTo(0, 0); document.documentElement.scrollTop = 0; document.body.scrollTop = 0; } };
  window.addEventListener('scroll', unshift, { passive: true });
  ['focusin', 'resize', 'orientationchange'].forEach((ev) => window.addEventListener(ev, () => setTimeout(unshift, 60)));
  document.addEventListener('visibilitychange', () => setTimeout(unshift, 60));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', () => setTimeout(unshift, 60));

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
