/**
 * Chart quality: measures a chart against the rules that came out of player feedback (see
 * docs/FEEDBACK.md) and lists what it breaks. Used by the unit tests on every pack chart, by
 * `npm run chart-report`, and by the import check in the browser tests.
 *
 * Each rule has an id (R1, R2…) that the feedback log refers to.
 */
import { TempoMap } from './compile.ts';
import type { SectionInfo } from './generate.ts';
import type { ChartFile, ChartNote, Difficulty } from './schema.ts';
import { SUBLANES } from './schema.ts';

/** A sound in the song: when, which instrument, and the pitch for melodic ones. */
export interface Sound { t: number; inst: string; midi?: number }

/** Instruments a player taps along to. Hats and background parts never carry a note alone. */
export const CORE_SOUNDS = new Set(['kick', 'snare', 'lead', 'tom', 'crash', 'conga', 'clave']);
const HATS = new Set(['hat', 'ohat']);

export interface QualityInput {
  chart: ChartFile;
  /** The song's sounds (pack songs); enables the rhythm rules R1 and R2. */
  sounds?: Sound[];
  /** Song sections in beats; without them every 16 bars counts as a section. */
  sections?: SectionInfo[];
  /** How close (s) a note must be to a sound to be on it: exact for pack charts, looser for imports, whose beat grid is tracked. */
  tolerance?: number;
}

export interface Quality {
  heads: number;
  /** R3: share of notes whose middle is in the centre third of the highway (sublanes 4–8). */
  centre: number;
  /** R3: share of notes left / right of the centre line. */
  left: number;
  right: number;
  /** R3: 2-bar stretches (6+ notes) spent entirely in the centre third. */
  centreStretches: number;
  /** R4: share of notes that sit on the previous note's spot a beat or less later, without the music repeating the same sound. */
  stacked: number;
  /** R5: trace notes, trace runs, the most runs in one section, and the most trace-style hold starts/ends in any 16 bars. */
  traceNotes: number;
  traceRuns: number;
  maxRunsPerSection: number;
  /** R5: the shortest gap between two trace runs, in bars (Infinity with fewer than two). */
  minRunGapBars: number;
  traceHoldsPer16Bars: number;
  /** R6: flicks pointing anywhere but up, up-left or up-right (should always be 0). */
  badFlicks: number;
  /** R1: share of notes on a kick, snare, melody note or accent; share on hi-hats alone. */
  onCore?: number;
  hatOnly?: number;
  /** R2: of bars whose music repeats an earlier bar exactly, the share whose note rhythm repeats too. */
  consistency?: number;
  repeatedBars?: number;
}

interface Head { beat: number; t: number; lane: number; width: number; type: string }

function headsOf(chart: ChartFile, tm: TempoMap): Head[] {
  const out: Head[] = [];
  for (const n of chart.notes as ChartNote[]) {
    if (n.type === 'hold') {
      const w = n.waypoints[0];
      out.push({ beat: w.beat, t: tm.time(w.beat), lane: w.lane, width: w.width, type: n.start === 'trace' ? 'trace' : 'hold' });
    } else out.push({ beat: n.beat, t: tm.time(n.beat), lane: n.lane, width: n.width, type: n.type });
  }
  return out.sort((a, b) => a.beat - b.beat || a.lane - b.lane);
}

