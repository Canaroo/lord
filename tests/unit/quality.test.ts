import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { measure, problems } from '../../src/chart/quality.ts';
import { DIFFICULTIES, type ChartFile, type ChartNote, type SongCharts } from '../../src/chart/schema.ts';
import { generate } from '../../src/chart/generate.ts';
import { SongPack } from '../../src/songs/pack.js';
import { packSections } from '../../src/songs/sections.ts';
import { chart } from './helpers.ts';

const dir = new URL('../../public/charts/', import.meta.url);

test('every committed pack chart passes every feedback rule (docs/FEEDBACK.md)', () => {
  const broken: string[] = [];
  for (const song of SongPack.SONGS) {
    const built = SongPack.build(song);
    const sounds = built.events.map((e) => ({ t: e.t, inst: e.inst, midi: e.midi }));
    const sections = packSections(song);
    const onsets = SongPack.toAnalysis(built).onsets;
    const pack = JSON.parse(readFileSync(new URL(song.id + '.json', dir), 'utf8')) as SongCharts;
    for (const d of DIFFICULTIES) {
      for (const p of problems(measure({ chart: pack.charts[d] as ChartFile, sounds, sections, onsets }), d)) broken.push(`${song.id} ${d}: ${p}`);
    }
  }
  assert.deepEqual(broken, []);
});

test('the rules catch a middle-heavy, stacked, trace-spammed chart', () => {
  const notes: ChartNote[] = [];
  for (let b = 0; b < 64; b++) notes.push({ type: b % 8 < 4 ? 'tap' : 'trace', beat: b, lane: 5, width: 2 });
  const p = problems(measure({ chart: chart(notes) }), 'normal');
  assert.ok(p.some((x) => x.startsWith('R3 notes in the centre')), 'centre');
  assert.ok(p.some((x) => x.includes('two-bar stretches')), 'centre stretch');
  assert.ok(p.some((x) => x.startsWith('R3 one side')), 'sides');
  assert.ok(p.some((x) => x.startsWith('R4')), 'stacking');
  assert.ok(p.some((x) => x.startsWith('R5 traces on normal')), 'traces on Normal');
  const q = measure({ chart: chart(notes) });
  assert.ok(q.maxRunsPerSection > 1);
});

test('the rhythm rules: hats alone and changing rhythms on repeated music are caught', () => {
  // Four identical bars of music: kick on beats, hats on 8ths.
  const sounds = [];
  for (let b = 0; b < 16; b += 0.5) sounds.push({ t: 1 + b * 0.5, inst: b % 1 === 0 ? 'kick' : 'hat' });
  // Notes on every 8th in bar 0, only on beats in bar 2: hats alone, and bar 2 differs from bar 0.
  const notes: ChartNote[] = [];
  for (let b = 0; b < 4; b += 0.5) notes.push({ type: 'tap', beat: b, lane: (b * 2) % 2 ? 1 : 8, width: 3 });
  for (let b = 4; b < 16; b += 1) notes.push({ type: 'tap', beat: b, lane: b % 2 ? 1 : 8, width: 3 });
  const q = measure({ chart: chart(notes), sounds });
  assert.ok(q.hatOnly! > 0);
  assert.ok(q.consistency! < 1);
  const p = problems(q, 'hard');
  assert.ok(p.some((x) => x.includes('hi-hats alone')));
  assert.ok(p.some((x) => x.startsWith('R2')));
});

test('the generator charts repeated music the same way', () => {
  const song = SongPack.SONGS.find((s) => s.id === 'heros-dawn')!;
  const built = SongPack.build(song);
  const sounds = built.events.map((e) => ({ t: e.t, inst: e.inst, midi: e.midi }));
  for (const d of DIFFICULTIES) {
    const c = generate({ song: song.id, analysis: SongPack.toAnalysis(built), sections: packSections(song) }, d);
    const q = measure({ chart: c, sounds });
    assert.ok(q.consistency! >= 0.95, `${d}: ${q.consistency}`);
    assert.equal(q.hatOnly, 0);
  }
});

