import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { compile, TempoMap, holdSpan, ease } from '../../src/chart/compile.ts';
import { validateChart } from '../../src/chart/validate.ts';
import { DIFFICULTIES, type ChartFile, type SongCharts } from '../../src/chart/schema.ts';
import { NOTE_LAB } from '../../src/songs/tutorial.ts';
import { measure } from '../../src/chart/quality.ts';
import { buildPackCharts } from '../../src/songs/charts.ts';
import { SongPack } from '../../src/songs/pack.js';
import { chart } from './helpers.ts';

const dir = new URL('../../public/charts/', import.meta.url);

test('tempo map converts beats and seconds both ways, across tempo changes', () => {
  const m = new TempoMap([{ beat: 0, bpm: 120 }, { beat: 8, bpm: 60 }], 2);
  assert.equal(m.time(0), 2);
  assert.equal(m.time(8), 6);
  assert.equal(m.time(10), 8);
  for (const b of [0, 3.5, 8, 9.25, 20]) assert.ok(Math.abs(m.beat(m.time(b)) - b) < 1e-9);
});

test('eases run from 0 to 1', () => {
  for (const k of ['linear', 'in', 'out', 'inOut'] as const) {
    assert.equal(ease(k, 0), 0);
    assert.equal(ease(k, 1), 1);
  }
  assert.ok(ease('in', 0.5) < 0.5 && ease('out', 0.5) > 0.5);
});

test('every committed chart validates and compiles', () => {
  const files = readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'index.json');
  assert.ok(files.length >= 20, 'pack charts are built');
  for (const f of files) {
    const pack = JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as SongCharts;
    for (const d of DIFFICULTIES) {
      const c = pack.charts[d] as ChartFile;
      assert.ok(c, `${f} has ${d}`);
      assert.deepEqual(validateChart(c), [], `${f} ${d}`);
      const comp = compile(c);
      assert.ok(comp.objs.length > 0);
      // The world board's rule: score ≤ notes × 2000.
      assert.ok(comp.totalWeight * 1000 * 1.1 <= comp.objs.length * 2000);
    }
  }
});

test('difficulty climbs from Easy to Overdrive in every song', () => {
  const index = JSON.parse(readFileSync(new URL('index.json', dir), 'utf8')) as { songs: { id: string; levels: Record<string, number> }[] } | { id: string; levels: Record<string, number> }[];
  const list = Array.isArray(index) ? index : index.songs;
  for (const s of list) {
    const lv = DIFFICULTIES.map((d) => s.levels[d]);
    for (let i = 1; i < lv.length; i++) assert.ok(lv[i] > lv[i - 1], `${s.id} ${lv.join(',')}`);
    assert.ok(lv[4] > lv[0] + 10, `${s.id} spread`);
  }
});

test('Master charts use every technique; Hard and up have holds', () => {
  const files = readdirSync(dir).filter((f) => f.endsWith('.json') && f !== 'index.json');
  let all = 0;
  for (const f of files) {
    const pack = JSON.parse(readFileSync(new URL(f, dir), 'utf8')) as SongCharts;
    const types = new Set(pack.charts.master!.notes.map((n) => n.type));
    if (['tap', 'flick', 'trace', 'hold'].every((t) => types.has(t as never))) all++;
    assert.ok(pack.charts.master!.notes.some((n) => n.critical), `${f} criticals`);
    // Holds only where a sound rings (R14), so a song of short hits has few; but every one has some.
    for (const d of ['hard', 'expert', 'master'] as const) {
      assert.ok(pack.charts[d]!.notes.filter((n) => n.type === 'hold').length >= 2, `${f} ${d} holds`);
    }
    assert.ok(pack.charts.overdrive!.notes.filter((n) => n.type === 'hold').length >= 6, `${f} overdrive holds`);
  }
  assert.ok(all >= files.length * 0.8, `${all}/${files.length} Master charts use every note type`);
});

