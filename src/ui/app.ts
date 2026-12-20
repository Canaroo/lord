/**
 * The app: title → song select (carousel + difficulty dock + quick drawer) → play → results,
 * plus options, calibration, leaderboards, name tag and importing your own music.
 */
import type { Compiled } from '../chart/compile.ts';
import { compile } from '../chart/compile.ts';
import { mirrorChart } from '../chart/mirror.ts';
import type { ChartFile, Difficulty } from '../chart/schema.ts';
import { DIFFICULTIES, DIFFICULTY_LABEL, FORMAT } from '../chart/schema.ts';
import * as Audio from '../engine/audio.ts';
import type { PointerTracker } from '../engine/input.ts';
import type { JudgeEvent } from '../game/judge.ts';
import type { RunResult } from '../game/session.ts';
import { Session } from '../game/session.ts';
import * as World from '../online/world.ts';
import type { Layout } from '../render/geometry.ts';
import type { Renderer } from '../render/renderer.ts';
import type { Best, Settings } from '../state/save.ts';
import { Store, chartKey } from '../state/save.ts';
import type { SongEntry } from '../songs/catalog.ts';
import { THEME_NAMES, TUTORIAL, chartsFor, importFile, musicFor, musicReady, mySongs, packSongs, removeSong } from '../songs/catalog.ts';
import { SongPack } from '../songs/pack.js';
import { packSections } from '../songs/sections.ts';
import { $, $$, actions, esc, fmtMs, fmtScore, mount, toast, unmount } from './dom.ts';
import { bindSettings, settingsHtml } from './settings-view.ts';
import { ICON } from './icons.ts';
import { jacket } from './jacket.ts';

/** From package.json, at build time (vite.config.ts). */
export const VERSION: string = __APP_VERSION__;

const ART: Record<string, [string, string]> = {
  classic: ['#2bd9ff', '#5a2bd9'], spooky: ['#9b5cff', '#1d0838'], rock: ['#ff4f6a', '#3d0a26'], epic: ['#ffd23a', '#6a2a08'],
  space: ['#59a8ff', '#0b0a40'], carnival: ['#ff8a3a', '#5c0f4a'], salsa: ['#ff5a3a', '#4a0a14'], hiphop: ['#5cffc4', '#0c2a3a'],
  classical: ['#f2e2b8', '#3a2a5a'], mine: ['#ff4fb8', '#2a0a4a'], tutorial: ['#5cffc4', '#1a2a6a'],
};

const PREVIEW_DELAY = 650;

/** Diamond gems for a chart's best: ALL PERFECT, FULL COMBO, or cleared. */
const GEM = {
  ap: '<span class="gem ap" title="All perfect"><b>AP</b></span>',
  fc: '<span class="gem fc" title="Full combo"><b>FC</b></span>',
  cl: '<span class="gem cl" title="Cleared"><b>✓</b></span>',
};

export class App {
  readonly store = new Store();
  readonly renderer: Renderer;
  readonly tracker: PointerTracker;
  session: Session | null = null;
  private relayout: () => void;
  private pack: SongEntry[] = [];
  private mine: SongEntry[] = [];
  private tab: 'songs' | 'mine' = 'songs';
  private selKey = '';
  private diff: Difficulty = 'normal';
  private preview = new Audio.MusicPlayer();
  private previewTimer = 0;
  private previewKey = '';
  private building = new Map<string, number>();
  private idleRaf = 0;
  private current: { entry: SongEntry; diff: Difficulty; chart: ChartFile; compiled: Compiled; music: AudioBuffer } | null = null;
  private wake: WakeLockSentinel | null = null;
  private installPrompt: (Event & { prompt(): void }) | null = null;
  private calib: { deltas: number[] } | null = null;

