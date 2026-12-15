/*
 * Riff Rescue (demo): tap-circle rhythm play with a comic-book story, an experiment
 * alongside Beat Frets. Original characters, story and music; the song is one of
 * Beat Frets' own synthesized pack songs (../js/songs.js), so the markers sit on
 * its exact beats.
 *
 * Markers: CIRCLE (tap as the ring closes), SLIDER (tap, then follow the ball),
 * SPINNER (spin your thumb). HOPE drains over time and fills with hits; empty = the
 * mission fails. After each section of the song a checkpoint panel shows how Dot's
 * trip went, good or bad depending on how that section was played.
 */
'use strict';
(function () {
  const SONG_ID = 'power-chord-party';
  const W = 640, H = 360; // the playfield, drawn small and scaled up (pixel look)
  const R = 26; // circle radius
  const APPROACH = 1.1; // seconds a circle shows before its time
  const WIN = { 300: 0.06, 100: 0.11, 50: 0.16 };
  const DRAIN = 0.03; // hope lost per second while markers are coming
  const GAIN = { 300: 0.07, 100: 0.04, 50: 0.015 };
  const MISS_COST = 0.075;
  const COLORS = ['#f84848', '#58c8f8', '#f8b830', '#c858f8'];
  const PAL = { ink: '#07040f', white: '#ffffff', gold: '#f8d830', cyan: '#58f8f8', magenta: '#f858c8', red: '#f84848', green: '#58e858', skin: '#f8c898' };

  const $ = (s) => document.querySelector(s);
  // The playfield is drawn at its own small size, and the browser's display layer stretches it to
  // fill the screen (copying a full-resolution frame by hand every frame made phones lag).
  const canvas = $('#stage');
  canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d', { alpha: false, desynchronized: true });
  let rect = null; // the canvas on screen (measured once, not on every move)
  function fit() {
    const k = Math.min(window.innerWidth / W, window.innerHeight / H);
    Object.assign(canvas.style, { width: `${W * k}px`, height: `${H * k}px`, left: `${(window.innerWidth - W * k) / 2}px`, top: `${(window.innerHeight - H * k) / 2}px` });
    rect = null;
  }

  let audio = null; // AudioContext
  let songBuffer = null;
  let built = null;
  let state = null; // the current run

  // ---- story: the mission, one checkpoint per section --------------------------------------------

  // Sections of the song (bars), and what each checkpoint shows when that section went well or badly.
  const SECTIONS = [
    { name: 'INTRO', bar: 0, bars: 4 },
    { name: 'VERSE', bar: 4, bars: 8, good: ['push', 'DOT PUSHES THE SCOOTER THROUGH THE RAIN!'], bad: ['splash', 'SPLASH! A BUS SOAKS DOT. SHE KEEPS WALKING.'] },
    { name: 'CHORUS', bar: 12, bars: 8, good: ['truck', 'A TOW TRUCK STOPS: HOP IN, PIZZA HERO!'], bad: ['walk', 'NO RIDE... DOT TRUDGES ON, PIZZAS HELD HIGH.'] },
    { name: 'VERSE 2', bar: 20, bars: 8, good: ['weave', 'THE TRUCK WEAVES THROUGH TRAFFIC!'], bad: ['jam', 'GRIDLOCK! HONK HONK HONK...'] },
    { name: 'CHORUS 2', bar: 28, bars: 8, good: ['gates', 'THE STADIUM! THE GATES SWING OPEN!'], bad: ['guard', '"NO TICKET, NO ENTRY," SAYS THE GUARD.'] },
    { name: 'SOLO', bar: 36, bars: 8, good: ['toss', 'PIZZA TOSS! THE CAPTAIN CATCHES ALL TEN!'], bad: ['wobble', 'THE PIZZA TOWER WOBBLES... AND HOLDS. JUST.'] },
    { name: 'FINALE', bar: 44, bars: 4 },
  ];
  const ENDINGS = {
    great: ['party', 'HOT PIZZA, BIG WIN, AND THE WHOLE TEAM CHEERS FOR DOT!'],
    okay: ['cold', 'THE PIZZA IS A LITTLE COLD, BUT THE TEAM IS GRATEFUL.'],
    fail: ['fail', 'MISSION FAILED... DOT RAN OUT OF HOPE. THE SQUAD WILL BE BACK!'],
  };

  // ---- the chart: markers placed on the song's own beats ------------------------------------------

  function seeded(seed) {
    let s = seed >>> 0;
    return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  }

  function buildChart(beats) {
    const at = (bar, beat) => {
      const i = bar * 4 + Math.floor(beat), f = beat - Math.floor(beat);
      return beats[i] + f * ((beats[i + 1] || beats[i] + 0.5) - beats[i]);
    };
    const objs = [];
    let combo = -1;
    const unit = () => { combo++; };
    const c = (bar, beat) => objs.push({ type: 'circle', t: at(bar, beat), combo });
    const s = (bar, b0, b1) => objs.push({ type: 'slider', t: at(bar, b0), end: at(bar, b1), combo });
    const VERSE = [[0, 'c', 0], [1, 'c'], [2, 'c'], [3, 'c'], [4, 's', 6], [7, 'c']];
    const CHORUS = [[0, 'c'], [0.5, 'c'], [1, 'c'], [2, 'c'], [2.5, 'c'], [3, 'c'], [4, 's', 5.5], [6, 'c'], [7, 'c']];
    const SOLO = [[0, 's', 1.5], [2, 'c'], [3, 'c'], [4, 's', 6], [7, 'c']];
    const play = (pattern, bar, { first, last }) => {
      unit();
      for (const [b, kind, e] of pattern) {
        if (first && b === 0) continue; // a breath while the checkpoint panel shows
        if (last && b >= 7) continue; // and a breath before the next one
        if (kind === 'c') c(bar + Math.floor(b / 4), b % 4);
        else s(bar + Math.floor(b / 4), b % 4, b % 4 + (e - b));
      }
    };
    // Intro: a gentle start, with time to read.
    unit(); c(2, 0); c(2, 2); c(3, 0); c(3, 1); c(3, 2);
    for (const sec of SECTIONS.slice(1, 6)) {
      const pat = sec.name.startsWith('CHORUS') ? CHORUS : sec.name === 'SOLO' ? SOLO : VERSE;
      const units = sec.name === 'SOLO' ? 3 : sec.bars / 2;
      for (let u = 0; u < units; u++) play(pat, sec.bar + u * 2, { first: u === 0, last: u === sec.bars / 2 - 1 });
      if (sec.name === 'SOLO') { unit(); objs.push({ type: 'spinner', t: at(42, 0), end: at(43, 3), combo }); }
    }
    // Finale: four bars of the chorus, ending on the last crash.
    unit(); for (const b of [1, 2, 3]) c(44, b);
    unit(); for (const b of [0, 0.5, 1, 2]) c(45, b);
    unit(); for (const b of [0, 1, 2, 3]) c(46, b);
    unit(); for (const b of [0, 1, 2]) c(47, b); objs.push({ type: 'circle', t: beats[beats.length - 1], combo, big: true });

    // Where each marker sits: a path that wanders round the screen, further apart the more
    // time there is between them, like a dance across the stage.
    const rnd = seeded(7);
    let x = W / 2, y = H / 2 + 10, ang = -0.6, lastT = objs[0].t, lastCombo = -1, n = 0;
    for (const o of objs) {
      o.num = o.combo === lastCombo ? ++n : (n = 1);
      lastCombo = o.combo;
      o.color = COLORS[o.combo % COLORS.length];
      o.section = SECTIONS.reduce((k, sec, i) => (o.t >= at(sec.bar, 0) - 0.01 ? i : k), 0);
      if (o.type === 'spinner') { o.x = W / 2; o.y = H / 2 + 14; continue; }
      const dist = Math.max(o.num === 1 ? 80 : R * 2 + 10, Math.min(160, (o.t - lastT) * 150)); // never overlapping
      ang += (rnd() - 0.5) * 1.6;
      ({ x, y, ang } = step(x, y, ang, dist));
      o.x = x; o.y = y;
      if (o.type === 'slider') {
        const len = Math.max(80, Math.min(170, (o.end - o.t) * 110));
        const end = step(x, y, ang + (rnd() - 0.5) * 0.8, len);
        const bend = (rnd() - 0.5) * 70;
        o.path = curve(x, y, end.x, end.y, bend);
        ({ x, y, ang } = end);
      }
      lastT = o.end || o.t;
    }
    return objs;
  }
  /** Move `dist` along `ang`, turning back from the edges (the top band holds the HUD). */
  function step(x, y, ang, dist) {
    for (let tries = 0; tries < 12; tries++) {
      const nx = x + Math.cos(ang) * dist, ny = y + Math.sin(ang) * dist;
      if (nx > 50 && nx < W - 50 && ny > 70 && ny < H - 40) return { x: nx, y: ny, ang };
      ang += 0.9;
    }
    return { x: W / 2, y: H / 2, ang: ang + Math.PI };
  }
  /** A gentle curve from A to B as points, with its length. */
  function curve(ax, ay, bx, by, bend) {
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    const dx = bx - ax, dy = by - ay, d = Math.hypot(dx, dy) || 1;
    const cx = mx - (dy / d) * bend, cy = my + (dx / d) * bend;
    const pts = [];
    for (let i = 0; i <= 24; i++) {
      const u = i / 24;
      pts.push({ x: (1 - u) * (1 - u) * ax + 2 * (1 - u) * u * cx + u * u * bx, y: (1 - u) * (1 - u) * ay + 2 * (1 - u) * u * cy + u * u * by });
    }
    return pts;
  }
  function pointAt(path, u) {
    const f = Math.max(0, Math.min(1, u)) * (path.length - 1);
    const i = Math.min(path.length - 2, Math.floor(f)), k = f - i;
    return { x: path[i].x + (path[i + 1].x - path[i].x) * k, y: path[i].y + (path[i + 1].y - path[i].y) * k };
  }

  // ---- audio ---------------------------------------------------------------------------------------

  function ensureAudio() {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    if (audio.state === 'suspended') audio.resume();
  }
  function tick(kind) {
    if (!audio) return;
    const t = audio.currentTime;
    const o = audio.createOscillator(), v = audio.createGain();
    o.type = kind === 'miss' ? 'sawtooth' : 'square';
    o.frequency.setValueAtTime(kind === 'miss' ? 110 : kind === 300 ? 1320 : 880, t);
    v.gain.setValueAtTime(kind === 'miss' ? 0.08 : 0.06, t);
    v.gain.exponentialRampToValueAtTime(0.001, t + (kind === 'miss' ? 0.18 : 0.06));
    o.connect(v).connect(audio.destination);
    o.start(t); o.stop(t + 0.2);
  }
  async function loadSong() {
    if (songBuffer) return;
    const def = SongPack.SONGS.find((s) => s.id === SONG_ID);
    built = SongPack.build(def);
    songBuffer = await SongPack.render(built, (k) => { $('#load').textContent = `TUNING THE AMPS... ${Math.round(k * 100)}%`; });
  }

  // ---- a run ---------------------------------------------------------------------------------------

  function newRun() {
    const objs = buildChart(built.beats);
    for (const o of objs) Object.assign(o, { judged: null, follow: 0, followT: 0, held: false, spun: 0, lastAng: null, headHit: null });
    return {
      objs, startAt: 0, score: 0, combo: 0, maxCombo: 0, hope: 1, failed: false, done: false,
      counts: { 300: 0, 100: 0, 50: 0, miss: 0 }, pops: [], touches: [], checks: [], scene: 'storm', panel: null, panelAt: 0,
      sectionStarts: SECTIONS.map((sec) => built.beats[sec.bar * 4]), nextCheck: 1, squadJump: 0, src: null,
      firstT: objs[0].t, lastT: objs[objs.length - 1].t,
    };
  }
  // Beat Frets' own audio offset for touch screens (Options), if this phone has one: same site, same
  // speakers, same delay.
  const CALIBRATION = (() => {
    try { const s = JSON.parse(localStorage.getItem('beatfrets.save.v2')); return ((s && s.settings && s.settings.calibrationTouchMs) || 0) / 1000; } catch (e) { return 0; }
  })();
  /**
   * The song position the player is hearing right now. The audio clock on phones moves in
   * steps of 10-40 ms, so it's read through getOutputTimestamp (what's leaving the speaker, and
   * when) and carried forward on the smooth performance.now() clock.
   */
  function now(atMs = performance.now()) {
    if (!state || !audio) return 0;
    let ctxT;
    const ts = audio.getOutputTimestamp ? audio.getOutputTimestamp() : null;
    if (ts && ts.performanceTime > 0 && audio.state === 'running') ctxT = ts.contextTime + (atMs - ts.performanceTime) / 1000;
    else ctxT = audio.currentTime - (audio.outputLatency || audio.baseLatency || 0) - (performance.now() - atMs) / 1000;
    return ctxT - state.startAt - CALIBRATION;
  }

  async function start() {
    ensureAudio();
    const btn = $('#start');
    btn.disabled = true;
    $('#load').hidden = false;
    $('#load').textContent = 'TUNING THE AMPS...';
    try { if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen({ navigationUI: 'hide' }); } catch (e) { /* fine */ }
    try { if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape'); } catch (e) { /* fine */ }
    try { await loadSong(); } catch (e) { $('#load').textContent = "THE AMPS WON'T START: " + (e.message || e); btn.disabled = false; return; }
    btn.disabled = false;
    $('#load').hidden = true;
    begin();
  }
  function begin() {
    ensureAudio();
    $('#title').hidden = true;
    $('#results').hidden = true;
    state = newRun();
    const src = audio.createBufferSource();
    src.buffer = songBuffer;
    src.connect(audio.destination);
    state.startAt = audio.currentTime + 0.4;
    src.start(state.startAt);
    state.src = src;
    showPanel('storm', 'STORM! DOT\'S SCOOTER DIES. KICKOFF IN 90 SECONDS. RIFF RESCUE, ROCK OUT!', 5);
    checkOrientation();
  }
  function finish(failed) {
    if (state.done) return;
    state.done = true;
    state.failed = failed;
    if (failed && state.src) { try { state.src.stop(); } catch (e) { /* stopped */ } }
    setTimeout(showResults, failed ? 1800 : 600);
  }

  // ---- judging -------------------------------------------------------------------------------------

  function judge(o, kind, x, y) {
    o.judged = kind;
    if (kind === 'miss') {
      state.counts.miss++;
      if (state.combo >= 10) state.pops.push({ x: W / 2, y: H / 2, text: 'COMBO BREAK', color: PAL.red, at: performance.now(), big: true });
      state.combo = 0;
      state.hope = Math.max(0, state.hope - MISS_COST);
      tick('miss');
    } else {
      state.counts[kind]++;
      state.combo++;
      state.maxCombo = Math.max(state.maxCombo, state.combo);
      state.score += kind * (1 + Math.floor(state.combo / 10) * 0.1);
      state.hope = Math.min(1, state.hope + GAIN[kind]);
      if (kind === 300) state.squadJump = performance.now();
      tick(kind);
    }
    state.pops.push({ x: x != null ? x : o.x, y: y != null ? y : o.y, text: kind === 'miss' ? 'X' : String(kind), color: kind === 'miss' ? PAL.red : kind === 300 ? PAL.gold : kind === 100 ? PAL.green : PAL.cyan, at: performance.now() });
  }
  const grade = (d) => (d <= WIN[300] ? 300 : d <= WIN[100] ? 100 : d <= WIN[50] ? 50 : null);

  // Fingers on the screen: where they are (in playfield coordinates).
  const fingers = new Map();
  const measure = () => { rect = canvas.getBoundingClientRect(); };
  function toField(e) {
    if (!rect || !rect.width) measure();
    return { x: ((e.clientX - rect.left) / rect.width) * W, y: ((e.clientY - rect.top) / rect.height) * H };
  }
  const TOUCH_R = R * 1.6; // a thumb is bigger than a circle's edge: taps just outside still count
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const p = toField(e);
    fingers.set(e.pointerId, { ...p, prevAng: null });
    if (!state || state.done) return;
    // Every touch shows where it landed, straight away.
    state.touches.push({ x: p.x, y: p.y, at: performance.now() });
    // Judged at the moment the finger landed (the event's own time), not when this code runs.
    const t = now(e.timeStamp);
    // The marker under the finger whose time is closest (not just the oldest one waiting).
    let o = null, best = Infinity;
    for (const x of state.objs) {
      if (x.judged || x.type === 'spinner' || (x.type === 'slider' && x.headHit != null)) continue;
      if (x.t - t > 0.35) break;
      if (t - x.t > WIN[50]) continue;
      if (Math.hypot(p.x - x.x, p.y - x.y) > TOUCH_R) continue;
      const d = Math.abs(x.t - t);
      if (d < best) { best = d; o = x; }
    }
    if (!o) return;
    const k = grade(best);
    if (o.type === 'circle') judge(o, k || 'miss');
    else { o.headHit = k || 0; tick(k || 'miss'); if (k) state.pops.push({ x: o.x, y: o.y, text: '', color: PAL.gold, at: performance.now() }); }
  }, { passive: false });
  const lift = (e) => fingers.delete(e.pointerId);
  canvas.addEventListener('pointermove', (e) => {
    const f = fingers.get(e.pointerId);
    if (!f) return;
    // Every point the finger passed through since the last event, so fast slides and spins track.
    const pts = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    Object.assign(f, toField(pts.length ? pts[pts.length - 1] : e));
  });
  canvas.addEventListener('pointerup', lift);
  canvas.addEventListener('pointercancel', lift);
  for (const ev of ['gesturestart', 'dblclick', 'contextmenu']) document.addEventListener(ev, (e) => e.preventDefault());

  function update(t, dt) {
    if (state.done) return;
    // Hope drains while markers are coming.
    if (t > state.firstT - 1 && t < state.lastT) state.hope = Math.max(0, state.hope - DRAIN * dt);
    for (const o of state.objs) {
      if (o.judged) continue;
      if (o.type === 'circle') {
        if (t - o.t > WIN[50]) judge(o, 'miss');
      } else if (o.type === 'slider') {
        if (o.headHit == null && t - o.t > WIN[50]) o.headHit = 0;
        if (t >= o.t && t <= o.end) {
          const ball = pointAt(o.path, (t - o.t) / (o.end - o.t));
          o.ball = ball;
          o.held = [...fingers.values()].some((f) => Math.hypot(f.x - ball.x, f.y - ball.y) < R * 2.3);
          if (o.held) { o.follow += dt; state.hope = Math.min(1, state.hope + DRAIN * dt * 1.5); }
          o.followT += dt;
        }
        if (t > o.end) {
          const f = o.followT ? o.follow / o.followT : 0;
          const head = o.headHit || 0;
          const k = f >= 0.85 && head === 300 ? 300 : f >= 0.85 && head ? 100 : f >= 0.5 ? (head ? 100 : 50) : f > 0.15 || head ? 50 : 'miss';
          const end = o.path[o.path.length - 1];
          judge(o, k, end.x, end.y);
        }
      } else if (o.type === 'spinner') {
        if (t >= o.t && t <= o.end) {
          // Count turns of any finger round the centre.
          for (const f of fingers.values()) {
            const a = Math.atan2(f.y - o.y, f.x - o.x);
            if (f.prevAng != null) {
              let d = a - f.prevAng;
              if (d > Math.PI) d -= 2 * Math.PI;
              if (d < -Math.PI) d += 2 * Math.PI;
              if (Math.abs(d) < 1.2) { o.spun += Math.abs(d) / (2 * Math.PI); state.hope = Math.min(1, state.hope + Math.abs(d) * 0.01); }
            }
            f.prevAng = a;
          }
        } else for (const f of fingers.values()) f.prevAng = null;
        if (t > o.end) {
          o.need = o.need || (o.end - o.t) * 1.3;
          const r = o.spun / o.need;
          judge(o, r >= 1 ? 300 : r >= 0.6 ? 100 : r >= 0.3 ? 50 : 'miss');
          if (o.spun > o.need) state.score += Math.floor(o.spun - o.need) * 1000;
        }
      }
    }
    // Checkpoints: when a section ends, how it went decides what happens to Dot.
    while (state.nextCheck < SECTIONS.length && t >= state.sectionStarts[state.nextCheck]) {
      const i = state.nextCheck - 1, sec = SECTIONS[i];
      state.nextCheck++;
      if (!sec.good) continue;
      const mine = state.objs.filter((o) => o.section === i && o.judged);
      const pts = mine.reduce((a, o) => a + (o.judged === 'miss' ? 0 : o.judged), 0);
      const good = mine.length > 0 && pts / (mine.length * 300) >= 0.7;
      state.checks.push(good);
      const [scene, caption] = good ? sec.good : sec.bad;
      showPanel(scene, caption, 3.2, good);
    }
    if (state.hope <= 0) { showPanel('fail', ENDINGS.fail[1], 9, false); finish(true); return; }
    if (t > state.lastT + 1.2 && state.objs.every((o) => o.judged)) finish(false);
  }
  function showPanel(scene, caption, secs, good) {
    state.scene = scene;
    state.panel = { scene, caption, until: performance.now() + secs * 1000, good };
    state.panelAt = performance.now();
  }

  // ---- drawing -------------------------------------------------------------------------------------

  function px(x, y, w, h, c) { g.fillStyle = c; g.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h)); }
  function text(s, x, y, c, size = 8, align = 'left', ctx = g) {
    ctx.font = `${size}px "Press Start 2P", monospace`;
    ctx.textAlign = align;
    ctx.textBaseline = 'top';
    ctx.fillStyle = PAL.ink;
    ctx.fillText(s, Math.round(x) + 1, Math.round(y) + 1);
    ctx.fillStyle = c;
    ctx.fillText(s, Math.round(x), Math.round(y));
  }
  /** A little pixel star (a checkpoint). */
  function star(x, y, c) {
    ['..#..', '..#..', '#####', '.###.', '.#.#.'].forEach((row, r) => { for (let k = 0; k < 5; k++) if (row[k] === '#') px(x + k * 2, y + r * 2, 2, 2, c); });
  }
  function ring(x, y, r, c, w = 2, ctx = g) {
    ctx.strokeStyle = c; ctx.lineWidth = w;
    ctx.beginPath(); ctx.arc(x, y, Math.max(0.5, r), 0, Math.PI * 2); ctx.stroke();
  }
  function disc(x, y, r, c, ctx = g) { ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, Math.max(0.5, r), 0, Math.PI * 2); ctx.fill(); }

  // Pixel sprites: one character per pixel. Dot (the delivery rider), and the squad.
  const SPRITES = {
    dot: { rows: ['...rrrr...', '..rrrrrr..', '.rRRRRRRr.', '...kssk...', '...ssss...', '....ss....', '..wwwwww..', '.swwppwws.', '.s.wwwww.s', '...wwwww..', '...bb.bb..', '...bb.bb..', '..kkk.kkk.'],
      pal: { r: '#e83838', R: '#b81818', k: '#3a2018', s: PAL.skin, w: '#f8f0e0', p: '#e83838', b: '#3858c8' } },
    dotSad: { rows: ['...rrrr...', '..rrrrrr..', '.rRRRRRRr.', '...kssk...', '...sbbs...', '....ss....', '..wwwwww..', '..wwppww..', '.swwwwwws.', '.s.wwwww.s', '...bb.bb..', '...bb.bb..', '..kkk.kkk.'],
      pal: { r: '#e83838', R: '#b81818', k: '#3a2018', s: PAL.skin, w: '#c8c0b0', p: '#a83030', b: '#2a3a80' } },
    rocker: { rows: ['..hhhh..', '.hhhhhh.', '.hssssh.', '..ssss..', '...ss...', '.cccccc.', 'scc.gccs', '..ccggc.', '..cgggg.', '..ll.ll.', '..ll.ll.', '.kkk.kkk'],
      pal: { s: PAL.skin, l: '#282848', k: '#101018', g: '#f8d830' } },
    guard: { rows: ['..nnnn..', '.nnnnnn.', '..ssss..', '..ssss..', '...ss...', '.nnnnnn.', 'snnggnns', 's.nnnn.s', '..nnnn..', '..ll.ll.', '..ll.ll.', '.kkk.kkk'],
      pal: { n: '#2a3a6a', s: '#d8a878', g: PAL.gold, l: '#1a2040', k: '#101018' } },
  };
  function sprite(name, x, y, scale, palExtra, ctx = g) {
    const sp = SPRITES[name];
    const pal = { ...sp.pal, ...(palExtra || {}) };
    sp.rows.forEach((row, r) => {
      for (let c = 0; c < row.length; c++) {
        const col = pal[row[c]];
        if (col) { ctx.fillStyle = col; ctx.fillRect(Math.round(x + c * scale), Math.round(y + r * scale), scale, scale); }
      }
    });
  }

  /** A comic panel scene, drawn into any context at any size (the playfield's background or a results card). */
  /**
   * The still part of a scene (sky, city or stadium, ground), drawn once and kept: redrawing every
   * building and window each frame made phones drop frames.
   */
  const backCache = new Map();
  function sceneBack(scene, w, h) {
    const key = `${scene}|${w}x${h}`;
    if (backCache.has(key)) return backCache.get(key);
    const cv = document.createElement('canvas');
    cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    const sc = Math.max(2, Math.round(h / 60));
    const r = seeded(scene.length * 31 + 5);
    const P = (x, y, ww, hh, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(ww), Math.round(hh)); };
    const indoorsStadium = ['gates', 'guard', 'toss', 'wobble', 'party', 'cold'].includes(scene);
    const night = ['storm', 'push', 'splash', 'walk', 'jam', 'fail'].includes(scene);
    // Sky in hard bands.
    const sky = night ? ['#0a0a1e', '#101028', '#161634', '#1c1c40'] : indoorsStadium ? ['#1a0a3a', '#2a1258', '#3a1a70', '#4a2288'] : ['#2a2a6a', '#3a3a88', '#5a4aa8', '#7a5ab8'];
    sky.forEach((c, i) => P(0, (i * h * 0.6) / sky.length, w, (h * 0.6) / sky.length + 1, c));
    const ground = h * 0.72;
    if (indoorsStadium) {
      // The stadium: a bowl of seats, floodlights, and grass.
      for (let i = 0; i < 6; i++) P(0, h * 0.3 + i * h * 0.05, w, h * 0.05 + 1, i % 2 ? '#3a2a60' : '#4a3a78');
      for (let i = 0; i < 60; i++) P(r() * w, h * 0.3 + r() * h * 0.3, sc, sc, ['#f84848', '#58c8f8', '#f8d830', '#ffffff'][i % 4]);
      for (const lx of [w * 0.1, w * 0.9]) { P(lx - sc, h * 0.05, 2 * sc, h * 0.3, '#707090'); P(lx - 6 * sc, h * 0.04, 12 * sc, 4 * sc, '#f8f8c8'); }
      P(0, ground, w, h - ground, '#2a8a3a');
      for (let x = 0; x < w; x += 16 * sc) P(x, ground, 8 * sc, h - ground, '#3a9a48');
    } else {
      // The city: buildings with lit windows, and the road.
      let x = 0;
      while (x < w) {
        const bw = (16 + r() * 26) * sc, bh = (h * 0.25 + r() * h * 0.3);
        P(x, ground - bh, bw, bh, night ? '#141430' : '#2a2a58');
        for (let wy = ground - bh + 4 * sc; wy < ground - 6 * sc; wy += 7 * sc)
          for (let wx = x + 3 * sc; wx < x + bw - 4 * sc; wx += 6 * sc) if (r() > 0.45) P(wx, wy, 2 * sc, 3 * sc, night ? '#f8d870' : '#8888c8');
        x += bw + 2 * sc;
      }
      P(0, ground, w, h - ground, '#2a2a38');
    }
    backCache.set(key, cv);
    return cv;
  }

  function drawScene(ctx, scene, w, h, ms) {
    const sc = Math.max(2, Math.round(h / 60)); // characters stay chunky in a small panel
    const r = seeded(scene.length * 31 + 9);
    const P = (x, y, ww, hh, c) => { ctx.fillStyle = c; ctx.fillRect(Math.round(x), Math.round(y), Math.round(ww), Math.round(hh)); };
    const indoorsStadium = ['gates', 'guard', 'toss', 'wobble', 'party', 'cold'].includes(scene);
    const night = ['storm', 'push', 'splash', 'walk', 'jam', 'fail'].includes(scene);
    ctx.drawImage(sceneBack(scene, w, h), 0, 0);
    const ground = h * 0.72;
    if (!indoorsStadium) for (let lx = (ms / 6) % (24 * sc) - 24 * sc; lx < w; lx += 24 * sc) P(lx, ground + (h - ground) * 0.5, 12 * sc, sc, '#c8c8a0');
    const fy = ground - 13 * sc * 1.0; // feet on the ground
    const sad = ['splash', 'walk', 'jam', 'guard', 'wobble', 'cold', 'fail', 'storm'].includes(scene);
    const dotX = w * 0.42;
    const bob = Math.sin(ms / 160) > 0 ? sc : 0;
    // Props, then Dot.
    const box = (bx, by, n) => { for (let i = 0; i < n; i++) { P(bx, by - i * 3 * sc, 10 * sc, 3 * sc, i % 2 ? '#d8a058' : '#e8b868'); P(bx, by - i * 3 * sc, 10 * sc, sc * 0.5, '#a87838'); } };
    if (scene === 'storm' || scene === 'push') {
      // The scooter (dead, or being pushed).
      const sx = dotX + 12 * sc;
      P(sx, fy + 6 * sc, 18 * sc, 4 * sc, '#e84848'); P(sx + 14 * sc, fy, 3 * sc, 7 * sc, '#c8c8c8');
      for (const wx of [sx + 2 * sc, sx + 15 * sc]) { P(wx, fy + 10 * sc, 4 * sc, 3 * sc, '#101010'); }
      box(sx + 2 * sc, fy + 5 * sc, 4);
      if (scene === 'storm') { P(sx + 6 * sc, fy - 2 * sc, 3 * sc, 3 * sc, '#888888'); P(sx + 8 * sc, fy - 5 * sc, 2 * sc, 2 * sc, '#666666'); }
    }
    if (scene === 'truck' || scene === 'weave') {
      const tx = w * 0.3 + (scene === 'weave' ? Math.sin(ms / 300) * 10 * sc : 0);
      P(tx, fy - 2 * sc, 40 * sc, 12 * sc, '#f8b830'); P(tx + 30 * sc, fy - 10 * sc, 12 * sc, 9 * sc, '#f8b830'); P(tx + 33 * sc, fy - 8 * sc, 7 * sc, 4 * sc, '#88c8f8');
      P(tx + 6 * sc, fy - 12 * sc, 2 * sc, 10 * sc, '#585858'); P(tx + 6 * sc, fy - 12 * sc, 10 * sc, 2 * sc, '#585858');
      for (const wx of [tx + 4 * sc, tx + 30 * sc]) P(wx, fy + 9 * sc, 7 * sc, 5 * sc, '#101010');
      if (Math.floor(ms / 250) % 2) P(tx + 34 * sc, fy - 12 * sc, 4 * sc, 2 * sc, '#f84848');
      box(tx + 14 * sc, fy - 3 * sc, 5);
    }
    if (scene === 'jam' || scene === 'weave' || scene === 'splash') {
      const colors = ['#c83838', '#3878c8', '#38a848', '#c8c838'];
      for (let i = 0; i < 4; i++) {
        const cx = (scene === 'jam' ? i * w * 0.25 : w * 0.62 + i * 30 * sc) % w;
        if (scene === 'splash' && i > 0) break;
        const big = scene === 'splash';
        P(cx, fy + (big ? -6 : 2) * sc, (big ? 46 : 22) * sc, (big ? 16 : 8) * sc, big ? '#3878c8' : colors[i]);
        if (big) for (let k = 0; k < 6; k++) P(cx + (3 + k * 7) * sc, fy - 3 * sc, 5 * sc, 4 * sc, '#88c8f8');
        P(cx + 3 * sc, fy + (big ? 9 : 9) * sc, 4 * sc, 4 * sc, '#101010'); P(cx + (big ? 36 : 15) * sc, fy + 9 * sc, 4 * sc, 4 * sc, '#101010');
      }
      if (scene === 'jam') for (let i = 0; i < 3; i++) if (Math.floor(ms / 300 + i) % 2) ctx.fillStyle = '#fff', ctx.font = `${6 * sc}px "Press Start 2P", monospace`, ctx.fillText('HONK', w * (0.1 + i * 0.3), fy - 14 * sc);
    }
    if (scene === 'gates' || scene === 'guard') {
      const gx = w * 0.62;
      for (let i = 0; i < 6; i++) P(gx + i * 5 * sc, fy - 20 * sc, 2 * sc, 33 * sc, scene === 'gates' && i < 3 ? '#a0a0b8' : '#707088');
      P(gx, fy - 22 * sc, 30 * sc, 3 * sc, '#a0a0b8');
      if (scene === 'guard') sprite('guard', gx - 12 * sc, fy, sc, null, ctx);
    }
    if (scene === 'toss' || scene === 'wobble' || scene === 'party' || scene === 'cold') {
      // The team: players in jerseys.
      for (let i = 0; i < 4; i++) sprite('rocker', w * 0.58 + i * 11 * sc, fy + (scene === 'party' && Math.floor(ms / 200 + i) % 2 ? -2 * sc : 0), sc, { h: '#3a2018', c: i === 0 ? '#f8d830' : '#38a848' }, ctx);
      if (scene === 'toss') { const k = (ms / 900) % 1; box(dotX + 14 * sc + k * 40 * sc, fy - 6 * sc - Math.sin(k * Math.PI) * 20 * sc, 3); }
      else box(dotX + 12 * sc + (scene === 'wobble' ? Math.sin(ms / 90) * sc : 0), fy + 8 * sc, scene === 'cold' ? 6 : 10);
      if (scene === 'cold') for (let i = 0; i < 3; i++) P(dotX + 14 * sc + i * 3 * sc, fy - 25 * sc - ((ms / 40 + i * 9) % 12) * sc * 0.3, sc, sc, '#a8d8f8');
    }
    if (scene === 'walk') box(dotX + 2 * sc, fy - 1 * sc, 4);
    sprite(sad ? 'dotSad' : 'dot', dotX, fy - (sad ? 0 : bob), sc, null, ctx);
    // Effects.
    if (night && scene !== 'fail') {
      ctx.fillStyle = 'rgba(150,170,255,0.55)';
      for (let i = 0; i < 70; i++) {
        const rx = (r() * w + ms * 0.25) % w, ry = (r() * h + ms * 0.6) % h;
        ctx.fillRect(Math.round(rx), Math.round(ry), sc, 3 * sc);
      }
    }
    if (scene === 'weave' || scene === 'truck' || scene === 'push') for (let i = 0; i < 8; i++) P((r() * w + ms * 0.8) % w, h * 0.35 + r() * h * 0.5, 14 * sc, sc, 'rgba(255,255,255,0.5)');
    if (scene === 'party' || scene === 'gates' || scene === 'toss')
      for (let i = 0; i < 18; i++) if (Math.sin(ms / 180 + i) > 0.2) P(r() * w, r() * h * 0.6, sc, sc, ['#f8d830', '#f858c8', '#58f8f8'][i % 3]);
    if (scene === 'fail') { ctx.fillStyle = 'rgba(0,0,0,0.45)'; ctx.fillRect(0, 0, w, h); }
  }

  function drawSquad(t, ms) {
    // AMP, ECHO and FUZZ rock out in the corner: on the beat, and a jump on every 300.
    const beat = built.beats.findIndex((b) => b > t);
    const onBeat = beat > 0 && t - built.beats[beat - 1] < 0.12;
    const jump = Math.max(0, 1 - (ms - state.squadJump) / 250);
    const looks = [{ h: '#f8d830', c: '#f84848' }, { h: '#101010', c: '#58c8f8' }, { h: '#f858c8', c: '#58e858' }];
    looks.forEach((pal, i) => sprite('rocker', 8 + i * 22, H - 44 - (onBeat ? 2 : 0) - jump * 6 * ((i + 1) % 2 + 0.5), 3, pal));
    text('RIFF RESCUE', 8, H - 10, PAL.gold, 6);
  }

  function draw() {
    const ms = performance.now();
    const t = state ? now() : 0;
    g.imageSmoothingEnabled = false;
    // The story's current scene, dimmed, behind everything.
    drawScene(g, state ? state.scene : 'storm', W, H, ms);
    g.fillStyle = 'rgba(7,4,20,0.52)';
    g.fillRect(0, 0, W, H);
    if (state) {
      drawMarkers(t, ms);
      drawPops(ms);
      drawTouches(ms);
      drawSquad(t, ms);
      drawHud(t);
      drawPanel(ms);
    }
  }

  function drawMarkers(t) {
    // Later markers first, so the next one is on top.
    const vis = state.objs.filter((o) => !o.judged && t > o.t - APPROACH && t < (o.end || o.t) + WIN[50]);
    // Follow lines from each marker to the next in its combo.
    for (let i = vis.length - 1; i >= 0; i--) {
      const o = vis[i];
      const fade = Math.min(1, (t - (o.t - APPROACH)) / 0.25);
      g.globalAlpha = fade;
      if (o.type === 'spinner') {
        const left = Math.max(0, Math.min(1, (o.end - t) / (o.end - o.t)));
        const big = 120;
        disc(o.x, o.y, big, 'rgba(20,10,50,0.6)');
        ring(o.x, o.y, big, PAL.white, 3);
        ring(o.x, o.y, big * left, PAL.gold, 3);
        const spin = (o.spun || 0) * Math.PI * 2;
        for (let k = 0; k < 4; k++) disc(o.x + Math.cos(spin + k * Math.PI / 2) * 60, o.y + Math.sin(spin + k * Math.PI / 2) * 60, 6, COLORS[k]);
        const need = (o.end - o.t) * 1.3;
        text(t < o.t ? 'GET READY!' : 'SPIN!', o.x, o.y - 18, PAL.gold, 12, 'center');
        text(`${Math.min(100, Math.round(((o.spun || 0) / need) * 100))}%`, o.x, o.y + 4, PAL.white, 10, 'center');
        g.globalAlpha = 1;
        continue;
      }
      if (o.type === 'slider') {
        // The track, then the ball (or the head before it starts).
        g.lineCap = 'round'; g.lineJoin = 'round';
        const trace = (w, c) => { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); o.path.forEach((p, k) => (k ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); g.stroke(); };
        trace(R * 2 + 6, PAL.white); trace(R * 2, 'rgba(30,20,70,0.95)'); trace(R * 0.5, o.color);
        const end = o.path[o.path.length - 1];
        ring(end.x, end.y, R - 4, PAL.white, 2);
        if (t >= o.t) {
          const b = o.ball || o.path[0];
          if (o.held) ring(b.x, b.y, R * 2.1, PAL.gold, 2);
          disc(b.x, b.y, R * 0.8, o.held ? PAL.gold : o.color);
          ring(b.x, b.y, R * 0.8, PAL.white, 3);
          g.globalAlpha = 1;
          continue;
        }
      }
      // A circle (or a slider's head): the number, and the ring closing in.
      disc(o.x, o.y, R, o.color);
      ring(o.x, o.y, R, PAL.white, 3);
      disc(o.x - R * 0.35, o.y - R * 0.4, R * 0.22, 'rgba(255,255,255,0.45)');
      text(String(o.num), o.x, o.y - 7, PAL.white, 14, 'center');
      if (t < o.t) ring(o.x, o.y, R + (R * 2) * ((o.t - t) / APPROACH), o.color, 3);
      g.globalAlpha = 1;
    }
  }
  /** Where fingers are: a flash where each touch landed, and a dot under every finger still down. */
  function drawTouches(ms) {
    state.touches = state.touches.filter((p) => ms - p.at < 220);
    for (const p of state.touches) {
      const k = (ms - p.at) / 220;
      g.globalAlpha = 0.9 * (1 - k);
      ring(p.x, p.y, 8 + k * 22, PAL.white, 3);
    }
    g.globalAlpha = 0.85;
    for (const f of fingers.values()) { disc(f.x, f.y, 7, PAL.white); disc(f.x, f.y, 4, PAL.cyan); }
    g.globalAlpha = 1;
  }
  function drawPops(ms) {
    state.pops = state.pops.filter((p) => ms - p.at < 600);
    for (const p of state.pops) {
      const k = (ms - p.at) / 600;
      g.globalAlpha = 1 - k;
      if (p.text !== 'X' && !p.big) ring(p.x, p.y, R + k * 18, p.color, 2);
      text(p.text, p.x, p.y - 6 - k * 10, p.color, p.big ? 14 : 10, 'center');
      g.globalAlpha = 1;
    }
  }
  function drawHud(t) {
    // HOPE (left), score and combo (right), the song's progress (top edge).
    px(0, 0, W, 34, 'rgba(7,4,20,0.8)');
    px(0, 0, W * Math.max(0, Math.min(1, t / built.duration)), 2, PAL.cyan);
    text('HOPE', 8, 10, PAL.magenta, 8);
    px(46, 8, 164, 14, PAL.ink);
    const low = state.hope < 0.25 && Math.floor(performance.now() / 200) % 2;
    px(48, 10, 160 * state.hope, 10, low ? PAL.white : state.hope < 0.25 ? PAL.red : PAL.magenta);
    for (let x = 48; x < 208; x += 16) px(x, 10, 1, 10, PAL.ink);
    text(String(Math.round(state.score)).padStart(7, '0'), W - 8, 8, PAL.white, 12, 'right');
    if (state.combo > 1) text(`${state.combo}x`, W - 8, H - 20, PAL.gold, 12, 'right');
    const sec = SECTIONS[Math.max(0, state.nextCheck - 1)];
    text(`MISSION 01: PIZZA PANIC · ${sec ? sec.name : ''}`, 220, 12, PAL.muted || '#a69cd0', 6);
    // Checkpoints so far: a star each (gold good, grey bad).
    state.checks.forEach((ok, i) => star(226 + i * 12, 22, ok ? PAL.gold : '#5a5a7a'));
  }
  function drawPanel(ms) {
    const p = state.panel;
    if (!p || ms > p.until) return;
    // A comic panel slides in: the scene, framed, with its caption.
    const k = Math.min(1, (ms - state.panelAt) / 250), out2 = Math.min(1, (p.until - ms) / 250);
    const pw = 300, ph = 120, x = W / 2 - pw / 2, y = 44 - (1 - Math.min(k, out2)) * 160;
    px(x - 5, y - 5, pw + 10, ph + 40, PAL.ink);
    px(x - 3, y - 3, pw + 6, ph + 36, p.good === false ? PAL.red : p.good ? PAL.gold : PAL.white);
    g.save();
    g.beginPath(); g.rect(x, y, pw, ph); g.clip();
    g.translate(x, y);
    drawScene(g, p.scene, pw, ph, ms);
    g.restore();
    px(x, y + ph, pw, 30, '#f8f0d8');
    wrap(p.caption, x + 6, y + ph + 5, pw - 12, '#201030', 6);
    if (p.good != null) text(p.good ? 'GREAT!' : 'UH-OH...', x + pw - 6, y + 4, p.good ? PAL.gold : PAL.red, 8, 'right');
  }
  function wrap(s, x, y, w, c, size) {
    g.font = `${size}px "Press Start 2P", monospace`;
    const words = s.split(' ');
    let line = '', ly = y;
    for (const word of words) {
      const test = line ? line + ' ' + word : word;
      if (g.measureText(test).width > w && line) { g.fillStyle = c; g.textAlign = 'left'; g.textBaseline = 'top'; g.fillText(line, x, ly); line = word; ly += size + 4; }
      else line = test;
    }
    g.fillStyle = c; g.textAlign = 'left'; g.textBaseline = 'top'; g.fillText(line, x, ly);
  }

  // ---- results -------------------------------------------------------------------------------------

  function showResults() {
    const s = state;
    const total = s.objs.length;
    const acc = (s.counts[300] * 300 + s.counts[100] * 100 + s.counts[50] * 50) / (total * 300);
    const goods = s.checks.filter(Boolean).length;
    const ending = s.failed ? 'fail' : goods >= 4 ? 'great' : 'okay';
    const gr = s.failed ? 'F' : acc >= 0.95 && s.counts.miss === 0 ? 'S' : acc >= 0.9 ? 'A' : acc >= 0.8 ? 'B' : acc >= 0.7 ? 'C' : 'D';
    $('#res-head').textContent = s.failed ? 'MISSION FAILED' : 'MISSION COMPLETE!';
    $('#res-head').classList.toggle('fail', s.failed);
    $('#res-caption').textContent = ENDINGS[ending][1];
    $('#res-grade').textContent = gr;
    $('#res-stats').innerHTML = [['SCORE', Math.round(s.score).toLocaleString('en-US')], ['ACCURACY', (acc * 100).toFixed(1) + '%'], ['BEST COMBO', s.maxCombo],
      ['300 / 100 / 50', `${s.counts[300]} / ${s.counts[100]} / ${s.counts[50]}`], ['MISSES', s.counts.miss]].map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('');
    $('#res-checks').innerHTML = `CHECKPOINTS ${s.checks.map((ok) => `<i class="star${ok ? ' on' : ''}"></i>`).join('')} ${goods} OF 5 GREAT`;
    $('#results').hidden = false;
    $('#results').dataset.ending = ending;
    // The ending panel, animated.
    const pc = $('#res-panel'), pctx = pc.getContext('2d');
    pctx.imageSmoothingEnabled = false;
    const loop = () => { if ($('#results').hidden) return; drawScene(pctx, ENDINGS[ending][0], pc.width, pc.height, performance.now()); requestAnimationFrame(loop); };
    loop();
  }

  // ---- phone handling --------------------------------------------------------------------------------

  function checkOrientation() {
    const portrait = window.innerHeight > window.innerWidth;
    $('#turn').hidden = !portrait;
    if (!state || state.done || !audio) return;
    // Upright mid-song: hold the music until the phone is sideways again.
    if (portrait && audio.state === 'running') audio.suspend();
    else if (!portrait && audio.state === 'suspended' && document.visibilityState === 'visible') audio.resume();
  }
  window.addEventListener('resize', () => { fit(); checkOrientation(); });
  document.addEventListener('visibilitychange', () => {
    if (!audio || !state || state.done) return;
    if (document.visibilityState === 'hidden') audio.suspend(); else checkOrientation();
  });

  $('#start').addEventListener('click', start);
  $('#retry').addEventListener('click', () => { ensureAudio(); begin(); });

  let lastMs = performance.now();
  function frame() {
    const ms = performance.now();
    const dt = Math.min(0.05, (ms - lastMs) / 1000);
    lastMs = ms;
    if (state && audio && audio.state === 'running') update(now(), dt);
    draw();
    requestAnimationFrame(frame);
  }
  fit();
  checkOrientation();
  requestAnimationFrame(frame);

  // For tests: the run, and the clock.
  window.RiffRescue = { get state() { return state; }, now, begin, get ready() { return !!songBuffer; } };
})();
