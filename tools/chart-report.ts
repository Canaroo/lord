/**
 * Chart quality report: generates every pack song's charts with the current generator and
 * measures them against the feedback rules (src/chart/quality.ts, docs/FEEDBACK.md).
 *   npm run chart-report            averages per difficulty, and every chart that breaks a rule
 *   npm run chart-report -- <song>  one song's numbers per difficulty
 */
import { DIFFICULTIES, type ChartFile } from '../src/chart/schema.ts';
import { measure, problems, RULES, type Quality } from '../src/chart/quality.ts';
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
  const onsets = SongPack.toAnalysis(built).onsets;
  const pack = buildPackCharts(song);
  for (const d of DIFFICULTIES) {
    const q = measure({ chart: pack.charts[d] as ChartFile, sounds, sections, onsets });
    (sum[d] ||= []).push(q);
    for (const p of problems(q, d)) fails.push(`${song.id.padEnd(22)} ${d.padEnd(9)} ${p}`);
  }
}
console.log('tier       notes  nps  peak onCore hats same-rhythm loud-hits quiet centre left right stacked traceRuns timed/free cross handoff holds-ring timed-stop gold-big');
let prevNps = 0;
for (const d of DIFFICULTIES) {
  const qs = sum[d] || [];
  if (!qs.length) continue;
  const avg = (f: (q: Quality) => number | undefined) => qs.reduce((a, q) => a + (f(q) ?? 0), 0) / qs.length;
  const nps = avg((q) => q.nps);
  console.log(`${d.padEnd(9)} ${String(Math.round(avg((q) => q.heads))).padStart(6)} ${nps.toFixed(1).padStart(4)} ${avg((q) => q.peakNps).toFixed(1).padStart(5)}  ${pct(avg((q) => q.onCore))} ${pct(avg((q) => q.hatOnly))}  ${pct(avg((q) => q.consistency))}       ${pct(avg((q) => q.loudCovered))}    ${pct(avg((q) => q.quietNotes))} ${pct(avg((q) => q.centre))} ${pct(avg((q) => q.left))} ${pct(avg((q) => q.right))}  ${pct(avg((q) => q.stacked))}    ${avg((q) => q.traceRuns).toFixed(1).padStart(5)}    ${avg((q) => q.timedEnds).toFixed(0).padStart(4)}/${avg((q) => q.freeEnds).toFixed(0).padEnd(4)} ${avg((q) => q.crossings).toFixed(1).padStart(5)} ${avg((q) => q.handoffs).toFixed(1).padStart(6)}       ${pct(avg((q) => q.holdsRing))}       ${pct(avg((q) => q.timedOnStop))}    ${pct(avg((q) => q.critOnBig))}`);
  // R13: every tier clearly busier than the one below.
  if (!only && prevNps && nps < prevNps * RULES.stepUp) fails.push(`${'(pack average)'.padEnd(22)} ${d.padEnd(9)} R13 ${nps.toFixed(2)} notes/s is not ${RULES.stepUp}× the tier below (${prevNps.toFixed(2)})`);
  prevNps = nps;
}
console.log(fails.length ? `\n${fails.length} rule breaks:\n` + fails.join('\n') : '\nevery chart passes every rule');
process.exitCode = fails.length ? 1 : 0;