test('committed charts match the generator (run npm run build-charts after changes)', () => {
  for (const song of SongPack.SONGS) {
    const committed = readFileSync(new URL(song.id + '.json', dir), 'utf8');
    assert.equal(JSON.stringify(buildPackCharts(song)), committed, song.id);
  }
});

test('Note Lab is valid and shows every note type', () => {
  assert.deepEqual(validateChart(NOTE_LAB), []);
  const c = compile(NOTE_LAB);
  const kinds = new Set(c.objs.map((o) => o.kind));
  for (const k of ['tap', 'flick', 'trace', 'holdStart', 'holdTick', 'holdEnd']) assert.ok(kinds.has(k as never), k);
  assert.ok(c.chords.length > 0);
  assert.ok(c.objs.some((o) => o.kind === 'holdEnd' && o.style === 'flick'));
  assert.ok(c.objs.some((o) => o.kind === 'holdEnd' && o.style === 'timed'), 'a timed release');
  assert.ok(c.objs.some((o) => o.kind === 'holdEnd' && o.style === 'release'), 'a let-go-whenever end');
  const q = measure({ chart: NOTE_LAB });
  assert.ok(q.crossings >= 1 && q.handoffs >= 1, 'a crossing and a hand-off');
});

test('validator catches bad charts', () => {
  assert.ok(validateChart(chart([{ type: 'tap', beat: 1, lane: 11, width: 3 }])).length > 0, 'off the edge');
  assert.ok(validateChart(chart([{ type: 'hold', waypoints: [{ beat: 1, lane: 0, width: 2 }] }])).length > 0, 'one waypoint');
  assert.ok(validateChart(chart([], { bpmEvents: [{ beat: 2, bpm: 120 }] })).length > 0, 'no tempo at 0');
  assert.ok(validateChart(chart([{ type: 'flick', beat: 1, lane: 0, width: 2, dir: 'down' as never }])).length > 0, 'bad dir');
});

test('compile places hold ticks, chords and weights', () => {
  const c = compile(chart([
    { type: 'tap', beat: 0, lane: 0, width: 3 },
    { type: 'tap', beat: 0, lane: 8, width: 3, critical: true },
    { type: 'hold', waypoints: [{ beat: 2, lane: 0, width: 3 }, { beat: 4, lane: 6, width: 3, ease: 'inOut' }], end: 'flick', endDir: 'up' },
  ]));
  assert.equal(c.chords.length, 1);
  assert.equal(c.chords[0].members.length, 2);
  const ticks = c.objs.filter((o) => o.kind === 'holdTick');
  assert.deepEqual(ticks.map((o) => o.t), [2.25, 2.5, 2.75]);
  assert.equal(c.objs.find((o) => o.critical)!.weight, 1.5);
  assert.equal(ticks[0].weight, 0.1);
  const h = c.holds[0];
  const span = holdSpan(h, 2.5);
  assert.ok(span.lane > 0 && span.lane < 6);
  assert.equal(holdSpan(h, 3).lane, 6);
});

test('mirroring swaps sides and flick directions, and twice gives the chart back', async () => {
  const { mirrorChart } = await import('../../src/chart/mirror.ts');
  const c = NOTE_LAB;
  const m = mirrorChart(c);
  assert.equal(validateChart(m).length, 0, 'still a valid chart');
  assert.deepEqual(mirrorChart(m), c);
  const a = compile(c), b = compile(m);
  assert.equal(a.objs.length, b.objs.length);
  assert.equal(a.totalWeight, b.totalWeight, 'same score maths');
  const flipDir = (d: string | undefined) => (d === 'left' ? 'right' : d === 'right' ? 'left' : d);
  const key = (o: { t: number; kind: string; lane: number; width: number; dir?: string }, flip: boolean) =>
    [o.t.toFixed(6), o.kind, (flip ? 12 - o.lane - o.width : o.lane).toFixed(4), o.width.toFixed(4), flip ? flipDir(o.dir) : o.dir].join('|');
  assert.deepEqual(a.objs.map((o) => key(o, true)).sort(), b.objs.map((o) => key(o, false)).sort());
});
