/**
 * Every song the player can pick: Note Lab (the tutorial), the pack (synthesised in the browser,
 * charts shipped as JSON), and their own imported MP3s (charts generated on the device).
 */
import { BeatAnalyzer } from '../analysis/analyzer.js';
import { GENERATOR_VERSION, generate } from '../chart/generate.ts';
import type { Difficulty, SongCharts } from '../chart/schema.ts';
import { DIFFICULTIES } from '../chart/schema.ts';
import { validateChart } from '../chart/validate.ts';
import * as Audio from '../engine/audio.ts';
import { Library, hashBytes } from '../state/library.ts';
import type { SongIndexEntry } from './charts.ts';
import { SongPack } from './pack.js';
import { NOTE_LAB } from './tutorial.ts';

export type SongKind = 'tutorial' | 'pack' | 'mp3';

export interface SongEntry {
  key: string;
  kind: SongKind;
  id: string;
  title: string;
  subtitle: string;
  theme: string;
  bpm: number;
  duration: number;
  levels: Partial<Record<Difficulty, number>>;
  /** MP3s not charted yet (imported by Beat Frets 1.x). */
  needsCharts?: boolean;
}

export const THEME_NAMES: Record<string, string> = {
  classic: 'CHIPTUNE', spooky: 'SPOOKY', rock: 'ROCK', epic: 'EPIC', space: 'SPACE', carnival: 'CARNIVAL',
  salsa: 'SALSA', hiphop: 'HIP HOP', classical: 'CLASSICAL', mine: 'MY MUSIC', tutorial: 'TUTORIAL',
};

export const TUTORIAL: SongEntry = {
  key: 'tutorial:note-lab', kind: 'tutorial', id: 'note-lab', title: 'Note Lab', subtitle: 'Learn every note in 45 seconds',
  theme: 'tutorial', bpm: 104, duration: 45, levels: { normal: NOTE_LAB.level },
};

let packIndex: SongIndexEntry[] | null = null;

export async function packSongs(): Promise<SongEntry[]> {
  if (!packIndex) {
    const res = await fetch('charts/index.json');
    if (!res.ok) throw new Error('Could not load the song list.');
    packIndex = ((await res.json()) as { songs: SongIndexEntry[] }).songs;
  }
  return packIndex.map((s) => ({
    key: 'pack:' + s.id, kind: 'pack', id: s.id, title: s.title, subtitle: s.blurb, theme: s.theme, bpm: s.bpm, duration: s.duration, levels: s.levels,
  }));
}

export async function mySongs(): Promise<SongEntry[]> {
  const list = await Library.list().catch(() => []);
  const out: SongEntry[] = [];
  for (const m of list) {
    const stored = await Library.charts(m.key);
    // Charts from an older generator are written again from the saved audio on next play.
    const charts = stored && stored.gen === GENERATOR_VERSION ? stored : null;
    const levels: SongEntry['levels'] = {};
    if (charts) for (const d of DIFFICULTIES) if (charts.charts[d]) levels[d] = charts.charts[d]!.level;
    out.push({
      key: 'mp3:' + m.key, kind: 'mp3', id: m.key, title: m.title, subtitle: charts ? 'Your music' : 'Your music · needs a new chart',
      theme: 'mine', bpm: m.bpm || 0, duration: m.duration || 0, levels, needsCharts: !charts,
    });
  }
  return out;
}

// ---- charts ---------------------------------------------------------------------------------------

const chartCache = new Map<string, SongCharts>();

