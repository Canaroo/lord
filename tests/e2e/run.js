/**
 * Browser tests: a phone in landscape (844×390, touch), against the production build.
 *
 *   npm run e2e                 everything (about 5 minutes)
 *   E2E_ONLY=play npm run e2e   one section: play, sync, layout, flow, offline, import
 *
 * A bot plays with real multi-touch (Chrome DevTools Input.dispatchTouchEvent): it reads the
 * chart from the page, turns every note into finger moves, and fires them on the song's clock.
 * Screenshots land in tests/e2e/shots/.
 */
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { preview } from 'vite';
import { measure, problems } from '../../src/chart/quality.ts';
import { TempoMap } from '../../src/chart/compile.ts';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const shots = join(root, 'tests', 'e2e', 'shots');
mkdirSync(shots, { recursive: true });
const ONLY = (process.env.E2E_ONLY || '').split(',').filter(Boolean);
const PHONE = { width: 844, height: 390 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nowMs = () => Number(process.hrtime.bigint()) / 1e6;

// ---- the page ----------------------------------------------------------------------------

async function newPhone(browser, url) {
  const ctx = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 1, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/firestore|firebase|gstatic|ERR_|net::/i.test(m.text())) errors.push('console: ' + m.text()); });
  await page.goto(url);
  await page.waitForFunction(() => window.__bf && document.querySelector('[data-role="title"]'));
  const cdp = await ctx.newCDPSession(page);
  return { ctx, page, cdp, errors };
}

async function enterSelect(page) {
  await page.touchscreen.tap(420, 200);
  await page.waitForSelector('[data-role="select"]');
}

/** Pick a song and difficulty and start it; resolves when the session is running. */
async function play(page, key, diff, settings = {}) {
  await page.evaluate(({ key, diff, settings }) => {
    const app = window.__bf.app;
    app.store.setSettings(settings);
    if (key) app.selKey = key;
    if (diff) app.diff = diff;
    app.playSelected();
  }, { key, diff, settings });
  await page.waitForFunction(() => window.__bf.session && window.__bf.session.frameT > -1e9, null, { timeout: 120000 });
}

// ---- the bot -------------------------------------------------------------------------------

/**
 * Turn the running chart into finger actions {t, type: down|move|up, id, x, y}, in song seconds.
 * Built in the page, where the layout and hold paths are.
 */
function planActions(page) {
  return page.evaluate(() => {
    const bf = window.__bf, s = bf.session, L = bf.layout, c = s.judge.c;
    const X = (lane, w) => bf.xAt(L, lane + w / 2, 1);
    const yJ = L.yJ;
    const acts = [];
    let fid = 100;
    const flickMoves = (id, x, y, t, dir) => {
      const dx = dir === 'left' ? -15 : dir === 'right' ? 15 : 0, dy = dir === 'left' || dir === 'right' ? -17 : -22;
      for (let k = 1; k <= 4; k++) acts.push({ t: t + k * 0.008, type: 'move', id, x: x + dx * k, y: y + dy * k });
      acts.push({ t: t + 0.045, type: 'up', id, x: x + dx * 4, y: y + dy * 4 });
    };
    for (const o of c.objs) {
      if (o.kind === 'holdTick' || o.kind === 'holdEnd') continue;
      const id = fid++;
      const x = X(o.lane, o.width);
      if (o.kind === 'tap') {
        acts.push({ t: o.t, type: 'down', id, x, y: yJ }, { t: o.t + 0.06, type: 'up', id, x, y: yJ });
      } else if (o.kind === 'trace') {
        acts.push({ t: o.t - 0.03, type: 'down', id, x, y: yJ }, { t: o.t + 0.03, type: 'up', id, x, y: yJ });
      } else if (o.kind === 'flick') {
        acts.push({ t: o.t - 0.008, type: 'down', id, x, y: yJ });
        flickMoves(id, x, yJ, o.t - 0.004, o.dir);
      } else if (o.kind === 'holdStart') {
        const h = o.hold;
        const t0 = o.style === 'trace' ? o.t - 0.03 : o.t;
        acts.push({ t: t0, type: 'down', id, x, y: yJ });
        const span = { lane: 0, width: 0 };
        // A hand-off (one ribbon that crosses to the far side, with a tick in the middle): a second
        // finger lands on it at the middle waypoint, and the first one lets go just after.
        const side = (p) => Math.sign(p.lane + p.width / 2 - 6);
        const first = h.pts[0], end = h.pts[h.pts.length - 1];
        const mid = h.pts.length === 3 && h.pts[1].tick && side(first) === -side(end) && !c.holds.some((g) => g !== h && Math.abs(g.t0 - h.t0) < 0.002) ? h.pts[1] : null;
        let fin = id, last = x;
        for (let t = o.t + 1 / 30; t < h.t1 - 0.02; t += 1 / 30) {
          bf.holdSpan(h, t, span);
          last = X(span.lane, span.width);
          if (mid && fin === id && t >= mid.t) {
            fin = fid++;
            acts.push({ t, type: 'down', id: fin, x: last, y: yJ }, { t: t + 0.05, type: 'up', id, x: last, y: yJ });
          }
          acts.push({ t, type: 'move', id: fin, x: last, y: yJ });
        }
        bf.holdSpan(h, h.t1, span);
        last = X(span.lane, span.width);
        acts.push({ t: h.t1 - 0.02, type: 'move', id: fin, x: last, y: yJ });
        if (h.end.style === 'flick') flickMoves(fin, last, yJ, h.t1 - 0.004, h.end.dir);
        // Timed ends: let go right on the end. Others: whenever after.
        else acts.push({ t: h.t1 + (h.end.style === 'timed' ? 0.008 : 0.03), type: 'up', id: fin, x: last, y: yJ });
      }
    }
    acts.sort((a, b) => a.t - b.t || (a.type === 'up' ? -1 : 1));
    return acts;
  });
}