test('the loudness rules: skipped loud hits and notes on quiet moments are caught', () => {
  // Every beat: a loud kick on the beat, a quiet sound on the 8th after it.
  const onsets = [];
  for (let b = 0; b < 32; b += 0.5) onsets.push({ t: 1 + b * 0.5, s: b % 1 === 0 ? 1 : 0.3 });
  // Notes only on the quiet 8ths: every loud hit has room but no note.
  const notes: ChartNote[] = [];
  for (let b = 0.5; b < 32; b += 1) notes.push({ type: 'tap', beat: b, lane: b % 2 > 1 ? 1 : 8, width: 3 });
  const q = measure({ chart: chart(notes), onsets });
  assert.equal(q.loudCovered, 0);
  assert.equal(q.quietNotes, 1);
  const p = problems(q, 'normal');
  assert.ok(p.some((x) => x.startsWith('R10')));
  assert.ok(p.some((x) => x.startsWith('R11')));
  // On the beats instead: both rules pass.
  const good = notes.map((n) => ({ ...n, beat: (n as { beat: number }).beat - 0.5 })) as ChartNote[];
  const q2 = measure({ chart: chart(good), onsets });
  assert.equal(q2.loudCovered, 1);
  assert.equal(q2.quietNotes, 0);
});

test('R12: timed releases from Hard up, crossings and hand-offs from Expert up', () => {
  const cross: ChartNote[] = [
    { type: 'hold', waypoints: [{ beat: 0, lane: 2, width: 2 }, { beat: 2, lane: 8, width: 2 }], end: 'timed' },
    { type: 'hold', waypoints: [{ beat: 0, lane: 8, width: 2 }, { beat: 2, lane: 2, width: 2 }] },
    { type: 'hold', waypoints: [{ beat: 4, lane: 1, width: 2 }, { beat: 5, lane: 5, width: 2, tick: true }, { beat: 6, lane: 9, width: 2 }] },
  ];
  const q = measure({ chart: chart(cross) });
  assert.equal(q.crossings, 1);
  assert.equal(q.handoffs, 1);
  assert.equal(q.timedEnds, 1);
  assert.ok(problems(q, 'normal').some((x) => x.startsWith('R12 timed')));
  assert.ok(problems(q, 'hard').some((x) => x.startsWith('R12 crossings')));
  assert.ok(!problems(q, 'expert').some((x) => x.startsWith('R12')));
});

test('R14–R16: holds as long as their sound, timed ends where it stops, gold on big moments', () => {
  // Beat 0 (t=1): a note ringing 2 beats (1 s) that stops cleanly; a loud hit at beat 1.
  // Beat 8 (t=5): a crash. Beat 4 (t=3): an ordinary hit.
  const onsets = [
    { t: 1, s: 1, d: 1 }, { t: 1.5, s: 0.9, d: 0.1 }, { t: 3, s: 0.8, d: 0.1 },
    { t: 5, s: 1, d: 0.2, b: [0.2, 0.3, 0.4, 0.8, 1] },
  ];
  const good: ChartNote[] = [
    { type: 'hold', waypoints: [{ beat: 0, lane: 2, width: 2 }, { beat: 2, lane: 3, width: 2 }], end: 'timed' },
    { type: 'tap', beat: 1, lane: 8, width: 2 },
    { type: 'tap', beat: 4, lane: 8, width: 2 },
    { type: 'tap', beat: 8, lane: 5, width: 3, critical: true },
  ];
  const q = measure({ chart: chart(good), onsets, sections: [{ start: 0, end: 16, kind: 'verse' }] });
  assert.equal(q.holdsRing, 1);
  assert.equal(q.timedOnStop, 1);
  assert.equal(q.critOnBig, 1);
  assert.equal(q.loudUnderCross, 0);
  assert.deepEqual(problems(q, 'master').filter((x) => /^R1[456]/.test(x)), []);

  // A 4-beat hold on a 2-beat sound with its timed end long after the sound, gold on a plain
  // hit, and two crossing ribbons over the loud hit at beat 1.
  const bad: ChartNote[] = [
    { type: 'hold', waypoints: [{ beat: 0, lane: 1, width: 2 }, { beat: 4, lane: 9, width: 2 }], end: 'timed' },
    { type: 'hold', waypoints: [{ beat: 0, lane: 9, width: 2 }, { beat: 4, lane: 1, width: 2 }] },
    { type: 'tap', beat: 4, lane: 5, width: 2, critical: true },
  ];
  const q2 = measure({ chart: chart(bad), onsets, sections: [{ start: 0, end: 16, kind: 'verse' }] });
  assert.equal(q2.holdsRing, 0);
  assert.equal(q2.timedOnStop, 0);
  assert.equal(q2.critOnBig, 0);
  assert.equal(q2.loudUnderCross, 1);
  const p = problems(q2, 'master');
  for (const r of ['R14 holds', 'R14 1 crossings', 'R15', 'R16']) assert.ok(p.some((x) => x.startsWith(r)), r);
});
