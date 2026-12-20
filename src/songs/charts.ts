/** Charts for pack songs: generated from the composition, validated, plus the song list entry. */
import { generate } from '../chart/generate.ts';
import { DIFFICULTIES } from '../chart/schema.ts';
import type { Difficulty, SongCharts } from '../chart/schema.ts';
import { validateChart } from '../chart/validate.ts';
import { SongPack } from './pack.js';
import type { PackSong } from './pack.js';
import { packSections } from './sections.ts';

export interface SongIndexEntry {
  id: string;
  title: string;
  blurb: string;
  theme: string;
  tier: string;
  bpm: number;
  duration: number;
  levels: Partial<Record<Difficulty, number>>;
  notes: Partial<Record<Difficulty, number>>;
}

export function buildPackCharts(song: PackSong): SongCharts {
  const built = SongPack.build(song);
  const analysis = SongPack.toAnalysis(built);
  const sections = packSections(song);
  const charts: SongCharts['charts'] = {};
  for (const d of DIFFICULTIES) {
    const chart = generate({ song: song.id, title: song.title, analysis, sections }, d);
    const errors = validateChart(chart);
    if (errors.length) throw new Error(`${song.id} ${d}: ${errors.slice(0, 5).join('; ')}`);
    charts[d] = chart;
  }
  return { song: song.id, charts };
}

export function packIndexEntry(song: PackSong, pack: SongCharts): SongIndexEntry {
  const built = SongPack.build(song);
  const levels: SongIndexEntry['levels'] = {};
  const notes: SongIndexEntry['notes'] = {};
  for (const d of DIFFICULTIES) {
    const c = pack.charts[d];
    if (!c) continue;
    levels[d] = c.level;
    notes[d] = c.notes.length;
  }
  return {
    id: song.id, title: song.title, blurb: song.blurb, theme: song.theme || 'classic', tier: song.tier,
    bpm: song.bpm, duration: +built.duration.toFixed(1), levels, notes,
  };
}
