// Töne (WebAudio, ohne Dateien) und Haptik. Ein gemeinsamer Ein/Aus-Schalter, bleibt auf dem Gerät gespeichert.
// Klangidee «Holz»: Berührungen klingen wie kleine Holzklötzchen, Punkte wie ein Marimba (Holzstäbe),
// fünf Gleiche mit fünf Würfeln, die nacheinander aufschlagen und klingen.
(function (root) {
  let ac = null;
  let noiseBuf = null;
  let bus = null;
  let on = true;
  try { on = localStorage.getItem('yatzy-sound') !== 'off'; } catch { /* ignorieren */ }

  // Audio-System holen. iOS stoppt es bei Hintergrund, Anruf oder Sperrbildschirm und startet es nur nach einer Berührung wieder.
  function ctx() {
    if (!on) return null;
    if (ac && ac.state === 'closed') { ac = null; noiseBuf = null; bus = null; }
    if (!ac) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      try { ac = new C(); } catch { return null; }
    }
    if (ac.state !== 'running') { try { const p = ac.resume(); if (p && p.catch) p.catch(() => {}); } catch { /* ignorieren */ } }
    return ac;
  }
  // Alle Töne laufen durch einen sanften Begrenzer, damit viele Töne zusammen nie scheppern
  function out(a) {
    if (!bus) {
      const comp = a.createDynamicsCompressor();
      comp.threshold.value = -16; comp.knee.value = 14; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.3;
      const g = a.createGain(); g.gain.value = 0.95;
      comp.connect(g); g.connect(a.destination);
      bus = comp;
    }
    return bus;
  }
  function wake() { if (on && ac && ac.state !== 'running' && ac.state !== 'closed') { try { const p = ac.resume(); if (p && p.catch) p.catch(() => {}); } catch { /* ignorieren */ } } }
  ['pointerdown', 'touchend', 'click', 'keydown'].forEach((ev) => document.addEventListener(ev, () => { ctx(); wake(); }, { capture: true, passive: true }));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });

  let quietUntil = 0;
  document.addEventListener('visibilitychange', () => { if (!document.hidden) quietUntil = Date.now() + 900; });
  const quiet = () => document.hidden || Date.now() < quietUntil;

  function tone(freq, t0, dur, { type = 'sine', vol = 0.18, slideTo, force } = {}) {
    if (!force && quiet()) return;
    const a = ctx(); if (!a) return;
    const t = a.currentTime + t0;
    const o = a.createOscillator(), g = a.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(out(a));
    o.start(t); o.stop(t + dur + 0.03);
  }

  function noise(a) {
    if (!noiseBuf) {
      noiseBuf = a.createBuffer(1, Math.floor(a.sampleRate * 0.08), a.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    return noiseBuf;
  }

  // Marimba: Holzstab mit weichem Schlegel. Grundton plus die typischen hohen Obertöne (4- und 10-fach), die schnell verklingen
  const BAR = [[1, 1, 1], [3.98, 0.32, 0.28], [9.6, 0.1, 0.1]];
  function marimba(freq, t0, { dur = 0.9, vol = 0.12, force } = {}) {
    if (!force && quiet()) return;
    const a = ctx(); if (!a) return;
    const t = a.currentTime + t0;
    BAR.forEach(([r, amp, dk]) => {
      const o = a.createOscillator(), g = a.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(freq * r, t);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(vol * amp, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur * dk);
      o.connect(g); g.connect(out(a));
      o.start(t); o.stop(t + dur * dk + 0.05);
    });
    // weicher Schlegel-Anschlag
    const src = a.createBufferSource(); src.buffer = noise(a);
    const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = freq * 3;
    const g2 = a.createGain(); g2.gain.setValueAtTime(vol * 0.35, t); g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.02);
    src.connect(lp); lp.connect(g2); g2.connect(out(a)); src.start(t); src.stop(t + 0.03);
  }
  // Holzklötzchen: kurzer, warmer Klick
  function wood(t0, pitch = 1800, vol = 0.1, force = false) {
    if (!force && quiet()) return;
    const a = ctx(); if (!a) return;
    const t = a.currentTime + t0;
    const o = a.createOscillator(), g = a.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(pitch, t); o.frequency.exponentialRampToValueAtTime(pitch * 0.72, t + 0.05);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.002); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    o.connect(g); g.connect(out(a)); o.start(t); o.stop(t + 0.09);
    const src = a.createBufferSource(); src.buffer = noise(a);
    const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = pitch * 1.6; bp.Q.value = 3;
    const g2 = a.createGain(); g2.gain.setValueAtTime(vol * 0.6, t); g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.025);
    src.connect(bp); bp.connect(g2); g2.connect(out(a)); src.start(t); src.stop(t + 0.04);
  }
  // Dumpfer Schlag (Stempel, Null-Punkte)
  function thud(t0, vol = 0.3) {
    if (quiet()) return;
    const a = ctx(); if (!a) return;
    const t = a.currentTime + t0;
    const o = a.createOscillator(), g = a.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.18);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(vol, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
    o.connect(g); g.connect(out(a)); o.start(t); o.stop(t + 0.25);
    const src = a.createBufferSource(); src.buffer = noise(a);
    const lp = a.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 700;
    const g2 = a.createGain(); g2.gain.setValueAtTime(vol * 0.8, t); g2.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    src.connect(lp); lp.connect(g2); g2.connect(out(a)); src.start(t); src.stop(t + 0.08);
  }

  function buzz(pattern, force) {
    if (!on || (!force && quiet())) return;
    try { if (navigator.vibrate && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) navigator.vibrate(pattern); } catch { /* nicht verfügbar */ }
  }

  // Tonleiter für Punkte (Dur-Pentatonik): mehr Punkte = höherer Ton
  const SCALE = [523, 587, 659, 784, 880, 1047, 1175, 1319, 1568, 1760];
  let lastTick = 0;

  const Sfx = {
    isOn: () => on,
    setOn(v) {
      on = !!v;
      document.documentElement.classList.toggle('nohz', !on);
      try { localStorage.setItem('yatzy-sound', on ? 'on' : 'off'); } catch { /* ignorieren */ }
      if (on) ctx();
    },
    _state: () => (ac ? ac.state : 'noch nicht erzeugt'),
    buzz,
    // Würfel-Aufprall auf Holz: dumpfer Schlag plus kurzes Klacken; delay in Sekunden ab jetzt, imp = Stärke 0..1
    knock(delay, imp) {
      if (quiet()) return;
      const a = ctx(); if (!a) return;
      const t0 = a.currentTime + Math.max(0, delay);
      const o = a.createOscillator(), g = a.createGain();
      o.type = 'sine'; o.frequency.setValueAtTime(175 + (Math.random() - .5) * 40, t0); o.frequency.exponentialRampToValueAtTime(68, t0 + 0.09);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.3 * imp + 0.015, t0 + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.12);
      o.connect(g); g.connect(out(a)); o.start(t0); o.stop(t0 + 0.14);
      const src = a.createBufferSource(); src.buffer = noise(a);
      const f = a.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1300 + (Math.random() - .3) * 600; f.Q.value = 1.4;
      const g2 = a.createGain(); g2.gain.setValueAtTime(0.2 * imp, t0); g2.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.045);
      src.connect(f); f.connect(g2); g2.connect(out(a)); src.start(t0); src.stop(t0 + 0.06);
    },
    // Rattern der flachen Würfel (Rückfall ohne 3D)
    roll() {
      [0, 0.07, 0.13, 0.2, 0.29, 0.4, 0.55].forEach((t, i) => Sfx.knock(t, 0.4 * (1 - i * 0.1)));
      buzz([15, 40, 15]);
    },
    rollHaptic() { buzz([15, 40, 15]); },
    // Spielerwechsel: «Ding-Dong»
    turn() { marimba(659, 0, { vol: 0.09 }); marimba(880, 0.12, { vol: 0.09 }); buzz(20); },
    hold() { wood(0, 1500, 0.13); buzz(8); },
    release() { wood(0, 1050, 0.11); buzz(8); },
    rec() { thud(0, 0.34); marimba(1047, 0.08, { vol: 0.1 }); marimba(1319, 0.18, { vol: 0.1 }); marimba(1568, 0.28, { dur: 1.3, vol: 0.1 }); buzz([30, 30, 20]); },
    tap(noHaptic) { wood(0, 2300, 0.06, true); if (!noHaptic) buzz(8, true); },
    tick() { const n = performance.now(); if (n - lastTick < 55) return; lastTick = n; wood(0, 2800, 0.028); },
    undo() { wood(0, 1500, 0.1); wood(0.07, 1100, 0.1); buzz([10, 30, 10]); },
    quiet,
    chat() { marimba(1175, 0, { vol: 0.07 }); buzz([20, 30, 20]); },
    score(points) {
      if (points > 0) {
        wood(0, 1900, 0.08);
        const i = Math.min(SCALE.length - 1, Math.floor(points / 5));
        marimba(SCALE[i], 0.02, { vol: 0.13 });
      } else {
        thud(0, 0.22);
        tone(196, 0.02, 0.28, { type: 'triangle', slideTo: 110, vol: 0.12 });
      }
      buzz(25);
    },
    // Bonus erreicht: eine Tonleiter steigt auf, der Schlusston wird kurz «gewirbelt»
    bonus() {
      [523, 659, 784, 1047].forEach((f, i) => marimba(f, i * 0.09, { vol: 0.11 }));
      for (let k = 0; k < 6; k++) marimba(1319, 0.4 + k * 0.055, { vol: 0.07 + k * 0.006, dur: 0.6 });
      marimba(1319, 0.75, { dur: 1.4, vol: 0.12 });
      buzz([25, 40, 25, 40, 50]);
    },
    // Yatzy ins Feld geschrieben: kurzer heller Lauf
    yatzy() { [784, 988, 1175, 1568, 1976].forEach((f, i) => marimba(f, i * 0.07, { vol: 0.11 })); buzz([30, 40, 30, 40, 60]); },
    // Fünf Gleiche gewürfelt: fünf Würfel schlagen nacheinander auf, dann klingt jeder beim Hochspringen mit eigenem Holzton
    fuenf() {
      for (let k = 0; k < 5; k++) { Sfx.knock(0.33 + k * 0.11, 0.9); Sfx.knock(0.42 + k * 0.11, 0.3); }
      [784, 988, 1175, 1568, 1976].forEach((f, k) => marimba(f, 1.12 + k * 0.08, { vol: 0.12 }));
      [392, 523, 659].forEach((f) => marimba(f, 1.6, { dur: 1.5, vol: 0.08 }));
      buzz([20, 90, 20, 90, 20, 90, 20, 90, 20, 300, 60]);
    },
    // Feuer entfacht: ein kurzes, warmes Rauschen, das aufsteigt
    fire() {
      if (quiet()) return;
      const a = ctx(); if (!a) return;
      const t = a.currentTime, len = Math.floor(a.sampleRate * 0.9);
      const buf = a.createBuffer(1, len, a.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (Math.random() < 0.004 ? 3 : 1);   // mit kleinem Knistern
      const src = a.createBufferSource(); src.buffer = buf;
      const bp = a.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.9;
      bp.frequency.setValueAtTime(250, t); bp.frequency.exponentialRampToValueAtTime(1800, t + 0.55);
      const g = a.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.16, t + 0.18); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.85);
      src.connect(bp); bp.connect(g); g.connect(out(a)); src.start(t); src.stop(t + 0.9);
      buzz([15, 40, 15]);
    },
    // Spielende: kleine Siegesmelodie auf dem Marimba, mit Schlussakkord
    win() {
      const tune = [[523, 0], [659, 0.15], [784, 0.3], [1047, 0.5], [988, 0.72], [1047, 0.86], [1319, 1.05]];
      tune.forEach(([f, t]) => marimba(f, 0.15 + t, { vol: 0.12 }));
      [523, 659, 784, 1047].forEach((f) => marimba(f, 1.45, { dur: 1.8, vol: 0.08 }));
    },
  };
  root.Sfx = Sfx;

  // Jede Schaltfläche macht ein kleines Holz-Geräusch (Ausnahmen haben schon einen eigenen Ton)
  document.addEventListener('click', (e) => {
    const t = e.target && e.target.closest ? e.target.closest('button, a, [role="button"], [data-slot], [data-mode], [data-count], .lrow') : null;
    if (!t || t.closest('[data-cat], [data-t], [data-e], canvas, [data-silent]') || t.id === 'snd' || t.id === 'pm-sound') return;
    Sfx.tap(t.id === 'roll');
  }, true);
})(window);
