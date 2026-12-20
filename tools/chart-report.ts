/**
 * Chart quality report: generates every pack song's charts with the current generator and
 * measures them against the feedback rules (src/chart/quality.ts, docs/FEEDBACK.md).
 *   npm run chart-report            averages per difficulty, and every chart that breaks a rule
 *   npm run chart-report -- <song>  one song's numbers per difficulty
 */
import { DIFFICULTIES, type ChartFile } from '../src/chart/schema.ts';
import { measure, problems, type Quality } from '../src/chart/quality.ts';
import { buildPackCharts } from '../src/songs/charts.ts';
import { packSections } from '../src/songs/sections.ts';
import { SongPack } from '../src/songs/pack.js';

const only = process.argv[2];
const pct = (x?: number) => (x == null ? '  -' : (x * 100).toFixed(0).padStart(3) + '%');
const sum: Record<string, Quality[]> = {};
const fails: string[] = [];
for (const song of SongPack.SONGS) {
  if (only && song.id !== only) continue;
  const built = SongPack.build(song);
  const sounds = built.events.map((e: { t: number; inst: string; midi?: number }) => ({ t: e.t, inst: e.inst, midi: e.midi }));
  const sections = packSections(song);
  const pack = buildPackCharts(song);
  for (const d of DIFFICULTIES) {
    const q = measure({ chart: pack.charts[d] as ChartFile, sounds, sections });
    (sum[d] ||= []).push(q);
    for (const p of problems(q, d)) fails.push(`${song.id.padEnd(22)} ${d.padEnd(7)} ${p}`);
  }
}
console.log('tier     notes  onCore hats  same-rhythm centre left right stacked traceRuns maxRuns/sec traceHolds/16b');
for (const d of DIFFICULTIES) {
  const qs = sum[d] || [];
  if (!qs.length) continue;
  const avg = (f: (q: Quality) => number | undefined) => qs.reduce((a, q) => a + (f(q) ?? 0), 0) / qs.length;
  const max = (f: (q: Quality) => number) => Math.max(...qs.map(f));
  console.log(`${d.padEnd(7)} ${String(Math.round(avg((q) => q.heads))).padStart(6)}  ${pct(avg((q) => q.onCore))} ${pct(avg((q) => q.hatOnly))}  ${pct(avg((q) => q.consistency))}       ${pct(avg((q) => q.centre))} ${pct(avg((q) => q.left))} ${pct(avg((q) => q.right))}  ${pct(avg((q) => q.stacked))}    ${avg((q) => q.traceRuns).toFixed(1).padStart(5)}     ${String(max((q) => q.maxRunsPerSection)).padStart(3)}        ${avg((q) => q.traceHoldsPer16Bars).toFixed(2)}`);
}
console.log(fails.length ? `\n${fails.length} rule breaks:\n` + fails.join('\n') : '\nevery chart passes every rule');
process.exitCode = fails.length ? 1 : 0;
