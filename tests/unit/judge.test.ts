import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compile, holdSpan as holdSpanOf } from '../../src/chart/compile.ts';
import { Judge, classify, classifyRelease, comboBonus, gradeFor, maxScore, WINDOWS, LIFE, RELEASE_WINDOWS, flickDirOk } from '../../src/game/judge.ts';
import { chart, finger } from './helpers.ts';

// beat b is at 1 + b/2 seconds.
const at = (beat: number) => 1 + beat / 2;

test('timing windows', () => {
  assert.equal(classify(0.04, false), 'perfect');
  assert.equal(classify(-0.045, false), 'great');
  assert.equal(classify(-0.045, true), 'perfect', 'criticals have a wider PERFECT');
  assert.equal(classify(0.09, false), 'good');
  assert.equal(classify(0.12, false), 'bad');
  assert.equal(classify(0.13, false), 'miss');
});

test('combo bonus: +1% per 100, capped at 10%', () => {
  assert.equal(comboBonus(99), 0);
  assert.equal(comboBonus(250), 0.02);
  assert.equal(comboBonus(5000), 0.1);
});

test('taps: nearest note in time, padding, FAST/LATE, combo break on GOOD', () => {
  const j = new Judge(compile(chart([
    { type: 'tap', beat: 0, lane: 0, width: 2 },
    { type: 'tap', beat: 1, lane: 4, width: 2 },
    { type: 'tap', beat: 2, lane: 8, width: 2 },
  ])));
  assert.ok(j.tap(finger(1, 2.5), at(0) + 0.01), 'half a sublane outside still hits');
  assert.equal(j.c.objs[0].result, 'perfect');
  assert.equal(j.tap(finger(2, 0.5), at(1)), null, 'wrong place');
  j.tap(finger(3, 5), at(1) - 0.06);
  assert.equal(j.c.objs[1].result, 'great');
  assert.equal(j.stats.fast, 1);
  assert.equal(j.stats.combo, 2);
  j.tap(finger(4, 9), at(2) + 0.1);
  assert.equal(j.c.objs[2].result, 'good');
  assert.equal(j.stats.late, 1);
  assert.equal(j.stats.combo, 0);
  assert.equal(j.stats.fullCombo, false);
});

test('chords take two thumbs at once', () => {
  const j = new Judge(compile(chart([
    { type: 'tap', beat: 0, lane: 0, width: 3 },
    { type: 'tap', beat: 0, lane: 9, width: 3 },
  ])));
  j.tap(finger(1, 1), at(0));
  j.tap(finger(2, 10), at(0) + 0.005);
  assert.deepEqual(j.c.objs.map((o) => o.result), ['perfect', 'perfect']);
  assert.ok(j.stats.allPerfect);
});

test('misses cost life; life-out freezes the score but play goes on', () => {
  const notes = Array.from({ length: 14 }, (_, i) => ({ type: 'tap' as const, beat: i, lane: 0, width: 2 }));
  const j = new Judge(compile(chart(notes)));
  let out = 0;
  j.onLifeOut = () => out++;
  j.update(at(12) + 0.2, []);
  assert.equal(j.stats.counts.miss, 13);
  assert.equal(j.stats.life, 0);
  assert.equal(out, 1);
  assert.ok(j.stats.lifeOut);
  j.tap(finger(1, 1), at(13));
  assert.equal(j.c.objs[13].result, 'perfect', 'still judged');
  assert.equal(j.stats.score, 0, 'score frozen');
  assert.equal(LIFE.start - 12 * LIFE.miss, 40);
});

test('flicks: any direction for up, direction matters for left/right', () => {
  const j = new Judge(compile(chart([
    { type: 'flick', beat: 0, lane: 4, width: 4, dir: 'up' },
    { type: 'flick', beat: 1, lane: 4, width: 4, dir: 'left' },
    { type: 'flick', beat: 2, lane: 4, width: 4, dir: 'right' },
  ])));
  const [a, b, c] = j.c.objs;
  assert.equal(j.tap(finger(1, 6), at(0)), a, 'armed, not judged yet');
  assert.equal(a.result, null);
  j.flick(finger(1, 6), at(0) + 0.05, 0.3, 0.1);
  assert.equal(a.result, 'perfect', 'timed from the touch, any direction');
  j.tap(finger(2, 6), at(1));
  j.flick(finger(2, 6), at(1) + 0.03, -1, 0);
  assert.equal(b.result, 'perfect');
  j.tap(finger(3, 6), at(2));
  j.flick(finger(3, 6), at(2) + 0.03, -1, 0);
  assert.equal(c.result, 'great', 'wrong way caps at GREAT');
  assert.ok(c.wrongDir);
});

