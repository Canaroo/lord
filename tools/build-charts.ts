/**
 * Builds every pack song's charts (Easy → Master) into public/charts/<song>.json, plus
 * public/charts/index.json (titles, levels, note counts). Run after changing a song or the
 * generator: npm run build-charts. Tests check the committed files match.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPackCharts, packIndexEntry } from '../src/songs/charts.ts';
import { SongPack } from '../src/songs/pack.js';

const out = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'charts');
mkdirSync(out, { recursive: true });
const index = [];
for (const song of SongPack.SONGS) {
  const pack = buildPackCharts(song);
  writeFileSync(join(out, song.id + '.json'), JSON.stringify(pack));
  index.push(packIndexEntry(song, pack));
  const levels = Object.values(pack.charts).map((c) => `${c!.difficulty[0].toUpperCase()}${c!.level}`).join(' ');
  console.log(song.id.padEnd(22), levels);
}
writeFileSync(join(out, 'index.json'), JSON.stringify({ songs: index }, null, 1));
console.log(`${index.length} songs → public/charts`);