export async function chartsFor(entry: SongEntry, onProgress?: (k: number, what: string) => void): Promise<SongCharts> {
  if (chartCache.has(entry.key)) return chartCache.get(entry.key)!;
  let charts: SongCharts | null = null;
  if (entry.kind === 'tutorial') charts = { song: 'note-lab', charts: { normal: NOTE_LAB } };
  else if (entry.kind === 'pack') {
    const res = await fetch(`charts/${entry.id}.json`);
    if (!res.ok) throw new Error('Could not load the charts for ' + entry.title);
    charts = (await res.json()) as SongCharts;
  } else {
    charts = await Library.charts(entry.id);
    if (!charts || charts.gen !== GENERATOR_VERSION) {
      const bytes = await Library.bytes(entry.id);
      if (!bytes) throw new Error('That song is no longer saved on this device.');
      const r = await analyzeBytes(entry.id, entry.title, bytes, onProgress);
      charts = r.charts;
      await Library.putCharts(entry.id, charts).catch(() => {});
    }
  }
  chartCache.set(entry.key, charts);
  return charts;
}

// ---- music ------------------------------------------------------------------------------------------

const musicCache = new Map<string, AudioBuffer>();
const pending = new Map<string, Promise<AudioBuffer>>();

function remember(key: string, buf: AudioBuffer) {
  musicCache.delete(key);
  musicCache.set(key, buf);
  while (musicCache.size > 2) musicCache.delete(musicCache.keys().next().value!);
}

export function musicReady(entry: SongEntry): boolean {
  return musicCache.has(audioKey(entry));
}

const audioKey = (e: SongEntry) => (e.kind === 'tutorial' ? 'pack:pixel-overture' : e.key);

export function musicFor(entry: SongEntry, onProgress?: (k: number) => void): Promise<AudioBuffer> {
  const key = audioKey(entry);
  const hit = musicCache.get(key);
  if (hit) return Promise.resolve(hit);
  if (!pending.has(key)) {
    const job = (key.startsWith('pack:') ? packMusic(key.slice(5), onProgress) : mp3Music(entry.id))
      .then((buf) => { remember(key, buf); return buf; })
      .finally(() => pending.delete(key));
    pending.set(key, job);
  }
  return pending.get(key)!;
}

async function mp3Music(id: string): Promise<AudioBuffer> {
  const bytes = await Library.bytes(id);
  if (!bytes) throw new Error('That song is no longer saved on this device.');
  Library.touch(id);
  return Audio.context().decodeAudioData(bytes.slice(0));
}

// Synthesised pack songs are kept as mid (L+R, 16-bit) plus side (L−R at a quarter of the rate,
// 8-bit): about half the size of plain stereo, and it sounds the same. Same format and keys as
// Beat Frets 1.x, so songs it built don't need building again.
const SIDE_STEP = 4;
interface PackedPcm { stamp: string; sr: number; mid: Int16Array; side: Int8Array; sideMax: number }

const packStamp = (def: unknown) => 'r3:' + hashBytes(new TextEncoder().encode(JSON.stringify(def)).buffer as ArrayBuffer);

async function packMusic(id: string, onProgress?: (k: number) => void): Promise<AudioBuffer> {
  const def = SongPack.SONGS.find((s) => s.id === id);
  if (!def) throw new Error('Unknown song ' + id);
  const stamp = packStamp(def);
  const cached = await Library.cacheGet<PackedPcm>('pack:' + id);
  if (cached && cached.stamp === stamp && cached.mid) return unpack(cached);
  const buf = await SongPack.render(SongPack.build(def), onProgress);
  Library.cachePut('pack:' + id, { stamp, sr: buf.sampleRate, ...pack(buf) });
  return buf;
}

function pack(buffer: AudioBuffer): Omit<PackedPcm, 'stamp' | 'sr'> {
  const L = buffer.getChannelData(0), R = buffer.getChannelData(1);
  const n = L.length;
  const mid = new Int16Array(n);
  let sideMax = 1e-6;
  for (let i = 0; i < n; i++) {
    mid[i] = Math.max(-32767, Math.min(32767, Math.round((L[i] + R[i]) * 0.5 * 32767)));
    sideMax = Math.max(sideMax, Math.abs(L[i] - R[i]) * 0.5);
  }
  const side = new Int8Array(Math.ceil(n / SIDE_STEP));
  for (let j = 0; j < side.length; j++) {
    let sum = 0, cnt = 0;
    for (let i = j * SIDE_STEP; i < Math.min(n, (j + 1) * SIDE_STEP); i++) { sum += (L[i] - R[i]) * 0.5; cnt++; }
    side[j] = Math.max(-127, Math.min(127, Math.round((sum / cnt / sideMax) * 127)));
  }
  return { mid, side, sideMax };
}

