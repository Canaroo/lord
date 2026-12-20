/**
 * Chart quality: measures a chart against the rules that came out of player feedback (see
 * docs/FEEDBACK.md) and lists what it breaks. Used by the unit tests on every pack chart, by
 * `npm run chart-report`, and by the import check in the browser tests.
 *
 * Each rule has an id (R1, R2…) that the feedback log refers to.
 */
import { TempoMap } from './compile.ts';
import { TIERS, LOUD, isCrash, type SectionInfo } from './generate.ts';
import type { ChartFile, ChartNote, Difficulty } from './schema.ts';
import { SUBLANES } from './schema.ts';

/** A sound in the song: when, which instrument, and the pitch for melodic ones. */
export interface Sound { t: number; inst: string; midi?: number }

/** Instruments a player taps along to. Hats and background parts never carry a note alone. */
export const CORE_SOUNDS = new Set(['kick', 'snare', 'lead', 'tom', 'crash', 'conga', 'clave']);
const HATS = new Set(['hat', 'ohat']);
/** R11: a moment under this share of the loudest sound around it is off the main hits. */
export const QUIET = 0.7;

export interface QualityInput {
  chart: ChartFile;
  /** The song's sounds (pack songs); enables the rhythm rules R1 and R2. */
  sounds?: Sound[];
  /** Song sections in beats; without them every 16 bars counts as a section. */
  sections?: SectionInfo[];
  /**
   * How loud each moment is (the analysis onsets: `c` what carries the rhythm, else `s`);
   * enables the loudness rules R10 and R11; with `d` (how long each rings) and `b` (its bands),
   * also the rules that holds, timed ends and criticals follow the music (R14–R16).
   */
  onsets?: { t: number; s: number; c?: number; d?: number; b?: number[] }[];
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
  /** R10: of the loud hits (the loudest sound within half a bar) with room for a note, the share that get one. */
  loudCovered?: number;
  loudHits?: number;
  /** R11: share of notes on a moment under QUIET × the loudest sound around it, or on no sound. */
  quietNotes?: number;
  /** R12: timed-release hold ends, let-go-whenever ends, crossing hold pairs, hand-off holds. */
  timedEnds: number;
  freeEnds: number;
  crossings: number;
  handoffs: number;
  /** R13: notes per second over the whole chart, and in its busiest 5 seconds. */
  nps: number;
  peakNps: number;
  /** R14: share of holds whose length is within an 8th of how long their sound rings; crossings with a loud hit under them. */
  holdsRing?: number;
  loudUnderCross?: number;
  /** R15: share of timed ends within a 16th of the moment their sound stops. */
  timedOnStop?: number;
  /** R16: share of gold (critical) notes on a crash or a section's first note. */
  critOnBig?: number;
  criticals: number;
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

export function measure({ chart, sounds, sections, onsets, tolerance = 0.006 }: QualityInput): Quality {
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
  // R12: hold kinds. A crossing: two holds starting together whose ribbons swap sides.
  const holds = (chart.notes as ChartNote[]).filter((x): x is Extract<ChartNote, { type: 'hold' }> => x.type === 'hold');
  const side = (lane: number, width: number) => Math.sign(lane + width / 2 - SUBLANES / 2);
  // Swaps sides: starts on one side and ends well over on the other (2.5+ sublanes past the middle),
  // further than a thumb reaches from its own half.
  const swaps = (x: (typeof holds)[number]) => {
    const a = x.waypoints[0], b = x.waypoints[x.waypoints.length - 1];
    return side(a.lane, a.width) !== 0 && side(a.lane, a.width) === -side(b.lane, b.width) && Math.abs(b.lane + b.width / 2 - SUBLANES / 2) >= 2.5;
  };
  let crossings = 0, handoffs = 0;
  for (const x of holds) {
    if (!swaps(x)) continue;
    const partner = holds.some((o) => o !== x && o.waypoints[0].beat === x.waypoints[0].beat && swaps(o) && side(o.waypoints[0].lane, o.waypoints[0].width) !== side(x.waypoints[0].lane, x.waypoints[0].width));
    if (partner) crossings += 0.5; else handoffs++;
  }
  // R13: density.
  const times = heads.map((h) => h.t);
  let peak = 0;
  for (let i = 0, j = 0; i < times.length; i++) { while (times[i] - times[j] > 5) j++; peak = Math.max(peak, (i - j + 1) / 5); }
  const nps = times.length > 1 ? times.length / Math.max(30, times[times.length - 1] - times[0]) : 0;

  // R14–R16: holds, timed ends and criticals against the sounds themselves.
  let holdsRing: number | undefined, loudUnderCross: number | undefined, timedOnStop: number | undefined, critOnBig: number | undefined;
  const crits: number[] = [];
  for (const x of chart.notes as ChartNote[]) if (x.critical) crits.push(x.type === 'hold' ? x.waypoints[0].beat : x.beat);
  if (onsets && onsets.some((o) => o.d != null)) {
    const near = (t: number) => onsets.filter((o) => Math.abs(o.t - t) <= 0.06);
    const spbAt = (beat: number) => tm.time(beat + 1) - tm.time(beat);
    let ring = 0, onStop = 0, timed = 0;
    const crossStarts = new Set<number>();
    for (const x of holds) {
      const a = x.waypoints[0], z = x.waypoints[x.waypoints.length - 1];
      const t0 = tm.time(a.beat), t1 = tm.time(z.beat);
      const d = Math.max(0, ...near(t0).map((o) => o.d || 0));
      const ringBeats = d / spbAt(a.beat);
      if (Math.abs(z.beat - a.beat - ringBeats) <= 0.5) ring++;
      if (x.end === 'timed') { timed++; if (Math.abs(t1 - (t0 + d)) <= spbAt(a.beat) / 4) onStop++; }
      if (swaps(x) && holds.some((o) => o !== x && o.waypoints[0].beat === a.beat && swaps(o))) crossStarts.add(a.beat);
    }
    holdsRing = holds.length ? ring / holds.length : 1;
    timedOnStop = timed ? onStop / timed : 1;
    loudUnderCross = 0;
    for (const b0 of crossStarts) {
      const x = holds.find((o) => o.waypoints[0].beat === b0)!;
      const t0 = tm.time(b0), t1 = tm.time(x.waypoints[x.waypoints.length - 1].beat);
      if (onsets.some((o) => o.t > t0 + 0.07 && o.t <= t1 + 0.05 && o.s >= LOUD)) loudUnderCross++;
    }
    const starts = new Set(secs.map((s) => s.start));
    const big = crits.filter((beat) => starts.has(beat) || near(tm.time(beat)).some((o) => isCrash(o)) ||
      (sounds || []).some((s) => s.inst === 'crash' && Math.abs(s.t - tm.time(beat)) <= tolerance));
    critOnBig = crits.length ? big.length / crits.length : 1;
  }

  const q: Quality = {
    holdsRing,
    loudUnderCross,
    timedOnStop,
    critOnBig,
    criticals: crits.length,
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
    timedEnds: holds.filter((x) => x.end === 'timed').length,
    freeEnds: holds.filter((x) => !x.end || x.end === 'release').length,
    crossings: Math.round(crossings),
    handoffs,
    nps,
    peakNps: peak,
  };

  if (onsets && onsets.length) {
    // R10, R11: loudness. Each moment's loudness next to the loudest within half a bar either side.
    const pts = onsets.map((o) => ({ t: o.t, p: o.c ?? o.s })).filter((o) => o.p > 0).sort((a, b) => a.t - b.t);
    const rel: number[] = [];
    for (let i = 0, j0 = 0, j1 = 0; i < pts.length; i++) {
      const w = 2 * tm.secondsPerBeat(tm.beat(pts[i].t)) + 0.001;
      while (pts[j0].t < pts[i].t - w) j0++;
      if (j1 < i) j1 = i;
      while (j1 + 1 < pts.length && pts[j1 + 1].t <= pts[i].t + w) j1++;
      let ref = 0;
      for (let k = j0; k <= j1; k++) ref = Math.max(ref, pts[k].p);
      rel.push(pts[i].p / Math.max(0.35, ref));
    }
    const nearest = (arr: number[], t: number) => {
      let lo = 0, hi = arr.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (arr[m] < t) lo = m + 1; else hi = m; }
      let best = Infinity;
      if (lo < arr.length) best = arr[lo] - t;
      if (lo > 0) best = Math.min(best, t - arr[lo - 1]);
      return best;
    };
    const headT = [...new Set(times)].sort((a, b) => a - b);
    const spans = holds.map((x) => [tm.time(x.waypoints[0].beat), tm.time(x.waypoints[x.waypoints.length - 1].beat)]);
    const gap = TIERS[chart.difficulty]?.minGap ?? 0.1;
    const ptT = pts.map((o) => o.t);
    /** How loud the moment at t is (relative), or -1 when no sound is there. */
    const relAt = (t: number) => {
      let lo = 0, hi = ptT.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (ptT[m] < t - tolerance) lo = m + 1; else hi = m; }
      let best = -1;
      for (let k = lo; k < ptT.length && ptT[k] <= t + tolerance; k++) best = Math.max(best, rel[k]);
      return best;
    };
    const headRel = headT.map(relAt);
    let loud = 0, covered = 0;
    pts.forEach((o, i) => {
      if (rel[i] < 0.95 || o.p < 0.3) return;
      const d = nearest(headT, o.t);
      if (d <= tolerance) { loud++; covered++; return; }
      // No room: a thumb is on a hold, or a note on an equally loud hit sits closer than the tier allows.
      if (spans.some(([a, b]) => o.t > a + tolerance && o.t <= b + 0.05)) return;
      let lo = 0, hi = headT.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (headT[m] < o.t - gap) lo = m + 1; else hi = m; }
      for (let k = lo; k < headT.length && headT[k] < o.t + gap; k++) if (headRel[k] >= rel[i] - 0.05) return;
      loud++;
    });
    q.loudHits = loud;
    q.loudCovered = loud ? covered / loud : 1;
    q.quietNotes = headT.length ? headRel.filter((r) => r < QUIET).length / headT.length : 0;
  }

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
const per = (easy: number, normal: number, hard: number, expert: number, master: number, overdrive: number): Record<Difficulty, number> => ({ easy, normal, hard, expert, master, overdrive });
export const RULES = {
  /** R1 */ onCore: per(0.95, 0.95, 0.9, 0.9, 0.9, 0.9),
  /** R2 */ consistency: 0.85,
  /** R3 */ centreMax: per(0.6, 0.45, 0.45, 0.45, 0.45, 0.45),
  /** R3 */ sideMin: 0.3,
  /** R4 */ stackedMax: 0.1,
  /** R5 */ traceTiers: new Set<Difficulty>(['expert', 'master', 'overdrive']),
  /** R5 */ traceHoldsPer16Bars: 1,
  /** R5 */ traceRunGapBars: 16,
  /** R10 */ loudCovered: per(0.8, 0.85, 0.9, 0.93, 0.95, 0.95),
  /** R11 */ quietMax: per(0.02, 0.05, 0.06, 0.06, 0.35, 0.4),
  /** R12: timed releases from Hard up; crossings and hand-offs from Expert up. */
  timedTiers: new Set<Difficulty>(['hard', 'expert', 'master', 'overdrive']),
  crossTiers: new Set<Difficulty>(['expert', 'master', 'overdrive']),
  /** R13: each tier this much busier than the one below, on average over the pack (see the report). */
  stepUp: 1.15,
  /** R14: holds that last as long as their sound rings (to an 8th). */
  holdsRing: 0.95,
  /** R15: timed ends where the sound stops (to a 16th). */
  timedOnStop: 0.95,
  /** R16: criticals on a crash or a section's first note. */
  critOnBig: 0.95,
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
  if (q.loudCovered != null && q.loudCovered < RULES.loudCovered[difficulty]) out.push(`R10 loud hits with a note ${pct(q.loudCovered)} < ${pct(RULES.loudCovered[difficulty])}`);
  if (q.quietNotes != null && q.quietNotes > RULES.quietMax[difficulty]) out.push(`R11 notes on quiet moments ${pct(q.quietNotes)} > ${pct(RULES.quietMax[difficulty])}`);
  if (!RULES.timedTiers.has(difficulty) && q.timedEnds > 0) out.push(`R12 timed releases on ${difficulty}`);
  if (!RULES.crossTiers.has(difficulty) && q.crossings + q.handoffs > 0) out.push(`R12 crossings or hand-offs on ${difficulty}`);
  if (q.holdsRing != null && q.holdsRing < RULES.holdsRing) out.push(`R14 holds as long as their sound ${pct(q.holdsRing)} < ${pct(RULES.holdsRing)}`);
  if (q.loudUnderCross) out.push(`R14 ${q.loudUnderCross} crossings over a loud hit`);
  if (q.timedOnStop != null && q.timedOnStop < RULES.timedOnStop) out.push(`R15 timed ends where the sound stops ${pct(q.timedOnStop)} < ${pct(RULES.timedOnStop)}`);
  if (q.critOnBig != null && q.critOnBig < RULES.critOnBig) out.push(`R16 criticals on a crash or section start ${pct(q.critOnBig)} < ${pct(RULES.critOnBig)}`);
  return out;
}
