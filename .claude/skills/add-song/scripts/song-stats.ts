/**
 * Song-pack report: each song's six charts (Easy → Overdrive) as the game builds them: level, notes,
 * notes a second, and the technique mix, plus the checks npm test makes.
 *
 *   npm run song-stats                 # every song
 *   npm run song-stats -- garage-jam   # just these
 *
 * Exits 1 if any chart fails a check, so it's safe to use as a gate. Takes a second.
 */
import { compile } from '../../../../src/chart/compile.ts';
import { validateChart } from '../../../../src/chart/validate.ts';
import { DIFFICULTIES, type ChartFile } from '../../../../src/chart/schema.ts';
import { buildPackCharts } from '../../../../src/songs/charts.ts';
import { SongPack } from '../../../../src/songs/pack.js';

const only = process.argv.slice(2);
const LABEL: Record<string, string> = { rookie: 'ROOKIE', pro: 'PRO', boss: 'ELITE' };
let failed = 0;

for (const song of SongPack.SONGS) {
  if (only.length && !only.includes(song.id)) continue;
  const problems: string[] = [];
  let pack;
  try { pack = buildPackCharts(song); } catch (e) { console.log(`${song.id}: FAIL ${(e as Error).message}`); failed++; continue; }
  const rows: string[] = [];
  const levels: number[] = [];
  for (const d of DIFFICULTIES) {
    const c = pack.charts[d] as ChartFile;
    const errs = validateChart(c);
    if (errs.length) problems.push(`${d}: ${errs.slice(0, 3).join('; ')}`);
    const comp = compile(c);
    const heads = comp.objs.filter((o) => o.kind !== 'holdTick' && o.kind !== 'holdEnd');
    const span = Math.max(1, heads[heads.length - 1].t - heads[0].t);
    const n = (type: string) => c.notes.filter((x) => x.type === type).length;
    levels.push(c.level);
    rows.push(`  ${d.padEnd(7)} L${String(c.level).padStart(2)}  ${String(c.notes.length).padStart(4)} notes  ${(heads.length / span).toFixed(2).padStart(5)}/s  ` +
      `holds ${String(n('hold')).padStart(2)}  flicks ${String(n('flick')).padStart(2)}  traces ${String(n('trace')).padStart(2)}  ` +
      `chords ${String(comp.chords.length).padStart(3)}  criticals ${c.notes.filter((x) => x.critical).length}`);
    if (d !== 'easy' && d !== 'normal' && n('hold') < 8) problems.push(`${d}: only ${n('hold')} holds (tests want 8+)`);
  }
  for (let i = 1; i < levels.length; i++) if (levels[i] < levels[i - 1]) problems.push(`levels go down: ${levels.join(' → ')}`);
  if (levels[4] - levels[0] <= 10) problems.push(`Easy → Master spread too small: ${levels.join(' → ')}`);
  console.log(`${song.id} · ${song.title} · ${song.theme} ${LABEL[song.tier] || song.tier} · ${song.bpm} BPM`);
  console.log(rows.join('\n'));
  for (const p of problems) console.log('  FAIL ' + p);
  if (problems.length) failed++;
}
process.exit(failed ? 1 : 0);