  constructor(renderer: Renderer, tracker: PointerTracker, relayout: () => void) {
    this.renderer = renderer;
    this.tracker = tracker;
    this.relayout = relayout;
    const last = (() => { try { return JSON.parse(localStorage.getItem('beatfrets.v3.sel') || 'null'); } catch { return null; } })();
    if (last) { this.selKey = last.key || ''; if (DIFFICULTIES.includes(last.diff)) this.diff = last.diff; }
    Audio.setVolumes(this.store.settings.music, this.store.settings.sfx);
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); this.installPrompt = e as Event & { prompt(): void }; });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { this.session?.pause(); this.stopPreview(); }
      else if (this.session) this.lockScreen();
    });
    window.addEventListener('pagehide', () => this.session?.pause());
    // Full screen dropped mid-song (a system gesture got through): pause, so the song doesn't run
    // on unprotected; RESUME goes back to full screen.
    document.addEventListener('fullscreenchange', () => { if (!document.fullscreenElement && this.session && !this.session.paused) this.session.pause(); });
    matchMedia('(orientation: portrait)').addEventListener('change', (e) => { if (e.matches) this.session?.pause(); });
    window.addEventListener('popstate', () => this.back());
    window.addEventListener('online', () => this.flushPending());
  }

  get settings(): Settings { return this.store.settings; }
  get layout(): Layout { return this.renderer.L; }

  // ---- lifecycle ----

  start(): void {
    this.idle();
    this.title();
    packSongs().then((s) => { this.pack = s; }).catch(() => toast('Could not load the song list. Check your connection.'));
    mySongs().then((s) => { this.mine = s; }).catch(() => {});
  }

  private idle() {
    cancelAnimationFrame(this.idleRaf);
    let skip = false;
    const loop = (ts: number) => {
      if (this.session) return;
      this.idleRaf = requestAnimationFrame(loop);
      skip = !skip;
      if (skip || document.hidden) return;
      this.renderer.drawIdle(ts / 1000);
    };
    this.idleRaf = requestAnimationFrame(loop);
  }

  private back() {
    history.pushState({ bf: 1 }, '');
    if (this.session) { if (!this.session.paused) this.session.pause(); return; }
    if ($('[data-role="modal"]')) { unmount('modal'); return; }
    if ($('[data-role="drawer"]')) { unmount('drawer'); return; }
    if ($('[data-role="results"]') || $('[data-role="options"]')) this.select();
  }

  // ---- title ----

  private title() {
    const el = mount('title', `
      <div class="logo">BEAT FRETS<small>RHYTHM · TAP · FLICK</small></div>
      <div class="tap-start">TAP TO START</div>
      <div class="title-foot">v${VERSION} · Landscape · Headphones recommended</div>`, 'screen title-screen');
    el.addEventListener('pointerup', () => {
      Audio.unlock();
      this.goFullscreen();
      history.pushState({ bf: 1 }, '');
      unmount('title');
      if (!this.store.data.calibrated && !localStorage.getItem('beatfrets.v3.welcomed')) {
        localStorage.setItem('beatfrets.v3.welcomed', '1');
        this.selKey = TUTORIAL.key;
        this.diff = 'normal';
      }
      this.select();
    }, { once: true });
  }

  /**
   * Android: full screen with the navigation bar hidden (immersive). There, a swipe from a screen
   * edge first only shows the system bars, so a flick that starts near the edge can't send the
   * game home or back. Called on every tap that starts or resumes a song (it must run inside the
   * tap), in Chrome and in the installed app alike, since leaving the game (or a back swipe)
   * drops full screen. iPhones have no full screen for pages: they get the landscape lock only.
   */
  private goFullscreen() {
    const d = document.documentElement;
    const already = !!document.fullscreenElement || matchMedia('(display-mode: fullscreen)').matches;
    if (!already && d.requestFullscreen && /Android/i.test(navigator.userAgent)) {
      d.requestFullscreen({ navigationUI: 'hide' }).then(() => this.lockLandscape()).catch(() => this.lockLandscape());
    } else this.lockLandscape();
  }

  private lockLandscape() {
    const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> };
    if (o && o.lock) o.lock('landscape').catch(() => { /* not allowed here: the rotate screen covers it */ });
  }

  // ---- song select ----

  private list(): SongEntry[] {
    return this.tab === 'songs' ? [TUTORIAL, ...this.pack] : this.mine;
  }

  private entry(key = this.selKey): SongEntry | undefined {
    return [TUTORIAL, ...this.pack, ...this.mine].find((e) => e.key === key);
  }

  select(): void {
    for (const r of ['results', 'options', 'calib', 'pause', 'loading']) unmount(r);
    document.body.classList.remove('playing');
    const entry = this.entry();
    if (entry && entry.kind === 'mp3') this.tab = 'mine';
    const tagText = this.store.data.initials || 'NAME';
    const el = mount('select', `
      <div class="backdrop" aria-hidden="true"><i></i><i></i></div>
      <div class="top">
        <div class="brand">BEAT FRETS</div>
        <div class="tabs">
          <button class="chip ${this.tab === 'songs' ? 'on' : ''}" data-act="tab" data-tab="songs">SONGS</button>
          <button class="chip ${this.tab === 'mine' ? 'on' : ''}" data-act="tab" data-tab="mine">MY MUSIC</button>
        </div>
        <div class="spacer"></div>
        <button class="chip tag-chip" data-act="tag" aria-label="Your name tag">${esc(tagText)}</button>
        <button class="btn small icon" data-act="options" aria-label="Options">${ICON.gear}</button>
      </div>
      <div class="carousel" id="carousel"></div>
      <div class="dock">
        <div class="diffs" id="diffs"></div>
        <div class="play-col">
          <button class="btn primary play-btn" data-act="play" id="play">PLAY ${ICON.play}</button>
          <div style="display:flex;gap:6px">
            <button class="btn small quick" data-act="drawer" aria-label="Quick settings">${ICON.sliders}<span id="quick">SPEED ${this.settings.speed.toFixed(1)}</span></button>
            <button class="btn small quick" data-act="board" aria-label="Leaderboard">${ICON.trophy}</button>
          </div>
        </div>
      </div>`, 'screen select-screen');
    actions(el, {
      tab: (b) => { this.tab = b.dataset.tab as 'songs' | 'mine'; this.selKey = this.list()[0]?.key || ''; this.select(); },
      tag: () => this.nameTag(),
      options: () => this.options(),
      play: () => { this.ui('uiPick'); this.playSelected(); },
      drawer: () => { this.ui('uiTick'); this.drawer(); },
      board: () => this.board(),
      card: (c) => this.pick(c.dataset.key!, true),
      diff: (d) => {
        if ((d as HTMLButtonElement).disabled) return;
        if (this.diff !== d.dataset.d) this.ui('uiPick');
        this.diff = d.dataset.d as Difficulty; this.renderDiffs(); this.remember();
      },
      import: () => this.pickFile(),
      remove: () => this.removeSelected(),
    });
    this.renderCards();
    const loadMore = async () => {
      if (!this.pack.length) { try { this.pack = await packSongs(); this.renderCards(); } catch { /* toast shown at start */ } }
    };
    loadMore();
  }

  private renderCards() {
    const car = $('#carousel');
    if (!car) return;
    const list = this.list();
    if (!list.find((e) => e.key === this.selKey)) this.selKey = list[0]?.key || '';
    const card = (e: SongEntry) => {
      const [c1, c2] = ART[e.theme] || ART.classic;
      const best = DIFFICULTIES.map((d) => this.store.bestFor(chartKey(e.key, d))).filter(Boolean) as Best[];
      const top = best.sort((a, b) => b.score - a.score)[0];
      const fc = best.some((b) => b.fullCombo), ap = best.some((b) => b.allPerfect);
      return `<button class="card ${e.key === this.selKey ? 'sel' : ''}" data-act="card" data-key="${esc(e.key)}" style="--art:linear-gradient(160deg, ${c1}, ${c2} 70%); --glow:${c1}88; --c1:${c1}; --jacket:url(${jacket(e.key, e.title, c1, c2)})">
        <div class="art"></div>
        ${top ? `<div class="badge"><span>BEST ${esc(top.grade)}</span>${ap ? GEM.ap : fc ? GEM.fc : GEM.cl}</div>` : e.kind === 'tutorial' ? '<div class="badge"><span>START HERE</span></div>' : ''}
        <div class="meta"><div class="theme">${esc(THEME_NAMES[e.theme] || e.theme.toUpperCase())}${e.bpm ? ' · ' + Math.round(e.bpm) + ' BPM' : ''}</div>
        <div class="name">${esc(e.title)}</div><div class="sub">${esc(e.subtitle)}</div></div></button>`;
    };
    car.innerHTML = list.map(card).join('') + (this.tab === 'mine'
      ? `<button class="card add" data-act="import"><div class="plus">＋<small>IMPORT A SONG</small></div></button>` : '');
    // Cards grow and brighten as they near the middle, following the finger as it scrolls.
    let shaping = 0;
    const shape = () => {
      shaping = 0;
      const mid = car.scrollLeft + car.clientWidth / 2;
      for (const c of $$('.card', car)) {
        const k = Math.min(1, Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid) / (c.offsetWidth * 1.1));
        const e = k * k * (3 - 2 * k);
        c.style.transform = `scale(${(1 - 0.16 * e).toFixed(3)}) translateY(${(e * 6).toFixed(1)}px)`;
        c.style.opacity = (1 - 0.45 * e).toFixed(3);
      }
    };
    requestAnimationFrame(shape);
    // Pick the card closest to the middle when scrolling stops.
    let t = 0;
    car.onscroll = () => {
      if (!shaping) shaping = requestAnimationFrame(shape);
      clearTimeout(t);
      t = window.setTimeout(() => {
        const mid = car.scrollLeft + car.clientWidth / 2;
        let best: HTMLElement | null = null, bd = Infinity;
        for (const c of $$('.card[data-key]', car)) {
          const d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid);
          if (d < bd) { bd = d; best = c; }
        }
        if (best && best.dataset.key !== this.selKey) this.pick(best.dataset.key!, false);
      }, 90);
    };
    const sel = $(`.card[data-key="${CSS.escape(this.selKey)}"]`, car);
    if (sel) requestAnimationFrame(() => { car.scrollLeft = sel.offsetLeft + sel.offsetWidth / 2 - car.clientWidth / 2; shape(); });
    this.renderDiffs();
    this.schedulePreview();
    this.tint();
  }

  /** Cross-fade the backdrop to the selected song's jacket and colour. */
  private tint() {
    const layers = $$('.backdrop i');
    const e = this.entry();
    if (layers.length < 2 || !e) return;
    const [c1, c2] = ART[e.theme] || ART.classic;
    const on = layers.findIndex((l) => l.classList.contains('on'));
    const cur = on >= 0 ? layers[on] : null;
    if (cur && cur.dataset.key === e.key) return;
    const next = layers[on === 0 ? 1 : 0];
    next.dataset.key = e.key;
    next.style.setProperty('--bc', c1 + '59');
    next.style.setProperty('--bj', `url(${jacket(e.key, e.title, c1, c2)})`);
    requestAnimationFrame(() => { next.classList.add('on'); if (cur) cur.classList.remove('on'); });
  }

  /** A menu sound (if switched on) and, with vibration on, a tiny tick. */
  private ui(name: Audio.SfxName) {
    if (this.settings.uiSounds && Audio.running()) Audio.play(name, 0, 0.8);
    if (this.settings.haptics && typeof navigator.vibrate === 'function') { try { navigator.vibrate(name === 'uiTick' ? 4 : 8); } catch { /* not allowed */ } }
  }

  private pick(key: string, scroll: boolean) {
    if (key === this.selKey && !scroll) return;
    if (key !== this.selKey) this.ui('uiTick');
    this.selKey = key;
    for (const c of $$('.card[data-key]')) c.classList.toggle('sel', c.dataset.key === key);
    this.tint();
    if (scroll) {
      const c = $(`.card[data-key="${CSS.escape(key)}"]`);
      const car = $('#carousel');
      if (c && car) car.scrollTo({ left: c.offsetLeft + c.offsetWidth / 2 - car.clientWidth / 2, behavior: 'smooth' });
    }
    this.remember();
    this.renderDiffs();
    this.schedulePreview();
  }

  private remember() {
    try { localStorage.setItem('beatfrets.v3.sel', JSON.stringify({ key: this.selKey, diff: this.diff })); } catch { /* private mode */ }
  }

  private renderDiffs() {
    const box = $('#diffs');
    if (!box) return;
    const e = this.entry();
    const has = (d: Difficulty) => !!e && (e.levels[d] != null || !!e.needsCharts);
    if (e && !has(this.diff)) this.diff = DIFFICULTIES.find(has) || 'normal';
    box.innerHTML = e ? DIFFICULTIES.map((d) => {
      const b = this.store.bestFor(chartKey(e.key, d));
      const lv = e.levels[d];
      return `<button class="diff ${d === this.diff ? 'sel' : ''}" data-act="diff" data-d="${d}" ${has(d) ? '' : 'disabled'}>
        ${b ? `<span class="mark">${b.allPerfect ? GEM.ap : b.fullCombo ? GEM.fc : GEM.cl}</span>` : ''}
        <div class="lv">${lv ?? (e.needsCharts ? '?' : '–')}</div><div class="dn">${DIFFICULTY_LABEL[d]}</div>
        <div class="bs">${b ? esc(b.grade) + ' · ' + fmtScore(b.score) : '&nbsp;'}</div></button>`;
    }).join('') + (e.kind === 'mp3' ? `<button class="btn small icon" data-act="remove" aria-label="Remove this song">${ICON.trash}</button>` : '')
      : `<div class="note">${this.tab === 'mine' ? 'Import an MP3 (or any audio file) and Beat Frets writes charts for it on this phone.' : 'Loading songs…'}</div>`;
    const play = $<HTMLButtonElement>('#play');
    if (play) play.disabled = !e;
  }

  // ---- previews ----

  private schedulePreview() {
    clearTimeout(this.previewTimer);
    this.previewTimer = window.setTimeout(() => this.startPreview(), PREVIEW_DELAY);
  }

  private startPreview() {
    const e = this.entry();
    if (!e || e.key === this.previewKey || this.session) return;
    this.stopPreview();
    this.previewKey = e.key;
    if (!Audio.running()) return;
    const quick = $('#quick');
    const status = (k: number) => {
      this.building.set(e.key, k);
      if (quick && this.selKey === e.key) quick.textContent = `BUILDING ${Math.round(k * 100)}%`;
    };
    musicFor(e, status).then((buf) => {
      this.building.delete(e.key);
      if (quick) quick.textContent = `SPEED ${this.settings.speed.toFixed(1)}`;
      if (this.previewKey !== e.key || this.session || !$('[data-role="select"]')) return;
      this.preview.start(buf, Audio.context().currentTime + 0.05, this.previewStart(e, buf));
      clearTimeout(this.previewTimer);
      this.previewTimer = window.setTimeout(() => { this.preview.fadeOut(1.2); }, 14000);
    }).catch(() => { if (quick) quick.textContent = `SPEED ${this.settings.speed.toFixed(1)}`; });
  }

  private previewStart(e: SongEntry, buf: AudioBuffer): number {
    if (e.kind === 'pack') {
      const def = SongPack.SONGS.find((s) => s.id === e.id);
      if (def) {
        const chorus = packSections(def).find((s) => s.kind === 'chorus');
        if (chorus) return SongPack.build(def).beats[chorus.start] ?? buf.duration * 0.3;
      }
    }
    if (e.kind === 'tutorial') return 1;
    return buf.duration * 0.3;
  }

  private stopPreview() {
    this.preview.fadeOut(0.25);
    this.previewKey = '';
  }

  // ---- drawer, options, name tag, boards ----

  private drawer() {
    const el = mount('drawer', `<div class="sheet" data-stop>
      <div class="grip"></div>
      <div class="head"><h3>QUICK SETTINGS</h3>
        <button class="btn small" data-act="calibrate">CALIBRATE TIMING</button>
        <button class="btn small primary" data-act="close">DONE</button></div>
      <div class="grid">
        <div>${settingsHtml(['speed', 'offsetMs', 'bgDim'], this.settings)}</div>
        <div>${settingsHtml(['music', 'sfx', 'mirror', 'chordLines', 'fastLate'], this.settings)}</div>
      </div></div>`, 'shade sheet-shade');
    el.addEventListener('click', (e) => { if (e.target === el) { this.ui('uiBack'); unmount('drawer'); } });
    bindSettings(el, () => this.settings, (p) => this.changeSettings(p));
    actions(el, { close: () => { this.ui('uiBack'); unmount('drawer'); }, calibrate: () => { unmount('drawer'); this.calibrate(); } });
  }

  private changeSettings(p: Partial<Settings>) {
    this.store.setSettings(p);
    Audio.setVolumes(this.settings.music, this.settings.sfx);
    if ('quality' in p) this.relayout();
    if (this.session) this.session.retune(this.settings);
    const q = $('#quick');
    if (q && !this.building.has(this.selKey)) q.textContent = `SPEED ${this.settings.speed.toFixed(1)}`;
    if ('sfx' in p && Audio.running()) Audio.play('tap');
  }

  options(): void {
    this.stopPreview();
    unmount('select');
    const el = mount('options', `
      <div class="side">
        <div class="brand display" style="font-size:20px;font-weight:900">OPTIONS</div>
        <button class="btn small" data-act="calibrate">CALIBRATE TIMING</button>
        <button class="btn small" data-act="tutorial">PLAY NOTE LAB</button>
        <button class="btn small" data-act="tag">NAME TAG: ${esc(this.store.data.initials || 'NONE')}</button>
        ${this.installPrompt ? '<button class="btn small gold" data-act="install">INSTALL APP</button>' : ''}
        <div class="spacer" style="flex:1"></div>
        <button class="btn primary" data-act="done">◀ SONGS</button>
      </div>
      <div class="body">
        <h3>PLAYING</h3>
        ${settingsHtml(['speed', 'offsetMs', 'bgDim', 'mirror', 'chordLines', 'fastLate', 'apIndicator'], this.settings)}
        <h3>SOUND</h3>
        ${settingsHtml(['music', 'sfx', 'uiSounds'], this.settings)}
        <h3>LOOKS</h3>
        ${settingsHtml(['fever', 'quality', 'haptics'], this.settings)}
        <h3>ABOUT</h3>
        <p class="note">Beat Frets ${VERSION}. Original songs synthesised on your phone; charts on a 12-lane highway.
        Timing windows: PERFECT ±41.7 ms, GREAT ±83.3 ms, GOOD ±108.3 ms, BAD ±125 ms. World boards ${World.available() ? 'on' : 'off'}.</p>
        <div class="row"><label>Clear my best scores<small>Scores on this device only</small></label><button class="btn small" data-act="reset">CLEAR</button></div>
      </div>`, 'screen options');
    bindSettings(el, () => this.settings, (p) => this.changeSettings(p));
    actions(el, {
      done: () => this.select(),
      calibrate: () => this.calibrate(),
      tutorial: () => { this.selKey = TUTORIAL.key; this.diff = 'normal'; this.tab = 'songs'; this.playSelected(); },
      tag: () => this.nameTag(() => this.options()),
      install: () => { this.installPrompt?.prompt(); this.installPrompt = null; },
      reset: () => { if (confirm('Clear every best score on this device?')) { this.store.data.best = {}; this.store.save(); toast('Best scores cleared.'); } },
    });
  }

  private nameTag(after?: () => void) {
    const el = mount('modal', `<div class="modal panel center">
      <h3>YOUR NAME TAG</h3>
      <p class="note">Three letters or numbers, shown on the world boards.</p>
      <input class="tag-input" maxlength="3" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${esc(this.store.data.initials || '')}" />
      <div class="actions"><button class="btn small" data-act="cancel">CANCEL</button><button class="btn small primary" data-act="ok">SAVE</button></div></div>`, 'shade');
    const input = $<HTMLInputElement>('.tag-input', el);
    input.addEventListener('input', () => { input.value = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3); });
    setTimeout(() => input.focus(), 50);
    const done = () => { unmount('modal'); window.scrollTo(0, 0); if (after) after(); else if ($('[data-role="select"]')) this.select(); };
    actions(el, {
      cancel: done,
      ok: () => {
        if (input.value.length !== 3) { toast('Use three letters or numbers.'); return; }
        this.store.data.initials = input.value;
        this.store.save();
        this.flushPending();
        done();
      },
    });
  }

  private async board() {
    const e = this.entry();
    if (!e) return;
    const el = mount('modal', `<div class="modal panel">
      <h3>${esc(e.title)} · ${DIFFICULTY_LABEL[this.diff]}</h3>
      <div id="board-body" class="note">Loading the world board…</div>
      <div class="actions"><button class="btn small primary" data-act="close">CLOSE</button></div></div>`, 'shade');
    actions(el, { close: () => unmount('modal') });
    el.addEventListener('click', (ev) => { if (ev.target === el) unmount('modal'); });
    const body = $('#board-body', el);
    const mine = this.store.bestFor(chartKey(e.key, this.diff));
    const local = mine ? `<p class="note">Your best here: <b>${fmtScore(mine.score)}</b> (${esc(mine.grade)}, ${mine.accuracy.toFixed(1)}%)</p>` : '';
    if (!World.available()) { body.innerHTML = local + '<p class="note">World boards are switched off.</p>'; return; }
    try {
      const charts = await chartsFor(e);
      const chart = charts.charts[this.diff];
      if (!chart) throw new Error('no chart');
      const rows = await World.top(World.boardId(e.key, this.diff, chart), 25);
      body.innerHTML = local + (rows.length ? `<ul class="board-list">${rows.map((r, i) => `<li class="${r.mine ? 'mine' : ''}">
        <span class="rk">#${i + 1}</span><span class="in">${esc(r.initials)}${r.stars === 2 ? ' · AP' : r.fullCombo ? ' · FC' : ''}</span>
        <span>${esc(r.grade)}</span><span class="sc">${fmtScore(r.score)}</span></li>`).join('')}</ul>` : '<p class="note">No world scores yet. Be the first!</p>');
    } catch {
      body.innerHTML = local + '<p class="note">Couldn\'t reach the world board (offline?).</p>';
    }
  }

  // ---- importing ----

  private pickFile() {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'audio/*,.mp3,.m4a,.aac,.wav,.ogg,.flac';
    input.onchange = async () => {
      const file = input.files && input.files[0];
      if (!file) return;
      Audio.unlock();
      this.loading('LISTENING TO ' + file.name.toUpperCase().slice(0, 40));
      try {
        const entry = await importFile(file, (k, what) => this.progress(k, what));
        this.mine = await mySongs();
        this.selKey = entry.key;
        this.tab = 'mine';
        unmount('loading');
        this.select();
        toast('Charted! Pick a difficulty and play.');
      } catch (err) {
        unmount('loading');
        toast(String((err as Error).message || err), 4000);
      }
    };
    input.click();
  }

  private async removeSelected() {
    const e = this.entry();
    if (!e || e.kind !== 'mp3' || !confirm(`Remove "${e.title}" from this device?`)) return;
    await removeSong(e);
    this.mine = await mySongs();
    this.selKey = this.mine[0]?.key || '';
    this.select();
  }

  // ---- loading overlay ----

  private loading(what: string) {
    mount('loading', `<div class="box"><div class="what">${esc(what)}</div><div class="bar"><i></i></div><p class="note" id="load-note">&nbsp;</p></div>`, 'loading');
  }

  private progress(k: number, note?: string) {
    const bar = $('[data-role="loading"] .bar i');
    if (bar) bar.style.width = Math.round(Math.max(0, Math.min(1, k)) * 100) + '%';
    if (note) { const n = $('#load-note'); if (n) n.textContent = note; }
  }

  // ---- playing ----

  async playSelected(): Promise<void> {
    const e = this.entry();
    if (!e) return;
    Audio.unlock();
    this.goFullscreen();
    this.stopPreview();
    unmount('drawer');
    const ready = musicReady(e);
    if (!ready || e.needsCharts) this.loading(e.kind === 'pack' || e.kind === 'tutorial' ? 'BUILDING ' + e.title.toUpperCase() : 'LOADING ' + e.title.toUpperCase());
    try {
      const charts = await chartsFor(e, (k, what) => this.progress(k * 0.5, what));
      if (e.needsCharts) { this.mine = await mySongs(); }
      const chart = charts.charts[this.diff] || charts.charts[DIFFICULTIES.find((d) => charts.charts[d])!]!;
      const music = await musicFor(e, (k) => this.progress(k, 'Synthesising the song on your phone (first time only)…'));
      await Audio.ready();
      unmount('loading');
      this.begin({ entry: e, diff: chart.difficulty, chart, compiled: this.compileFor(chart), music });
    } catch (err) {
      unmount('loading');
      toast(String((err as Error).message || err), 4000);
    }
  }

  /** Compile a chart to play, mirrored if the player asked for that. */
  private compileFor(chart: ChartFile): Compiled {
    return compile(this.settings.mirror ? mirrorChart(chart) : chart);
  }

  private begin(cur: NonNullable<App['current']>, practice = false, onJudge?: (e: JudgeEvent) => void) {
    this.current = cur;
    for (const r of ['select', 'results', 'options', 'pause', 'drawer', 'modal', 'retry', 'calib']) unmount(r);
    document.body.classList.add('playing');
    cancelAnimationFrame(this.idleRaf);
    this.session?.quit();
    const label = practice ? 'CALIBRATION' : `${DIFFICULTY_LABEL[cur.diff]} ${cur.chart.level}`;
    const s = new Session({
      compiled: cur.compiled, music: cur.music, settings: this.settings, renderer: this.renderer,
      title: practice ? 'TAP WITH THE CLICKS' : cur.entry.title, label, practice, onJudge,
      onPause: (p) => this.pauseScreen(p),
      onLifeOut: () => this.lifeOut(),
      onFinish: (r) => (practice ? this.calibrate(true) : this.results(r)),
    });
    this.session = s;
    this.tracker.enabled = true;
    this.lockScreen();
    if (!practice) {
      // A quick theatrical sweep into the highway; the title banner takes over on the canvas.
      mount('sweep', '<i></i><i></i>', 'sweep');
      setTimeout(() => unmount('sweep'), 640);
    }
    s.start();
  }

  private retry() {
    if (!this.current) return;
    Audio.unlock();
    this.goFullscreen();
    this.begin({ ...this.current, compiled: this.compileFor(this.current.chart) });
  }

  private endSession() {
    this.tracker.clear(performance.now());
    this.tracker.enabled = false;
    this.session?.quit();
    this.session = null;
    unmount('retry');
    unmount('pause');
    unmount('calib');
    this.unlockScreen();
    document.body.classList.remove('playing');
    this.idle();
  }

  private pauseScreen(paused: boolean) {
    if (!paused) { unmount('pause'); return; }
    const el = mount('pause', `<div class="panel">
      <div class="big">PAUSED</div>
      <p class="note">${esc(this.current?.entry.title || '')}</p>
      <div style="margin:10px 0">${settingsHtml(['speed', 'offsetMs'], this.settings)}</div>
      <div class="actions">
        <button class="btn small" data-act="quit">${ICON.exit} QUIT</button>
        <button class="btn small" data-act="retry">${ICON.retry} RETRY</button>
        <button class="btn primary" data-act="resume">RESUME ${ICON.play}</button>
      </div></div>`, 'screen pause-screen');
    bindSettings(el, () => this.settings, (p) => this.changeSettings(p));
    actions(el, {
      resume: () => {
        if (matchMedia('(orientation: portrait)').matches) { toast('Turn the phone sideways first.'); return; }
        this.goFullscreen();
        this.session?.resume();
      },
      retry: () => this.retry(),
      quit: () => { const practice = !!this.calib; this.endSession(); this.calib = null; if (practice) this.options(); else this.select(); },
    });
  }

  private lifeOut() {
    const el = mount('retry', `<button class="btn primary small">LIFE OUT · RETRY ↻</button>`, 'retry-chip');
    el.addEventListener('click', () => this.retry());
  }

  private async lockScreen() {
    try {
      if ('wakeLock' in navigator && !this.wake) {
        this.wake = await navigator.wakeLock.request('screen');
        this.wake.addEventListener('release', () => { this.wake = null; });
      }
    } catch { /* not allowed: the screen may dim */ }
  }

  private unlockScreen() {
    if (this.wake) { this.wake.release().catch(() => {}); this.wake = null; }
  }

  // ---- results ----

  private results(r: RunResult) {
    const cur = this.current!;
    this.endSession();
    const key = chartKey(cur.entry.key, cur.diff);
    const prev = this.store.bestFor(key);
    const rec = r.lifeOut ? null : this.store.recordRun(key, { score: r.score, grade: r.grade, accuracy: r.accuracy, maxCombo: r.maxCombo, fullCombo: r.fullCombo, allPerfect: r.allPerfect });
    const gc: Record<string, string> = { S: '#ffd23a', A: '#ff4fb8', B: '#2bd9ff', C: '#5cffc4', D: '#9aa0b8' };
    const badges = [
      r.allPerfect ? '<span class="badge ap">ALL PERFECT</span>' : r.fullCombo ? '<span class="badge fc">FULL COMBO</span>' : '',
      rec?.improved && prev ? '<span class="badge new">NEW BEST</span>' : '',
      r.lifeOut ? '<span class="badge out">LIFE OUT</span>' : '',
    ].join('');
    const total = Math.max(1, (['perfect', 'great', 'good', 'bad', 'miss'] as const).reduce((a, k) => a + r.counts[k], 0));
    const fl = Math.max(1, r.fast + r.late);
    const list = this.list();
    const at = list.findIndex((x) => x.key === cur.entry.key);
    const next = at >= 0 ? list[at + 1] : undefined;
    const color = r.lifeOut ? '#9aa0b8' : gc[r.grade];
    const el = mount('results', `
      <div class="res-left">
        <div class="res-title">${esc(cur.entry.title)} · ${DIFFICULTY_LABEL[cur.diff]} ${cur.chart.level}</div>
        <div class="grade-wrap"><div class="grade">${r.lifeOut ? '–' : esc(r.grade)}</div></div>
        <div class="res-score">${fmtScore(r.score)}</div>
        <div class="res-acc">ACCURACY ${r.accuracy.toFixed(2)}%${prev && !rec?.improved ? ` · BEST ${fmtScore(prev.score)}` : ''}</div>
        <div class="badges">${badges}</div>
      </div>
      <div class="res-right">
        <div class="counts">
          ${(['perfect', 'great', 'good', 'bad', 'miss'] as const).map((k) => `<div class="jrow ${k}"><span class="k">${k.toUpperCase()}</span><span class="bar"><i style="--w:${((r.counts[k] / total) * 100).toFixed(1)}%"></i></span><span class="v">${r.counts[k]}</span></div>`).join('')}
          <div class="jrow combo"><span class="k">MAX COMBO</span><span></span><span class="v">${r.maxCombo}</span></div>
        </div>
        <div class="fl"><span class="fast">FAST ${r.fast}</span><span class="split"><i class="f" style="flex:${r.fast / fl}"></i><i class="l" style="flex:${r.late / fl}"></i></span><span class="late">LATE ${r.late}</span>${this.timingHint(r)}</div>
        <div class="world-line" id="world-line">${r.lifeOut ? 'Life ran out: this run isn\'t saved. Retry!' : ''}</div>
        <div class="res-actions">
          <button class="btn primary" data-act="retry">${ICON.retry} RETRY</button>
          ${next ? `<button class="btn" data-act="next">NEXT ${ICON.next}</button>` : ''}
          <button class="btn" data-act="songs">${ICON.list} SONGS</button>
          <button class="btn small icon" data-act="board" aria-label="Leaderboard">${ICON.trophy}</button>
        </div>
      </div>`, 'screen results');
    el.style.setProperty('--gc', color);
    this.buildUp(el, r);
    actions(el, {
      retry: () => this.retry(),
      next: () => { if (next) { this.selKey = next.key; this.remember(); this.ui('uiPick'); this.playSelected(); } },
      songs: () => { this.ui('uiBack'); this.select(); },
      board: () => { this.selKey = cur.entry.key; this.diff = cur.diff; this.board(); },
      tag: () => this.nameTag(() => this.post(cur, r)),
    });
    if (!r.lifeOut && rec?.improved) this.post(cur, r);
  }

  /**
   * The results build up: the score, accuracy and judgement counts count up, then the grade stamps
   * down and the badges pop. A tap anywhere (not a button) skips to the end. Adds .done when finished.
   */
  private buildUp(el: HTMLElement, r: RunResult) {
    const score = $('.res-score', el), acc = $('.res-acc', el);
    const vals = $$('.counts .v', el);
    const finals = vals.map((v) => v.textContent || '');
    const accText = acc.textContent || '';
    const scoreText = score.textContent || '';
    const nums = finals.map((f) => parseInt(f, 10) || 0);
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dur = 1.1;
    const t0 = performance.now();
    let raf = 0;
    const finish = () => {
      cancelAnimationFrame(raf);
      score.textContent = scoreText;
      acc.textContent = accText;
      vals.forEach((v, i) => { v.textContent = finals[i]; });
      el.classList.add('stamped');
      if (!r.lifeOut && (r.allPerfect || r.grade === 'S')) el.classList.add('shake');
      if (!r.lifeOut) Audio.play(r.allPerfect || r.fullCombo ? 'critical' : 'tap');
      setTimeout(() => el.classList.add('done'), 450);
    };
    const step = () => {
      const k = Math.min(1, (performance.now() - t0) / 1000 / dur);
      const e = 1 - Math.pow(1 - k, 3);
      score.textContent = fmtScore(Math.round(r.score * e));
      acc.textContent = accText.replace(/[\d.]+%/, (r.accuracy * e).toFixed(2) + '%');
      vals.forEach((v, i) => { v.textContent = String(Math.round(nums[i] * Math.min(1, e * 1.25))); });
      if (k < 1) raf = requestAnimationFrame(step);
      else finish();
    };
    if (reduce) { finish(); return; }
    raf = requestAnimationFrame(step);
    el.addEventListener('pointerdown', (e) => {
      if (!(e.target as HTMLElement).closest('button') && !el.classList.contains('stamped')) finish();
    });
  }

  private timingHint(r: RunResult): string {
    const n = r.fast + r.late;
    if (n < 12) return '';
    const lean = (r.late - r.fast) / n;
    if (Math.abs(lean) < 0.45) return '';
    return `<span class="note">${lean > 0 ? 'Mostly late:' : 'Mostly early:'} try offset ${lean > 0 ? 'up' : 'down'} a little</span>`;
  }

  private post(cur: NonNullable<App['current']>, r: RunResult) {
    const line = $('#world-line');
    if (!World.available()) return;
    if (!this.store.data.initials) {
      if (line) line.innerHTML = 'Post to the world board? <button class="btn small" data-act="tag">SET NAME TAG</button>';
      return;
    }
    const board = World.boardId(cur.entry.key, cur.diff, cur.chart);
    const pending = {
      board,
      meta: { title: cur.entry.title, songKey: cur.entry.key, difficulty: cur.diff, notes: r.objects, bpm: cur.chart.bpmEvents[0].bpm, duration: cur.music.duration, kind: cur.entry.kind },
      entry: {
        initials: this.store.data.initials, score: r.score, grade: r.grade, accuracy: +r.accuracy.toFixed(2), maxCombo: r.maxCombo,
        fullCombo: r.fullCombo, stars: r.allPerfect ? 2 : r.fullCombo ? 1 : 0, date: new Date().toISOString().slice(0, 10), ver: VERSION,
      },
    };
    if (line) line.textContent = 'Posting to the world board…';
    World.submit({ ...pending, meta: pending.meta as World.BoardMeta, profileId: this.store.data.profileId })
      .then((res) => { if (line) line.textContent = res.improved ? `World rank #${res.rank} on this chart!` : `Your world best here is ${fmtScore(res.best)} (#${res.rank}).`; })
      .catch(() => {
        this.store.data.pending.push(pending);
        this.store.data.pending = this.store.data.pending.slice(-20);
        this.store.save();
        if (line) line.textContent = 'Offline: this score will post when you\'re back online.';
      });
  }

  flushPending(): void {
    if (!World.available() || !this.store.data.initials || !this.store.data.pending.length) return;
    const list = this.store.data.pending.splice(0);
    this.store.save();
    for (const p of list) {
      World.submit({ board: p.board, meta: p.meta as unknown as World.BoardMeta, entry: { ...p.entry, initials: this.store.data.initials }, profileId: this.store.data.profileId })
        .catch(() => { this.store.data.pending.push(p); this.store.save(); });
    }
  }

  // ---- calibration ----

  /** Tap along with clicks: every tap is judged, and the average says how far off the offset is. */
  async calibrate(again = false): Promise<void> {
    if (!again) { this.stopPreview(); this.calib = { deltas: [] }; }
    if (!this.calib) this.calib = { deltas: [] };
    Audio.unlock();
    const bpm = 100;
    const beats = 40;
    const music = await Audio.clickTrack(bpm, beats + 4, 1.0);
    const chart: ChartFile = {
      format: FORMAT, song: 'calibration', difficulty: 'easy', level: 1, offset: 1.0,
      bpmEvents: [{ beat: 0, bpm }],
      notes: Array.from({ length: beats }, (_, i) => ({ type: 'tap' as const, beat: i + 4, lane: 3, width: 6 })),
    };
    const entry: SongEntry = { key: 'calibration', kind: 'tutorial', id: 'calibration', title: 'Calibration', subtitle: '', theme: 'tutorial', bpm, duration: 0, levels: {} };
    const update = () => this.calibHud();
    this.begin({ entry, diff: 'easy', chart, compiled: compile(chart), music }, true, (e) => {
      if (e.obj.kind === 'tap' && e.result !== 'miss' && this.calib) { this.calib.deltas.push(e.delta * 1000); if (this.calib.deltas.length > 16) this.calib.deltas.shift(); update(); }
    });
    this.calibHud();
  }

  private calibSuggestion(): number | null {
    const d = this.calib?.deltas || [];
    if (d.length < 6) return null;
    const sorted = [...d].sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)];
    return Math.max(-200, Math.min(200, Math.round(this.settings.offsetMs + median)));
  }

  private calibHud() {
    const d = this.calib?.deltas || [];
    const sugg = this.calibSuggestion();
    const avg = d.length ? d.reduce((a, b) => a + b, 0) / d.length : 0;
    const top = mount('calib', `<div class="calib-top panel" style="padding:10px 14px">
        <h3 style="margin:0 0 4px">TIMING CHECK</h3>
        <p class="note">Tap anywhere on the highway with each click. Notes should land on the line exactly as you hear the click.</p>
      </div>
      <div class="calib-hud">
        <div class="readout">${d.length < 6 ? `TAPS ${d.length}/6…` : `YOU HIT ${Math.abs(Math.round(avg))} ms ${avg > 0 ? 'LATE' : 'EARLY'}`}</div>
        <div class="readout">OFFSET ${fmtMs(this.settings.offsetMs)}</div>
        <button class="btn small icon" data-act="minus">−5</button>
        <button class="btn small icon" data-act="plus">+5</button>
        ${sugg != null && Math.abs(sugg - this.settings.offsetMs) >= 3 ? `<button class="btn small gold" data-act="apply">USE ${fmtMs(sugg)}</button>` : ''}
        <button class="btn small primary" data-act="done">DONE</button>
      </div>`, 'calib-layer');
    actions(top, {
      minus: () => { this.changeSettings({ offsetMs: this.settings.offsetMs - 5 }); this.calib!.deltas = []; this.calibHud(); },
      plus: () => { this.changeSettings({ offsetMs: this.settings.offsetMs + 5 }); this.calib!.deltas = []; this.calibHud(); },
      apply: () => {
        const s = this.calibSuggestion();
        if (s != null) { this.changeSettings({ offsetMs: s }); this.calib!.deltas = []; this.store.data.calibrated = true; this.store.save(); toast('Offset set to ' + fmtMs(s)); }
        this.calibHud();
      },
      done: () => { this.store.data.calibrated = true; this.store.save(); this.calib = null; unmount('calib'); this.endSession(); this.options(); },
    });
  }
}