/** Map song time to this process's clock, from a reading in the page. */
async function syncClock(page) {
  const a = nowMs();
  const r = await page.evaluate(() => {
    const s = window.__bf.session;
    if (!s) return null;
    const p = performance.now();
    return { song: s.clock.songTime(p), paused: s.paused };
  });
  const b = nowMs();
  if (!r) return null;
  return { paused: r.paused, at: (t) => (a + b) / 2 + (t - r.song) * 1000 };
}

/**
 * Play the running session with real touches. `hooks.at(songT)` can pause things midway: return
 * a promise and the bot waits for it, then drops actions the rewind already covered.
 */
async function bot(page, cdp, hooks = {}) {
  const acts = await planActions(page);
  const active = new Map();
  let clock = await syncClock(page);
  let synced = nowMs();
  let i = 0;
  const send = async (type) => {
    const touchPoints = [...active.values()].map((p) => ({ x: p.x, y: p.y, id: p.id, radiusX: 6, radiusY: 6, force: 1 }));
    await cdp.send('Input.dispatchTouchEvent', { type: type === 'end' ? 'touchEnd' : type, touchPoints: type === 'end' ? [] : touchPoints });
  };
  while (i < acts.length) {
    if (nowMs() - synced > 400) { const c = await syncClock(page); if (!c) break; clock = c; synced = nowMs(); }
    if (hooks.at && active.size === 0 && acts[i].type === 'down') {
      const gapStart = i > 0 ? acts[i - 1].t : -1;
      const pausedAt = await hooks.at(gapStart, acts[i].t, clock);
      if (pausedAt != null) {
        hooks.at = null;
        while (i < acts.length && acts[i].t < pausedAt + 0.01) i++;
        clock = await syncClock(page); synced = nowMs();
        continue;
      }
    }
    const a = acts[i];
    const wait = clock.at(a.t) - nowMs();
    if (wait > 30) { await sleep(Math.min(wait - 20, 200)); continue; }
    while (clock.at(a.t) - nowMs() > 0.3) { /* spin the last few ms */ }
    if (a.type === 'down') { active.set(a.id, a); await send(active.size === 1 ? 'touchStart' : 'touchStart'); }
    else if (a.type === 'move') { if (active.has(a.id)) { active.set(a.id, a); await send('touchMove'); } }
    else if (active.has(a.id)) { active.delete(a.id); await send(active.size ? 'touchMove' : 'end'); }
    i++;
  }
  if (active.size) { active.clear(); await send('end'); }
}