test('good hits heal, so a longer song gives more room for mistakes', () => {
  // One miss, then perfect play: the gauge climbs back, never past full.
  const notes = Array.from({ length: 50 }, (_, i) => ({ type: 'tap' as const, beat: i / 2, lane: 0, width: 2 }));
  const j = new Judge(compile(chart(notes)));
  j.update(at(0) + 0.2, []);
  assert.equal(j.stats.life, LIFE.start - LIFE.miss);
  for (let i = 1; i < 30; i++) j.tap(finger(i, 1), at(i / 2));
  assert.equal(j.stats.life, LIFE.start - LIFE.miss + 29 * LIFE.healPerfect);
  for (let i = 30; i < 50; i++) j.tap(finger(i, 1), at(i / 2));
  assert.equal(j.stats.life, LIFE.max, 'capped at full');
  // Survivable misses spread evenly through perfect play, short vs long chart.
  const survives = (n: number, m: number) => {
    let life = LIFE.start;
    for (let i = 0; i < n; i++) {
      if (Math.floor(((i + 1) * m) / n) > Math.floor((i * m) / n)) life -= LIFE.miss;
      else life = Math.min(LIFE.max, life + LIFE.healPerfect);
      if (life <= 0) return false;
    }
    return true;
  };
  const most = (n: number) => { let m = 0; while (survives(n, m + 1)) m++; return m; };
  const short = most(300), long = most(1800);
  assert.ok(short >= 15 && short <= 25, `2-minute chart: ${short}`);
  assert.ok(long >= 45 && long <= 65, `10-minute chart: ${long}`);
});

test('diagonal flicks: within the cone and leaning the arrow\'s way', () => {
  // Screen y points down: -vy is up.
  const deg = (a: number) => [Math.sin((a * Math.PI) / 180), -Math.cos((a * Math.PI) / 180)] as const;
  for (const a of [-40, -15, -70, -90]) assert.ok(flickDirOk('left', ...deg(a)), `left takes ${a}°`);
  for (const a of [40, 15, 70, 90]) assert.ok(flickDirOk('right', ...deg(a)), `right takes ${a}°`);
  assert.ok(!flickDirOk('left', ...deg(0)), 'straight up is not a diagonal');
  assert.ok(!flickDirOk('left', ...deg(30)), 'the other side');
  assert.ok(!flickDirOk('right', ...deg(-30)));
  assert.ok(!flickDirOk('left', ...deg(-135)), 'down and left');
  for (const a of [0, 60, -90, 180]) assert.ok(flickDirOk('up', ...deg(a)), 'up takes anything');
});

test('sliding into a flick with a finger already down', () => {
  const j = new Judge(compile(chart([{ type: 'flick', beat: 0, lane: 4, width: 4, dir: 'up' }])));
  j.flick(finger(1, 5), at(0) - 0.02, 0, -1);
  assert.equal(j.c.objs[0].result, 'perfect');
});

test('holds: ticks while covered, no punishing release, and flick ends', () => {
  const j = new Judge(compile(chart([
    { type: 'hold', waypoints: [{ beat: 0, lane: 0, width: 3 }, { beat: 4, lane: 6, width: 3 }], end: 'flick', endDir: 'up' },
  ])));
  const f = finger(1, 1.5);
  j.tap(f, at(0));
  const h = j.c.holds[0];
  assert.equal(h.pointer, 1);
  // Follow the ribbon.
  for (let t = at(0); t <= at(4) - 0.02; t += 1 / 60) {
    j.update(t, [{ ...f, lane: 1.5 + 6 * (t - at(0)) / (at(4) - at(0)) }]);
  }
  const ticks = j.c.objs.filter((o) => o.kind === 'holdTick');
  assert.ok(ticks.length >= 3);
  assert.ok(ticks.every((o) => o.result === 'perfect'));
  j.flick({ ...f, lane: 7.5 }, at(4) + 0.01, 0, -1);
  assert.equal(h.end.result, 'perfect');
  assert.ok(j.done);
  assert.ok(j.stats.allPerfect);
});