export function measure({ chart, sounds, sections, tolerance = 0.006 }: QualityInput): Quality {
  const tm = new TempoMap(chart.bpmEvents, chart.offset);
  const heads = headsOf(chart, tm);
  const n = Math.max(1, heads.length);
  const mid = (h: Head) => h.lane + h.width / 2;
  // Full-width notes (finales) say nothing about sides.
  const sided = heads.filter((h) => h.width < SUBLANES * 0.66);
  const ns = Math.max(1, sided.length);

  // The sounds nearest a time (within the tolerance), for "same sound" and the rhythm rules.
  const list = (sounds || []).filter((x) => x.inst !== 'arp').sort((a, b) => a.t - b.t);
  const soundsAt = (t: number): Sound[] => {
    let lo = 0, hi = list.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].t < t - tolerance) lo = m + 1; else hi = m; }
    let best = Infinity;
    for (let i = lo; i < list.length && list[i].t <= t + tolerance; i++) best = Math.min(best, Math.abs(list[i].t - t));
    if (best === Infinity) return [];
    const out: Sound[] = [];
    for (let i = lo; i < list.length && list[i].t <= t + tolerance; i++) if (Math.abs(Math.abs(list[i].t - t) - best) < 0.002) out.push(list[i]);
    return out;
  };
  const sig = (t: number) => soundsAt(t).map((s) => s.inst + (s.midi ?? '')).sort().join('+');

  // R4: stacking. Chords (same beat) don't count; a repeat of the very same sound may stay put.
  let stacked = 0;
  const single = heads.filter((h, i) => !heads.some((o, j) => j !== i && o.beat === h.beat));
  for (let i = 1; i < single.length; i++) {
    const a = single[i - 1], b = single[i];
    if (b.beat - a.beat > 1 + 1e-6) continue;
    if (Math.abs(mid(a) - mid(b)) >= 1) continue;
    if (sounds && sig(a.t) !== '' && sig(a.t) === sig(b.t)) continue;
    stacked++;
  }

  // R5: traces.
  const traces = heads.filter((h) => h.type === 'trace' && !(chart.notes as ChartNote[]).some((x) => x.type === 'hold' && x.start === 'trace' && x.waypoints[0].beat === h.beat));
  const runs: number[] = [];
  for (let i = 0; i < traces.length; i++) if (i === 0 || traces[i].beat - traces[i - 1].beat > 1) runs.push(traces[i].beat);
  const lastBeat = heads.length ? heads[heads.length - 1].beat : 0;
  const secs = sections && sections.length ? sections : Array.from({ length: Math.ceil((lastBeat + 1) / 64) }, (_, k) => ({ start: k * 64, end: (k + 1) * 64, kind: 'other' as const }));
  let maxRunsPerSection = 0;
  for (const s of secs) maxRunsPerSection = Math.max(maxRunsPerSection, runs.filter((b) => b >= s.start && b < s.end).length);
  const traceHoldBeats: number[] = [];
  for (const x of chart.notes as ChartNote[]) if (x.type === 'hold') {
    if (x.start === 'trace') traceHoldBeats.push(x.waypoints[0].beat);
    if (x.end === 'trace') traceHoldBeats.push(x.waypoints[x.waypoints.length - 1].beat);
  }
  traceHoldBeats.sort((a, b) => a - b);
  let minRunGapBars = Infinity;
  for (let i = 1; i < runs.length; i++) minRunGapBars = Math.min(minRunGapBars, (runs[i] - runs[i - 1]) / 4);
  let traceHolds = 0;
  for (let i = 0, j = 0; i < traceHoldBeats.length; i++) {
    while (traceHoldBeats[i] - traceHoldBeats[j] >= 64) j++;
    traceHolds = Math.max(traceHolds, i - j + 1);
  }

  let badFlicks = 0;
  for (const x of chart.notes as ChartNote[]) {
    const dir = x.type === 'flick' ? x.dir : x.type === 'hold' && x.end === 'flick' ? (x.endDir || 'up') : null;
    if (dir && dir !== 'up' && dir !== 'left' && dir !== 'right') badFlicks++;
  }

  // R3, locally: any 2 bars (8 beats) with 6+ notes and every one of them in the centre third.
  let centreStretches = 0;
  for (let start = 0; start <= lastBeat; start += 4) {
    const win = sided.filter((h) => h.beat >= start && h.beat < start + 8);
    if (win.length >= 6 && win.every((h) => mid(h) > 4 && mid(h) < 8)) centreStretches++;
  }
  const q: Quality = {
    heads: heads.length,
    centre: sided.filter((h) => mid(h) > 4 && mid(h) < 8).length / ns,
    left: sided.filter((h) => mid(h) < SUBLANES / 2).length / ns,
    right: sided.filter((h) => mid(h) > SUBLANES / 2).length / ns,
    centreStretches,
    stacked: stacked / n,
    traceNotes: traces.length,
    traceRuns: runs.length,
    maxRunsPerSection,
    minRunGapBars,
    traceHoldsPer16Bars: traceHolds,
    badFlicks,
  };

  if (sounds) {
    let core = 0, hat = 0;
    for (const h of heads) {
      const s = soundsAt(h.t);
      if (s.some((x) => CORE_SOUNDS.has(x.inst))) core++;
      if (s.length && s.every((x) => HATS.has(x.inst))) hat++;
    }
    q.onCore = core / n;
    q.hatOnly = hat / n;
    // R2: bars with identical music (every 16th) should get the identical note rhythm.
    const bars = Math.floor(lastBeat / 4) + 1;
    const seen = new Map<string, string>();
    let repeats = 0, same = 0;
    for (let bar = 0; bar < bars; bar++) {
      const music: string[] = [];
      for (let k = 0; k < 16; k++) music.push(sig(tm.time(bar * 4 + k / 4)));
      const m = music.join('|');
      if (!m.replace(/\|/g, '')) continue;
      const rhythm = heads.filter((h) => h.beat >= bar * 4 - 1e-6 && h.beat < bar * 4 + 4 - 1e-6).map((h) => (h.beat - bar * 4).toFixed(2));
      const r = [...new Set(rhythm)].join(',');
      if (seen.has(m)) { repeats++; if (seen.get(m) === r) same++; } else seen.set(m, r);
    }
    q.consistency = repeats ? same / repeats : 1;
    q.repeatedBars = repeats;
  }
  return q;
}