/** Judgements so far, per object kind, plus timing stats. Survives the end of the session. */
async function tally(page) {
  return page.evaluate(() => {
    const j = window.__lastJudge || (window.__bf.session && window.__bf.session.judge);
    const by = {};
    const deltas = [];
    for (const o of j.c.objs) {
      const k = o.kind + (o.kind === 'holdEnd' ? ':' + o.style : '');
      by[k] = by[k] || { n: 0, perfect: 0, great: 0, good: 0, bad: 0, miss: 0, none: 0 };
      by[k].n++;
      by[k][o.result || 'none']++;
      if (o.result && o.result !== 'miss' && (o.kind === 'tap' || (o.kind === 'holdStart' && o.style === 'tap'))) deltas.push([o.t, o.delta]);
    }
    return { by, deltas, stats: j.stats, total: j.c.objs.length, chords: j.c.chords.map((ch) => ch.members.map((m) => m.result)) };
  });
}

const keepJudge = (page) => page.evaluate(() => { window.__lastJudge = window.__bf.session.judge; });

function summary(t) {
  return Object.entries(t.by).map(([k, v]) => `${k} ${v.n}: P${v.perfect} G${v.great} g${v.good} B${v.bad} M${v.miss}${v.none ? ' ?' + v.none : ''}`).join(' | ');
}

/** Audio clock vs the song clock: how far apart, in ms (latency-corrected). */
function audioDrift(page) {
  return page.evaluate(() => {
    const s = window.__bf.session, ctx = window.__bf.Audio.context();
    const p = performance.now();
    const ts = ctx.getOutputTimestamp ? ctx.getOutputTimestamp() : null;
    const heard = ts && ts.contextTime > 0 ? ts.contextTime + (p - ts.performanceTime) / 1000 : ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0);
    return (heard - s.clock.startAt - s.clock.offset - s.clock.songTime(p)) * 1000;
  });
}

// ---- sections ------------------------------------------------------------------------------

const sections = {};

/** Note Lab, played by the bot: every note type, chords with two thumbs, hold into flick, timed releases, crossings, a hand-off, results. */
sections.play = async ({ browser, url }) => {
  const { page, cdp, errors } = await newPhone(browser, url);
  await enterSelect(page);
  await page.screenshot({ path: join(shots, 'select.png') });
  const t0 = Date.now();
  await page.click('[data-act="play"]');
  await page.waitForFunction(() => window.__bf.session && window.__bf.session.frameT > -1e9, null, { timeout: 120000 });
  console.log(`    Note Lab ready in ${Date.now() - t0} ms`);
  await keepJudge(page);
  let shot = false;
  await bot(page, cdp, {
    at: async (from, to) => {
      if (!shot && from > 12 && to - from > 0.8) { shot = true; await page.screenshot({ path: join(shots, 'play.png') }); }
      return null;
    },
  });
  await page.waitForSelector('[data-role="results"]', { timeout: 20000 });
  await sleep(500);
  await page.screenshot({ path: join(shots, 'results-counting.png') });
  // The numbers count up, then the grade stamps down.
  await page.waitForSelector('.results.done', { timeout: 5000 });
  await page.screenshot({ path: join(shots, 'results.png') });
  const t = await tally(page);
  console.log('    ' + summary(t));
  assert.equal(t.by.tap.miss, 0, 'no missed taps');
  for (const k of ['flick', 'trace', 'holdStart', 'holdTick', 'holdEnd:flick', 'holdEnd:release', 'holdEnd:timed']) {
    assert.ok(t.by[k] && t.by[k].n > 0, `chart has ${k}`);
    assert.equal(t.by[k].miss + t.by[k].bad + t.by[k].none, 0, `${k} all hit`);
  }
  assert.ok(t.chords.length >= 3 && t.chords.every((ch) => ch.every((r) => r === 'perfect' || r === 'great')), 'chords hit with two thumbs');
  assert.ok(t.stats.fullCombo, 'full combo');
  const acc = await page.$eval('.res-acc', (e) => e.textContent);
  assert.match(acc, /ACCURACY (9[5-9]|100)\./, acc);
  assert.match(await page.$eval('.badges', (e) => e.textContent), /FULL COMBO|ALL PERFECT/);
  // Quick retry from results.
  await page.click('[data-act="retry"]');
  await page.waitForFunction(() => window.__bf.session && !window.__bf.session.paused);
  await page.evaluate(() => window.__bf.app.endSession());
  assert.deepEqual(errors, []);
  await page.context().close();
};

