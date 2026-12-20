import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SongClock } from '../../src/engine/clock.ts';
import { addSample, newTrack, velocity } from '../../src/engine/input.ts';
import { makeLayout, yAt, depthAtY, laneAtX, xAt, scaleAt, travelTime } from '../../src/render/geometry.ts';

test('clock: song time follows the audio clock and stays smooth through jitter', () => {
  const src = { currentTime: 0, outputLatency: 0.02 };
  const clock = new SongClock(src);
  clock.startAt = 1;
  clock.offset = 0.01;
  let prev = -Infinity;
  for (let ms = 0; ms <= 3000; ms += 16) {
    // The audio clock advances in 10 ms steps (render quanta) behind the frame clock.
    src.currentTime = Math.floor(ms / 10) / 100 + 0.5;
    clock.sample(ms);
    const t = clock.songTime(ms);
    assert.ok(t >= prev - 0.0021, 'never jumps back');
    prev = t;
  }
  const expected = 3 + 0.5 - 0.02 - 1 - 0.01;
  assert.ok(Math.abs(prev - expected) < 0.012, `${prev} vs ${expected}`);
  assert.equal(clock.contextTimeFor(2), 3);
});

test('clock: uses getOutputTimestamp when the browser has it, and snaps after a jump', () => {
  const src = { currentTime: 0, getOutputTimestamp: () => ({ contextTime: 10, performanceTime: 5000 }) };
  const clock = new SongClock(src);
  clock.sample(5000);
  assert.ok(Math.abs(clock.heard(6000) - 11) < 1e-9);
  src.getOutputTimestamp = () => ({ contextTime: 20, performanceTime: 6000 });
  clock.sample(6000);
  assert.ok(Math.abs(clock.heard(6000) - 20) < 1e-9);
});

test('flick detector: fires on a fast stroke, once, and re-arms after it ends', () => {
  const cfg = { minSpeed: 0.6, minDistance: 16 };
  const tr = newTrack(1, 100, 300, 0);
  const fl = [];
  for (let i = 1; i <= 8; i++) { const f = addSample(tr, 100, 300 - i * 12, i * 8, cfg); if (f) fl.push(f); }
  assert.equal(fl.length, 1, 'one flick per stroke');
  assert.ok(fl[0].vy < 0);
  assert.ok(Math.abs(fl[0].angle - Math.PI / 2) < 0.2, 'upward');
  // Stop, then flick left.
  for (let i = 0; i < 10; i++) addSample(tr, 100, 204, 80 + i * 16, cfg);
  let left = null;
  for (let i = 1; i <= 6; i++) left = left || addSample(tr, 100 - i * 14, 204, 240 + i * 8, cfg);
  assert.ok(left && left.vx < 0);
});

test('flick detector: a slow drag is not a flick', () => {
  const cfg = { minSpeed: 0.6, minDistance: 16 };
  const tr = newTrack(1, 0, 0, 0);
  for (let i = 1; i <= 40; i++) assert.equal(addSample(tr, i * 3, 0, i * 16, cfg), null);
  assert.ok(velocity(tr).speed < 0.3);
});

test('geometry: the judgement line, far end and lanes line up', () => {
  const L = makeLayout(844, 390, 2, { l: 47, r: 47, t: 0, b: 21 });
  assert.ok(Math.abs(yAt(L, 0) - L.yJ) < 1e-9);
  assert.ok(Math.abs(yAt(L, 1) - L.yF) < 1e-9);
  for (const y of [L.yF + 10, 200, L.yJ - 1, L.yJ + 30]) assert.ok(Math.abs(yAt(L, depthAtY(L, y)) - y) < 1e-6);
  assert.ok(Math.abs(laneAtX(L, xAt(L, 7.5, 1)) - 7.5) < 1e-9);
  assert.ok(L.cx === 422, 'centred between the insets');
  assert.ok(L.yJ < 390 - 21, 'above the home indicator');
  // Clear of Android's edge swipes (home / switch apps at the bottom, back at the sides), also in
  // full screen where there are no insets.
  for (const [w, h] of [[844, 390], [915, 412], [800, 360], [1024, 768]]) {
    const F = makeLayout(w, h, 2, { l: 0, r: 0, t: 0, b: 0 });
    assert.ok(h - F.yJ >= h * 0.24 - 1e-9, `${w}x${h}: line ${Math.round(h - F.yJ)} px above the bottom edge`);
    assert.ok(xAt(F, 0, 1) >= 48 - 1e-9 && w - xAt(F, 12, 1) >= 48 - 1e-9, `${w}x${h}: highway clear of the sides`);
  }
  assert.ok(scaleAt(L, -1) > 0 && Number.isFinite(scaleAt(L, -1)), 'below the line stays sane');
});

test('note speed: 1.0 is slow, 12.0 is fast, monotonic', () => {
  let prev = Infinity;
  for (let s = 1; s <= 12; s += 0.1) { const t = travelTime(s); assert.ok(t < prev); prev = t; }
  assert.ok(travelTime(1) > 3.5 && travelTime(12) < 0.4);
});
