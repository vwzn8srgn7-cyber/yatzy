// Lokales Test-Netz: verhält sich wie die Online-Verbindung (net.js), aber ohne Internet.
// Weg 1 (normal): über den kleinen Verteiler in server.py – so spielen alle Geräte im selben WLAN miteinander
//                 (z. B. iPhone und der Browser auf dem Computer).
// Weg 2 (Ersatz, falls der Verteiler fehlt): nur zwischen Fenstern desselben Browsers (BroadcastChannel).
// Wird nur benutzt, solange config.js leer ist. Sobald die echte Verbindung eingerichtet ist, bleibt net.js zuständig.
// Mehrere Fenster im selben Browser: ?cid=a, ?cid=b, ... – jedes Fenster ist dann ein eigenes «Handy».
(function (root) {
  if (root.YATZY_CONFIG) return;

  const KEY = Math.random().toString(36).slice(2, 12);   // dieses Fenster
  const BEAT = 1000, GONE = 4500;                         // Lebenszeichen jede Sekunde; nach 4,5 s ohne gilt man als weg
  const DELAY = () => 0;

  // ---------- Leitung: Verteiler im WLAN, sonst Fenster im selben Browser ----------
  let receive = () => {};
  let post = () => {};
  let viaServer = false;
  let bc = null;
  function useBroadcast() {
    if (bc || typeof BroadcastChannel === 'undefined') return;
    viaServer = false;
    bc = new BroadcastChannel('yatzy-lokales-netz');
    bc.onmessage = (ev) => receive(ev.data || {});
    post = (m) => { try { bc.postMessage(m); } catch { /* Fenster wird geschlossen */ } };
    post({ k: 'who' }); setTimeout(announce, 0);
  }
  function useServer() {
    let chain = Promise.resolve(), opened = false, fails = 0;
    post = (m) => {   // Nachrichten der Reihe nach senden, damit sie in derselben Reihenfolge ankommen
      chain = chain.then(() => fetch('relay/send', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ from: KEY, m }), keepalive: true })).catch(() => {});
    };
    const es = new EventSource('relay/events?key=' + KEY);
    es.onopen = () => { opened = true; fails = 0; viaServer = true; post({ k: 'who' }); announce(); };   // auch nach jedem Wiederverbinden: alle neu begrüssen
    es.onmessage = (ev) => { try { receive(JSON.parse(ev.data) || {}); } catch { /* kaputte Nachricht ignorieren */ } };
    es.onerror = () => {
      fails++;
      // Kein Verteiler vorhanden (anderer Server): auf Fenster im selben Browser ausweichen
      if (!opened && (es.readyState === EventSource.CLOSED || fails > 2)) { es.close(); useBroadcast(); }
    };
  }

  let room = null, meta = null, cb = null, tracked = false;
  let peekRoom = null, peekFn = null;
  const others = new Map();   // key -> { room, meta, peek, seen }
  let lastSig = '', lastPeekSig = '';

  const later = (fn) => setTimeout(fn, DELAY());

  function listFor(r) {
    const arr = [];
    others.forEach((o) => { if (o.room === r && !o.peek && o.meta) arr.push(o.meta); });
    if (tracked && room === r && meta) arr.push(meta);
    return arr
      .map((m) => ({ id: m.id, name: m.name, slot: m.slot ?? 9, ready: !!m.ready, ts: m.ts || 0, st: m.st || 'lobby' }))
      .sort((a, b) => (a.slot - b.slot) || (a.ts - b.ts) || String(a.id).localeCompare(String(b.id)));
  }
  // Presence-Liste nur melden, wenn sich etwas geändert hat (wie «sync» bei Supabase)
  function emit(force) {
    if (tracked && cb) {
      const list = listFor(room), sig = JSON.stringify(list);
      if (force || sig !== lastSig) { lastSig = sig; cb.onPresence(list); }
    }
    if (peekRoom && peekFn) {
      const list = listFor(peekRoom), sig = JSON.stringify(list);
      if (force || sig !== lastPeekSig) { lastPeekSig = sig; peekFn(list); }
    }
  }
  function announce() {
    if (tracked && meta) post({ k: 'pres', key: KEY, room, meta });
    if (peekRoom) post({ k: 'pres', key: KEY + '-peek', room: peekRoom, peek: true });
  }

  receive = (m) => {
    if (m.k === 'pres') {
      if (m.key === KEY || m.key === KEY + '-peek') return;
      const known = others.get(m.key);
      others.set(m.key, { room: m.room, meta: m.meta, peek: !!m.peek, seen: Date.now() });
      if (!known) announce();   // Neuankömmling: sofort zurückgrüssen, damit er alle sieht
      later(() => emit());
    } else if (m.k === 'who') {
      announce();
    } else if (m.k === 'bye') {
      if (others.delete(m.key)) later(() => emit());
    } else if (m.k === 'msg') {
      if (tracked && cb && m.room === room) { const p = m.payload; later(() => { if (tracked && cb) cb.onMsg(p); }); }
    }
  };

  setInterval(() => {
    announce();
    const now = Date.now(); let gone = false;
    others.forEach((o, k) => { if (now - o.seen > GONE) { others.delete(k); gone = true; } });
    if (gone) emit();
  }, BEAT);
  addEventListener('pagehide', () => {
    if (viaServer && navigator.sendBeacon) {
      [KEY, KEY + '-peek'].forEach((k) => navigator.sendBeacon('relay/send', new Blob([JSON.stringify({ from: KEY, m: { k: 'bye', key: k } })], { type: 'application/json' })));
    } else { post({ k: 'bye', key: KEY }); post({ k: 'bye', key: KEY + '-peek' }); }
  });
  // Zurück aus dem Hintergrund (iPhone): sofort wieder melden
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { post({ k: 'who' }); announce(); } });

  if (typeof EventSource !== 'undefined' && typeof fetch !== 'undefined') useServer(); else useBroadcast();

  function leave() {
    if (tracked) post({ k: 'bye', key: KEY });
    tracked = false; room = null; cb = null; lastSig = '';
  }
  function join(r, o) {
    unpeek();
    leave();
    cb = o; room = r;
    meta = { id: o.id, name: o.name, slot: o.slot, ready: false, ts: Date.now(), st: o.st || 'lobby' };
    setTimeout(() => {   // wie das Anmelden beim echten Server: kurz warten, dann «verbunden»
      if (cb !== o) return;
      tracked = true;
      post({ k: 'who' }); announce();
      o.onStatus('ok');
      later(() => emit(true));
    }, 150);
  }
  function peek(r, onList) {
    if (peekRoom === r && peekFn) return;
    peekRoom = r; peekFn = onList; lastPeekSig = '';
    post({ k: 'who' }); announce();
    later(() => emit(true));
  }
  function unpeek() {
    if (peekRoom) post({ k: 'bye', key: KEY + '-peek' });
    peekRoom = null; peekFn = null; lastPeekSig = '';
  }
  function setMeta(patch) {
    if (!meta || Object.keys(patch).every((k) => meta[k] === patch[k])) return;
    meta = { ...meta, ...patch };
    if (tracked) { announce(); emit(); }
  }
  function send(payload) {
    if (tracked) post({ k: 'msg', room, payload });
  }

  root.Net = {
    join, leave, peek, unpeek, send, setMeta, setReady: (ready) => setMeta({ ready }),
    // Rangliste: im Test-Netz führt die App sie selbst (auf diesem Computer)
    saveResult: async () => false, fetchBoard: async () => null, fetchH2H: async () => null, fetchTopScore: async () => null,
    connected: () => tracked, local: true, viaServer: () => viaServer,
  };
})(window);