/** Timing stays put at slow and fast speeds and with an offset; pause/resume after a tab switch. */
sections.sync = async ({ browser, url }) => {
  const { page, cdp, errors } = await newPhone(browser, url);
  await enterSelect(page);
  for (const settings of [{ speed: 3, offsetMs: 0 }, { speed: 11.5, offsetMs: 80 }]) {
    await play(page, 'tutorial:note-lab', 'normal', settings);
    await keepJudge(page);
    const off = await page.evaluate(() => window.__bf.session.clock.offset);
    assert.equal(Math.round(off * 1000), settings.offsetMs, 'offset applied');
    const drift = [await audioDrift(page)];
    let paused = false;
    await bot(page, cdp, {
      at: async (from, to, clock) => {
        // Pause once, mid-song, in a gap between notes: as if the phone was locked.
        if (paused || settings.speed !== 11.5 || from < 20 || to - from < 0.5) return null;
        while (clock.at(from + 0.15) > nowMs()) await sleep(5);
        paused = true;
        drift.push(await audioDrift(page));
        await page.evaluate(() => {
          Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
          Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.waitForSelector('[data-role="pause"]');
        const pausedT = await page.evaluate(() => window.__bf.session.paused && window.__bf.session.pausedT);
        assert.ok(pausedT > 19, 'paused mid-song');
        await page.screenshot({ path: join(shots, 'paused.png') });
        await sleep(1500);
        const still = await page.evaluate(() => window.__bf.session.clock.songTime(performance.now()));
        await page.evaluate(() => {
          delete document.hidden; delete document.visibilityState;
          document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.click('[data-act="resume"]');
        await page.waitForFunction(() => !window.__bf.session.paused);
        void still;
        return pausedT;
      },
    });
    drift.push(await audioDrift(page).catch(() => NaN));
    await page.waitForSelector('[data-role="results"]', { timeout: 20000 });
    const t = await tally(page);
    const d = t.deltas.map(([, x]) => x * 1000);
    const mean = (a) => a.reduce((s, x) => s + x, 0) / Math.max(1, a.length);
    const first = mean(d.slice(0, Math.floor(d.length / 3))), last = mean(d.slice(-Math.floor(d.length / 3)));
    console.log(`    speed ${settings.speed} offset ${settings.offsetMs}: taps ${d.length}, mean ${mean(d).toFixed(1)} ms (start ${first.toFixed(1)}, end ${last.toFixed(1)}), audio drift ${drift.map((x) => x.toFixed(1)).join(' → ')} ms${paused ? ', paused + resumed' : ''}`);
    console.log('    ' + summary(t));
    assert.ok(Math.abs(mean(d)) < 30, 'hits land near the note');
    assert.ok(Math.abs(first - last) < 15, 'no drift from start to end');
    for (const x of drift) if (Number.isFinite(x)) assert.ok(Math.abs(x) < 25, `song clock follows the audio (${x.toFixed(1)} ms)`);
    assert.equal(t.stats.counts.miss, 0, 'nothing missed');
    if (settings.speed === 11.5) assert.ok(paused, 'the pause happened');
  }
  assert.deepEqual(errors, []);
  await page.context().close();
};

/** Safe areas, the turn-sideways overlay (which pauses), and screenshots of the screens. */
sections.layout = async ({ browser, url }) => {
  const { page, errors } = await newPhone(browser, url);
  // A notch on the left and right and a home indicator below, as on an iPhone in landscape.
  await page.addStyleTag({ content: ':root { --safe-t: 0px; --safe-r: 47px; --safe-b: 21px; --safe-l: 47px; }' });
  await page.evaluate(() => window.dispatchEvent(new Event('resize')));
  await sleep(300);
  await page.screenshot({ path: join(shots, 'title.png') });
  const L = await page.evaluate(() => window.__bf.layout);
  assert.deepEqual(L.insets, { t: 0, r: 47, b: 21, l: 47 });
  assert.equal(L.cx, 422);
  assert.ok(L.yJ <= 390 - 21 - 40, 'judgement line clear of the home indicator');
  assert.ok(L.pause.x + L.pause.r <= 844 - 47, 'pause button clear of the notch');
  assert.ok(L.cx - L.wJ / 2 >= 47, 'highway clear of the notch');
  await enterSelect(page);
  // Nothing on the select screen spills into the notch.
  const spill = await page.evaluate(() => [...document.querySelectorAll('[data-role="select"] button, [data-role="select"] .card')]
    .filter((e) => { const r = e.getBoundingClientRect(); return r.width && r.left < 47 - 1 && r.right > 0 && !e.closest('.carousel'); }).map((e) => e.className));
  assert.deepEqual(spill, [], 'buttons clear of the notch');
  await page.screenshot({ path: join(shots, 'select-notch.png') });
  // Options and the quick drawer render.
  await page.click('[data-act="drawer"]');
  await page.waitForSelector('[data-role="drawer"]');
  await page.screenshot({ path: join(shots, 'drawer.png') });
  await page.click('[data-act="close"]');
  await play(page, 'tutorial:note-lab', 'normal', { speed: 8, offsetMs: 0 });
  await sleep(6500);
  await page.screenshot({ path: join(shots, 'play-notch.png') });
  // Turn to portrait: overlay, and the song pauses.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(() => window.__bf.session.paused);
  assert.ok(await page.isVisible('#rotate'), 'turn-sideways overlay');
  await page.screenshot({ path: join(shots, 'portrait.png') });
  await page.setViewportSize(PHONE);
  await sleep(300);
  assert.ok(!(await page.isVisible('#rotate')));
  await page.click('[data-act="resume"]');
  await page.waitForFunction(() => !window.__bf.session.paused);
  const L2 = await page.evaluate(() => window.__bf.layout);
  assert.equal(L2.w, 844, 'relaid out after turning back');
  await page.evaluate(() => window.__bf.app.endSession());
  assert.deepEqual(errors, []);
  await page.context().close();
};

/** Life running out, retry, the pause button, options that stick, imports refused politely. */
sections.flow = async ({ browser, url }) => {
  const { page, cdp, errors } = await newPhone(browser, url);
  await enterSelect(page);
  // Options: speed and offset survive a reload.
  await page.evaluate(() => window.__bf.app.store.setSettings({ speed: 9.3, offsetMs: -12 }));
  await page.reload();
  await page.waitForFunction(() => window.__bf && document.querySelector('[data-role="title"]'));
  assert.deepEqual(await page.evaluate(() => [window.__bf.app.settings.speed, window.__bf.app.settings.offsetMs]), [9.3, -12]);
  await enterSelect(page);
  await page.click('[data-act="options"]');
  await page.waitForSelector('[data-role="options"]');
  await page.screenshot({ path: join(shots, 'options.png') });
  await page.evaluate(() => window.__bf.app.select());
  // Life out: play nothing until it runs out; the song carries on, a retry chip appears.
  await play(page, 'tutorial:note-lab', 'normal', { speed: 8, offsetMs: 0 });
  await page.waitForSelector('[data-role="retry"]', { timeout: 60000 });
  const s = await page.evaluate(() => ({ life: window.__bf.session.judge.stats.life, out: window.__bf.session.judge.stats.lifeOut, paused: window.__bf.session.paused }));
  assert.deepEqual(s, { life: 0, out: true, paused: false });
  await page.screenshot({ path: join(shots, 'life-out.png') });
  await page.click('[data-role="retry"] button');
  await page.waitForFunction(() => window.__bf.session && window.__bf.session.judge.stats.life === 1000 && !document.querySelector('[data-role="retry"]'));
  // The pause button, by touch.
  await sleep(2500);
  const L = await page.evaluate(() => window.__bf.layout);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: L.pause.x, y: L.pause.y, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.waitForSelector('[data-role="pause"]');
  await page.click('[data-act="quit"]');
  await page.waitForSelector('[data-role="select"]');
  assert.equal(await page.evaluate(() => window.__bf.session), null);
  // A pack song on Master loads, plays and shows its level.
  await play(page, 'pack:mountain-king', 'master', {});
  const title = await page.evaluate(() => window.__bf.session.o.label);
  assert.match(title, /^MASTER \d+$/);
  await sleep(3000);
  await page.screenshot({ path: join(shots, 'master.png') });
  await page.evaluate(() => window.__bf.app.endSession());
  assert.deepEqual(errors, []);
  await page.context().close();
};

/** Installed once, it plays offline. */
sections.offline = async ({ browser, url }) => {
  const { ctx, page, errors } = await newPhone(browser, url);
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller);
  await ctx.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => window.__bf && document.querySelector('[data-role="title"]'));
  await enterSelect(page);
  await page.waitForFunction(() => document.querySelectorAll('.card').length > 20, null, { timeout: 10000 });
  await play(page, 'pack:pixel-overture', 'easy', {});
  await page.evaluate(() => window.__bf.app.endSession());
  await ctx.setOffline(false);
  assert.deepEqual(errors, []);
  await ctx.close();
};

/**
 * Importing your own music: a pack song, rendered to a WAV file, goes through the real import
 * (file picker, decode, beat tracking, charting). The beats found must match the song's, notes
 * must land on its sounds, and every difficulty must pass the chart rules (docs/FEEDBACK.md).
 */
sections.import = async ({ browser, url }) => {
  const { page, errors } = await newPhone(browser, url);
  await enterSelect(page);
  const song = await page.evaluate(async () => {
    const { SongPack } = window.__bf;
    const built = SongPack.build(SongPack.SONGS.find((s) => s.id === 'warp-speed'));
    const buf = await SongPack.render(built);
    // A 16-bit stereo WAV, as a player's file would be.
    const n = buf.length, sr = buf.sampleRate, L = buf.getChannelData(0), R = buf.getChannelData(1);
    const out = new DataView(new ArrayBuffer(44 + n * 4));
    const str = (o, t) => { for (let i = 0; i < t.length; i++) out.setUint8(o + i, t.charCodeAt(i)); };
    str(0, 'RIFF'); out.setUint32(4, 36 + n * 4, true); str(8, 'WAVEfmt '); out.setUint32(16, 16, true);
    out.setUint16(20, 1, true); out.setUint16(22, 2, true); out.setUint32(24, sr, true); out.setUint32(28, sr * 4, true);
    out.setUint16(32, 4, true); out.setUint16(34, 16, true); str(36, 'data'); out.setUint32(40, n * 4, true);
    for (let i = 0; i < n; i++) {
      out.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true);
      out.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true);
    }
    let bin = '';
    const bytes = new Uint8Array(out.buffer);
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { wav: btoa(bin), beats: built.beats, onsets: SongPack.toAnalysis(built).onsets, sounds: built.events.map((e) => ({ t: e.t, inst: e.inst, midi: e.midi })) };
  });
  const chooser = page.waitForEvent('filechooser');
  await page.evaluate(() => window.__bf.app.pickFile());
  await (await chooser).setFiles({ name: 'Import Check.wav', mimeType: 'audio/wav', buffer: Buffer.from(song.wav, 'base64') });
  await page.waitForFunction(() => (window.__bf.app.selKey || '').startsWith('mp3:'), null, { timeout: 120000 });
  const charts = await page.evaluate(async () => (await window.__bf.chartsFor(window.__bf.app.entry())).charts);
  const lines = [];
  for (const [d, c] of Object.entries(charts)) {
    // Beats: the chart's tempo map against the song's real beats.
    const tm = new TempoMap(c.bpmEvents, c.offset);
    let near = 0;
    for (let b = 0; b < song.beats.length - 1; b++) {
      const t = tm.time(b);
      if (song.beats.some((x) => Math.abs(x - t) < 0.03)) near++;
    }
    const beatFit = near / (song.beats.length - 1);
    const q = measure({ chart: c });
    const qs = measure({ chart: c, sounds: song.sounds, onsets: song.onsets, tolerance: 0.03 });
    lines.push(`${d}: beats on the song's ${(beatFit * 100).toFixed(0)}%, notes on kick/snare/melody ${(qs.onCore * 100).toFixed(0)}%, on hats alone ${(qs.hatOnly * 100).toFixed(1)}%, loud hits with a note ${(qs.loudCovered * 100).toFixed(0)}%, notes on quiet moments ${(qs.quietNotes * 100).toFixed(0)}%, holds as long as the sound ${(qs.holdsRing * 100).toFixed(0)}%, timed ends on a stop ${(qs.timedOnStop * 100).toFixed(0)}%, gold on big moments ${(qs.critOnBig * 100).toFixed(0)}% (${qs.criticals}), crossings ${qs.crossings} (${qs.loudUnderCross} over a loud hit)`);
    console.log('    ' + lines[lines.length - 1]);
    assert.ok(beatFit > 0.95, `${d}: the chart's beats follow the song's (${(beatFit * 100).toFixed(0)}%)`);
    assert.ok(qs.onCore >= 0.75, `${d}: notes on kick, snare or melody (${(qs.onCore * 100).toFixed(0)}%)`);
    assert.ok(qs.hatOnly < 0.03, `${d}: notes on hi-hats alone (${(qs.hatOnly * 100).toFixed(1)}%)`);
    // Loudness against the composition (the analyser can't tell instruments apart, so looser than pack charts).
    assert.ok(qs.loudCovered >= 0.6, `${d}: loud hits with a note (${(qs.loudCovered * 100).toFixed(0)}%)`);
    // Holds and gold against the composition (the analyser hears a mix, so looser than R14/R16).
    assert.ok(qs.holdsRing >= 0.4, `${d}: holds as long as their sound (${(qs.holdsRing * 100).toFixed(0)}%)`);
    assert.ok(qs.critOnBig >= 0.75, `${d}: gold notes on a crash (${(qs.critOnBig * 100).toFixed(0)}%)`);
    if (d === 'easy' || d === 'normal') assert.ok(qs.quietNotes <= 0.1, `${d}: notes on quiet moments (${(qs.quietNotes * 100).toFixed(0)}%)`);
    assert.deepEqual(problems(q, d), [], `${d}: chart rules`);
  }
  assert.equal(Object.keys(charts).length, 6, 'all six difficulties charted');
  assert.deepEqual(errors, []);
  await page.context().close();
};

