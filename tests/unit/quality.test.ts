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
    const pack = JSON.parse(readFileSync(new URL(song.id + '.json', dir), 'utf8')) as SongCharts;
    for (const d of DIFFICULTIES) {
      for (const p of problems(measure({ chart: pack.charts[d] as ChartFile, sounds, sections }), d)) broken.push(`${song.id} ${d}: ${p}`);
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