test('a hold released early only loses what is left', () => {
  const j = new Judge(compile(chart([
    { type: 'hold', waypoints: [{ beat: 0, lane: 0, width: 4 }, { beat: 4, lane: 0, width: 4 }] },
  ])));
  const f = finger(1, 2);
  j.tap(f, at(0));
  for (let t = at(0); t < at(2); t += 1 / 60) j.update(t, [f]);
  j.release(f, false);
  for (let t = at(2); t < at(4) + 0.3; t += 1 / 60) j.update(t, []);
  const ticks = j.c.objs.filter((o) => o.kind === 'holdTick');
  assert.ok(ticks.some((o) => o.result === 'perfect') && ticks.some((o) => o.result === 'miss'));
  assert.equal(j.c.holds[0].end.result, 'miss');
});

test('a cancelled finger keeps its hold through the hand-over', () => {
  const j = new Judge(compile(chart([
    { type: 'hold', waypoints: [{ beat: 0, lane: 0, width: 4 }, { beat: 2, lane: 0, width: 4 }] },
  ])));
  j.tap(finger(1, 2), at(0));
  j.update(at(0.5), [finger(1, 2)]);
  j.release(finger(1, 2), true);
  j.handOver(1, 2);
  for (let t = at(0.5); t < at(2) + 0.1; t += 1 / 60) j.update(t, [finger(2, 2)]);
  assert.equal(j.c.holds[0].end.result, 'perfect');
});

test('timed releases: let go on the end, judged on a 1.5× window', () => {
  assert.equal(classifyRelease(0.06), 'perfect');
  assert.equal(classifyRelease(-0.1), 'great');
  assert.equal(classifyRelease(0.15), 'good');
  assert.equal(classifyRelease(-0.18), 'bad');
  assert.equal(classifyRelease(0.2), 'miss');
  assert.ok(Math.abs(RELEASE_WINDOWS.bad - WINDOWS.bad * 1.5) < 1e-9);
  /** Hold beat 0–2 (timed end at 2 s), let go `off` seconds from the end (or never, with null). */
  const play = (off: number | null) => {
    const j = new Judge(compile(chart([{ type: 'hold', waypoints: [{ beat: 0, lane: 0, width: 4 }, { beat: 2, lane: 0, width: 4 }], end: 'timed' }])));
    const f = finger(1, 2);
    j.tap(f, at(0));
    const lift = off == null ? Infinity : at(2) + off;
    let t = at(0);
    for (; t < Math.min(lift, at(2) + 0.4); t += 1 / 60) j.update(t, [f]);
    if (off != null) j.release(f, false, lift);
    for (; t < at(2) + 0.4; t += 1 / 60) j.update(t, []);
    return j.c.holds[0].end;
  };
  assert.equal(play(0.02).result, 'perfect');
  assert.equal(play(-0.03).result, 'perfect');
  const early = play(-0.1);
  assert.equal(early.result, 'great');
  assert.ok(early.delta < 0, 'early shows FAST');
  assert.equal(play(0.14).result, 'good');
  assert.equal(play(-0.3).result, 'miss', 'let go well before the end');
  const held = play(null);
  assert.equal(held.result, 'bad', 'still holding long after the end');
  assert.ok(held.delta > 0);
});

test("let-go-whenever ends don't care when you lift after the end", () => {
  for (const extra of [0.01, 0.3, 2]) {
    const j = new Judge(compile(chart([{ type: 'hold', waypoints: [{ beat: 0, lane: 0, width: 4 }, { beat: 2, lane: 0, width: 4 }] }])));
    const f = finger(1, 2);
    j.tap(f, at(0));
    let t = at(0);
    for (; t < at(2) + extra; t += 1 / 60) j.update(t, [f]);
    j.release(f, false, t);
    j.update(t + 0.05, []);
    assert.equal(j.c.holds[0].end.result, 'perfect', `lift ${extra}s after`);
  }
});