/**
 * Showcase screenshots at 2x, for reviewing visual changes (not run by default: E2E_ONLY=shots).
 * Song select and the quick settings sheet once settled, a Master song mid-chorus played by the
 * bot (dense notes, Fever, combo, hits), and its results.
 */
sections.shots = async ({ browser, url }) => {
  const ctx = await browser.newContext({ viewport: PHONE, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  await page.goto(url);
  await page.waitForFunction(() => window.__bf && document.querySelector('[data-role="title"]'));
  const cdp = await ctx.newCDPSession(page);
  await enterSelect(page);
  await page.waitForFunction(() => document.querySelectorAll('.card').length > 20, null, { timeout: 10000 });
  await page.evaluate(() => { const a = window.__bf.app; a.selKey = 'pack:mountain-king'; a.diff = 'master'; a.select(); });
  await sleep(1200);
  await page.screenshot({ path: join(shots, 'show-select.png') });
  await page.click('[data-act="drawer"]');
  await sleep(600);
  await page.screenshot({ path: join(shots, 'show-sheet.png') });
  await page.click('[data-act="close"]');
  await sleep(400);
  await play(page, 'pack:mountain-king', 'master', {});
  await sleep(1300);
  await page.screenshot({ path: join(shots, 'show-intro.png') });
  const fever = await page.evaluate(() => { const c = window.__bf.session.judge.c; return c.fever.length ? c.fever[0].t0 : 20; });
  const takes = (async () => {
    const clock = await syncClock(page);
    for (const [name, t] of [['show-play', 12], ['show-fever', fever + 4], ['show-fever2', fever + 9]]) {
      const wait = clock.at(t) - nowMs();
      if (wait > 0) await sleep(wait);
      await page.screenshot({ path: join(shots, name + '.png') });
    }
  })();
  const botRun = bot(page, cdp);
  await takes;
  await page.evaluate(() => { const s = window.__bf.session; s.finishT = Math.min(s.finishT, s.frameT + 0.5); });
  await botRun.catch(() => {});
  await page.waitForSelector('.results.done', { timeout: 60000 }).catch(() => {});
  await sleep(500);
  await page.screenshot({ path: join(shots, 'show-results.png') });
  await ctx.close();
};

// ---- run -------------------------------------------------------------------------------------

const server = await preview({ root, preview: { port: 4174, strictPort: false }, logLevel: 'error' });
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
let failed = 0;
for (const [name, fn] of Object.entries(sections)) {
  if (ONLY.length ? !ONLY.includes(name) : name === 'shots') continue;
  const t0 = Date.now();
  process.stdout.write(`• ${name}\n`);
  try {
    await fn({ browser, url });
    console.log(`  ✓ ${name} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}: ${e.stack || e}`);
  }
}
await browser.close();
await server.close();
console.log(failed ? `${failed} section(s) failed` : 'all passed');
process.exit(failed ? 1 : 0);