function unpack(c: PackedPcm): AudioBuffer {
  const n = c.mid.length;
  const buffer = Audio.context().createBuffer(2, n, c.sr);
  const L = buffer.getChannelData(0), R = buffer.getChannelData(1);
  const k = c.sideMax / 127;
  for (let i = 0; i < n; i++) {
    const x = i / SIDE_STEP - 0.5;
    const j = Math.max(0, Math.min(c.side.length - 1, Math.floor(x)));
    const j2 = Math.min(c.side.length - 1, j + 1);
    const f = Math.max(0, Math.min(1, x - j));
    const sd = (c.side[j] + (c.side[j2] - c.side[j]) * f) * k;
    const m = c.mid[i] / 32767;
    L[i] = m + sd;
    R[i] = m - sd;
  }
  return buffer;
}

// ---- importing -----------------------------------------------------------------------------------------

async function analyzeBytes(key: string, title: string, bytes: ArrayBuffer, onProgress?: (k: number, what: string) => void) {
  onProgress?.(0.05, 'Decoding…');
  const buf = await Audio.context().decodeAudioData(bytes.slice(0));
  const channels: Float32Array[] = [];
  for (let c = 0; c < buf.numberOfChannels; c++) channels.push(buf.getChannelData(c));
  onProgress?.(0.15, 'Listening for the beat…');
  const analysis = await BeatAnalyzer.analyze(channels, buf.sampleRate, (k) => onProgress?.(0.15 + k * 0.7, 'Listening for the beat…'));
  if (analysis.beats.length < 16 || analysis.onsets.length < 32) throw new Error("Couldn't find a steady beat in that song.");
  onProgress?.(0.9, 'Writing the charts…');
  const charts: SongCharts = { song: 'mp3:' + key, gen: GENERATOR_VERSION, charts: {} };
  for (const d of DIFFICULTIES) {
    const chart = generate({ song: 'mp3:' + key, title, analysis }, d);
    if (!validateChart(chart).length && chart.notes.length >= 8) charts.charts[d] = chart;
  }
  if (!Object.keys(charts.charts).length) throw new Error("Couldn't make a chart for that song.");
  musicCache.set('mp3:' + key, buf);
  return { charts, analysis, buffer: buf };
}

/** Import an audio file: decode, analyse, chart every difficulty, keep it. */
export async function importFile(file: File, onProgress: (k: number, what: string) => void): Promise<SongEntry> {
  const title = file.name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim().slice(0, 60) || 'My song';
  onProgress(0.02, 'Reading the file…');
  const bytes = await file.arrayBuffer();
  const key = hashBytes(bytes);
  const { charts, analysis } = await analyzeBytes(key, title, bytes, onProgress);
  try {
    await Library.put({ key, title, bpm: analysis.bpm, duration: analysis.duration }, bytes, charts);
  } catch {
    throw new Error("Your browser's storage is full, so the song couldn't be kept.");
  }
  chartCache.set('mp3:' + key, charts);
  const levels: SongEntry['levels'] = {};
  for (const d of DIFFICULTIES) if (charts.charts[d]) levels[d] = charts.charts[d]!.level;
  onProgress(1, 'Done!');
  return { key: 'mp3:' + key, kind: 'mp3', id: key, title, subtitle: 'Your music', theme: 'mine', bpm: analysis.bpm, duration: analysis.duration, levels };
}

export async function removeSong(entry: SongEntry): Promise<void> {
  if (entry.kind !== 'mp3') return;
  await Library.remove(entry.id);
  chartCache.delete(entry.key);
  musicCache.delete(entry.key);
}