test('crossing holds: each thumb carries on with the ribbon on its side', () => {
  // Two ribbons swap sides over two beats; the left thumb stays left, the right thumb right.
  const j = new Judge(compile(chart([
    { type: 'hold', waypoints: [{ beat: 0, lane: 2, width: 2, ease: 'inOut' }, { beat: 2, lane: 8, width: 2 }], end: 'timed' },
    { type: 'hold', waypoints: [{ beat: 0, lane: 8, width: 2, ease: 'inOut' }, { beat: 2, lane: 2, width: 2 }] },
  ])));
  const L = finger(1, 3), R = finger(2, 9);
  j.tap(L, at(0));
  j.tap(R, at(0));
  const span = { lane: 0, width: 0 };
  for (let t = at(0); t < at(2) + 0.01; t += 1 / 60) {
    // Each thumb follows whichever ribbon is on its side right now.
    const [a, b] = j.c.holds.map((h) => { holdSpanOf(h, t, span); return span.lane + span.width / 2; });
    j.update(t, [{ ...L, lane: Math.min(a, b) }, { ...R, lane: Math.max(a, b) }]);
  }
  j.release({ ...R, lane: 3 }, false, at(2) + 0.01);
  j.release({ ...L, lane: 9 }, false, at(2) + 0.01);
  for (let t = at(2) + 0.02; t < at(2) + 0.4; t += 1 / 60) j.update(t, []);
  assert.ok(j.c.objs.every((o) => o.result === 'perfect'), j.c.objs.map((o) => o.kind + ':' + o.result).join(' '));
});

test('hand-off: the other thumb takes the ribbon over in the middle', () => {
  const j = new Judge(compile(chart([
    { type: 'hold', waypoints: [{ beat: 0, lane: 1, width: 2, ease: 'inOut' }, { beat: 1, lane: 5, width: 2, ease: 'inOut', tick: true }, { beat: 2, lane: 9, width: 2 }], end: 'timed' },
  ])));
  const span = { lane: 0, width: 0 };
  const A = finger(1, 2), B = finger(2, 10);
  j.tap(A, at(0));
  let t = at(0);
  for (; t < at(1); t += 1 / 60) { holdSpanOf(j.c.holds[0], t, span); j.update(t, [{ ...A, lane: span.lane + 1 }]); }
  // B lands on the ribbon, then A lets go: the hold carries on.
  holdSpanOf(j.c.holds[0], t, span);
  j.update(t, [{ ...A, lane: span.lane + 1 }, { ...B, lane: span.lane + 1 }]);
  j.release({ ...A, lane: span.lane + 1 }, false, t);
  for (; t < at(2) + 0.02; t += 1 / 60) { holdSpanOf(j.c.holds[0], t, span); j.update(t, [{ ...B, lane: span.lane + 1 }]); }
  assert.equal(j.c.holds[0].end.result, null, 'still held: not judged yet');
  j.release({ ...B, lane: 10 }, false, at(2) + 0.02);
  j.update(at(2) + 0.05, []);
  assert.ok(j.c.objs.every((o) => o.result === 'perfect'), j.c.objs.map((o) => o.kind + ':' + o.result).join(' '));
});

test('traces: any touch is PERFECT, awarded on the beat', () => {
  const j = new Judge(compile(chart([{ type: 'trace', beat: 0, lane: 4, width: 2 }])));
  j.update(at(0) - 0.05, [finger(1, 5)]);
  assert.equal(j.c.objs[0].result, null);
  j.update(at(0), []);
  assert.equal(j.c.objs[0].result, 'perfect');
  const k = new Judge(compile(chart([{ type: 'trace', beat: 0, lane: 4, width: 2 }])));
  k.update(at(0) + WINDOWS.great + 0.01, []);
  assert.equal(k.c.objs[0].result, 'miss');
});

test('score: an all-PERFECT run earns maxScore and grade S', () => {
  const notes = Array.from({ length: 30 }, (_, i) => ({ type: 'tap' as const, beat: i, lane: (i % 5) * 2, width: 2, critical: i % 7 === 0 }));
  const c = compile(chart(notes));
  const j = new Judge(c);
  for (const o of c.objs) j.tap(finger(1, o.lane + 1), o.t);
  assert.equal(j.stats.score, maxScore(c));
  assert.equal(j.accuracy(), 100);
  assert.equal(gradeFor(j.stats.score, maxScore(c)), 'S');
});