/** The rules' limits, per difficulty. */
export const RULES = {
  /** R1 */ onCore: { easy: 0.95, normal: 0.95, hard: 0.9, expert: 0.9, master: 0.9 } as Record<Difficulty, number>,
  /** R2 */ consistency: 0.85,
  /** R3 */ centreMax: { easy: 0.6, normal: 0.45, hard: 0.45, expert: 0.45, master: 0.45 } as Record<Difficulty, number>,
  /** R3 */ sideMin: 0.3,
  /** R4 */ stackedMax: 0.1,
  /** R5 */ traceTiers: new Set<Difficulty>(['expert', 'master']),
  /** R5 */ traceHoldsPer16Bars: 1,
  /** R5 */ traceRunGapBars: 16,
};

/** What a chart breaks: one line per rule, empty when it passes. */
export function problems(q: Quality, difficulty: Difficulty): string[] {
  const out: string[] = [];
  const pct = (x: number) => (x * 100).toFixed(0) + '%';
  if (q.onCore != null && q.onCore < RULES.onCore[difficulty]) out.push(`R1 notes on kick/snare/melody ${pct(q.onCore)} < ${pct(RULES.onCore[difficulty])}`);
  if (q.hatOnly != null && q.hatOnly > 0) out.push(`R1 notes on hi-hats alone ${pct(q.hatOnly)}`);
  if (q.consistency != null && q.consistency < RULES.consistency) out.push(`R2 repeated bars with the same rhythm ${pct(q.consistency)} < ${pct(RULES.consistency)}`);
  if (q.centre > RULES.centreMax[difficulty]) out.push(`R3 notes in the centre ${pct(q.centre)} > ${pct(RULES.centreMax[difficulty])}`);
  if (q.centreStretches > 0) out.push(`R3 ${q.centreStretches} two-bar stretches all in the centre`);
  if (Math.min(q.left, q.right) < RULES.sideMin) out.push(`R3 one side gets ${pct(Math.min(q.left, q.right))} < ${pct(RULES.sideMin)}`);
  if (q.stacked > RULES.stackedMax) out.push(`R4 stacked on the previous note ${pct(q.stacked)} > ${pct(RULES.stackedMax)}`);
  if (!RULES.traceTiers.has(difficulty) && (q.traceNotes > 0 || q.traceHoldsPer16Bars > 0)) out.push(`R5 traces on ${difficulty}`);
  if (q.maxRunsPerSection > 1) out.push(`R5 ${q.maxRunsPerSection} trace runs in one section`);
  if (q.minRunGapBars < RULES.traceRunGapBars) out.push(`R5 trace runs only ${q.minRunGapBars} bars apart`);
  if (q.traceHoldsPer16Bars > RULES.traceHoldsPer16Bars) out.push(`R5 ${q.traceHoldsPer16Bars} trace hold starts/ends within 16 bars`);
  if (q.badFlicks) out.push(`R6 ${q.badFlicks} flicks not up / up-left / up-right`);
  return out;
}
