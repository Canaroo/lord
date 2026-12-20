/**
 * Chart generator: rhythm analysis (a pack song's composition, or an imported MP3) → a
 * 12-sublane chart for one difficulty.
 *
 * 1. Grid: the song's beats, split into 16ths. Onsets snap to it (off-grid sounds are dropped).
 * 2. Pick: per difficulty, which grid positions get a note (strength thresholds per beat,
 *    8th and 16th; a minimum gap; a cap on notes per second).
 * 3. Hands: two thumbs/hands. Quick notes alternate hands, slower ones follow the melody's
 *    pitch (low = left, high = right); while one hand holds, the other plays everything else.
 * 4. Types: holds only on sounds that ring, exactly as long as they ring (sliding toward the
 *    next note on harder tiers, with waypoints and width changes on Expert and up), timed ends
 *    only where the sound stops cleanly, crossings only on long held notes with no loud hit
 *    inside, flicks at phrase ends, chords on strong accents, criticals only on crashes and
 *    section starts, trace streams on fast quiet runs, holds that end in a flick or a trace.
 *
 * Pure and deterministic: the same input gives the same chart (seeded by song + difficulty).
 */
import type { Analysis, Onset } from '../songs/pack.js';
import type { BpmEvent, ChartFile, ChartNote, Difficulty, FlickDir, HoldNote, Span, Waypoint } from './schema.ts';
import { FORMAT, SUBLANES } from './schema.ts';

/** A sound at least this strong is a loud hit: a crossing never covers one. */
export const LOUD = 0.6;

/** Bump when the generator changes how charts come out: imported songs get charted again. */
export const GENERATOR_VERSION = 4;

export interface SectionInfo { start: number; end: number; kind: 'intro' | 'verse' | 'chorus' | 'solo' | 'outro' | 'other' }

export interface GenInput {
  song: string;
  title?: string;
  analysis: Analysis;
  /** Song sections in beats (pack songs). MP3s get fever spans from their energy instead. */
  sections?: SectionInfo[];
}

interface Tier {
  /**
   * How loud a sound must be, next to the loudest one around it (within half a bar either
   * side), to get a note: 1 = only the loudest hits, 0 = anything the melody or drums play.
   * Notes are then taken loudest first until the spacing and density limits are reached.
   */
  floor: number;
  minGap: number;
  maxNps: number;
  widths: [number, number];
  holdMin: number;
  holdShare: number;
  holdMax: number; // beats
  slide: 0 | 1 | 2 | 3;
  flick: number;
  dirFlicks: number;
  chordThr: number;
  /** Chords may land on every bar (16), half bar (8), beat (4) or 8th (2) with a loud enough hit. */
  chordGrid: number;
  /** Chance a fast run becomes a trace sweep. */
  traces: number;
  holdEndFlick: number;
  holdEndTrace: number;
  /** Share of the other hold ends that are timed (let go on the end) rather than let-go-whenever. */
  timed: number;
  /** Chance a free moment becomes two holds that cross (the thumbs swap ribbons), and beats between. */
  cross: number;
  crossCool: number;
  /** Chance a sliding bar hold crosses the middle as a hand-off (the other thumb takes it over). */
  handoff: number;
  maxJump: number;
  /** Beats between holds, flicks and chords (so each stays special). */
  cool: { hold: number; flick: number; chord: number; trace: number };
  levels: [number, number];
  nps: [number, number];
}

export const TIERS: Record<Difficulty, Tier> = {
  easy: {
    floor: 0.7, minGap: 0.42, maxNps: 2.4, widths: [4, 6], holdMin: 0.4, holdShare: 0.5, holdMax: 4,
    slide: 0, flick: 0.35, dirFlicks: 0, chordThr: 9, chordGrid: 16, traces: 0, holdEndFlick: 0, holdEndTrace: 0,
    timed: 0, cross: 0, crossCool: 99, handoff: 0, maxJump: 4,
    cool: { hold: 4, flick: 6, chord: 99, trace: 99 },
    levels: [5, 9], nps: [0.8, 2.2],
  },
  normal: {
    floor: 0.7, minGap: 0.27, maxNps: 3.8, widths: [3, 4], holdMin: 0.4, holdShare: 0.45, holdMax: 4,
    slide: 1, flick: 0.45, dirFlicks: 0, chordThr: 1.5, chordGrid: 16, traces: 0, holdEndFlick: 0.1, holdEndTrace: 0,
    timed: 0, cross: 0, crossCool: 99, handoff: 0, maxJump: 5,
    cool: { hold: 4, flick: 4, chord: 8, trace: 99 },
    levels: [10, 15], nps: [1.5, 3.6],
  },
  hard: {
    floor: 0.7, minGap: 0.165, maxNps: 5.6, widths: [3, 3], holdMin: 0.4, holdShare: 0.45, holdMax: 4,
    slide: 2, flick: 0.55, dirFlicks: 0.3, chordThr: 0.98, chordGrid: 16, traces: 0, holdEndFlick: 0.25, holdEndTrace: 0,
    timed: 0.35, cross: 0, crossCool: 99, handoff: 0, maxJump: 6,
    cool: { hold: 3, flick: 2, chord: 4, trace: 24 },
    levels: [16, 22], nps: [2.5, 5.5],
  },
  expert: {
    floor: 0.7, minGap: 0.12, maxNps: 7.6, widths: [2, 3], holdMin: 0.4, holdShare: 0.45, holdMax: 6,
    slide: 3, flick: 0.6, dirFlicks: 0.6, chordThr: 0.85, chordGrid: 4, traces: 0.55, holdEndFlick: 0.3, holdEndTrace: 0.1,
    timed: 0.45, cross: 0.6, crossCool: 16, handoff: 0.25, maxJump: 8,
    cool: { hold: 2.5, flick: 1.5, chord: 1, trace: 10 },
    levels: [22, 28], nps: [3.5, 7.5],
  },
  master: {
    floor: 0.4, minGap: 0.085, maxNps: 10.5, widths: [2, 3], holdMin: 0.36, holdShare: 0.5, holdMax: 8,
    slide: 3, flick: 0.7, dirFlicks: 0.8, chordThr: 0.8, chordGrid: 4, traces: 0.75, holdEndFlick: 0.35, holdEndTrace: 0.12,
    timed: 0.55, cross: 0.8, crossCool: 12, handoff: 0.35, maxJump: 10,
    cool: { hold: 2, flick: 1, chord: 1, trace: 6 },
    levels: [27, 33], nps: [4.5, 10],
  },
  // Above Master: every sound the melody and drums play, doubled up on the loud hits, holds
  // under busy taps, crossings, timed releases and side-to-side jumps. For players who've
  // full-combo'd Master.
  overdrive: {
    floor: 0.15, minGap: 0.07, maxNps: 13, widths: [2, 2], holdMin: 0.3, holdShare: 0.55, holdMax: 8,
    slide: 3, flick: 0.75, dirFlicks: 0.9, chordThr: 0.7, chordGrid: 2, traces: 0.8, holdEndFlick: 0.35, holdEndTrace: 0.12,
    timed: 0.7, cross: 1, crossCool: 8, handoff: 0.45, maxJump: 12,
    cool: { hold: 1.5, flick: 0.75, chord: 0.5, trace: 6 },
    levels: [32, 38], nps: [5.5, 12],
  },
};

// ---- helpers -------------------------------------------------------------------------------

function hashSeed(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const r4 = (b: number) => Math.round(b * 4) / 4;

/** Seconds ↔ beats over the song's own beat list (beat 0 = the first beat). */
export class BeatGrid {
  readonly beats: number[];
  constructor(beats: number[]) {
    this.beats = beats.length >= 2 ? beats : [0, 0.5];
  }
  private period(i: number) {
    const b = this.beats;
    if (i < 0) return b[1] - b[0];
    if (i >= b.length - 1) return b[b.length - 1] - b[b.length - 2];
    return b[i + 1] - b[i];
  }
  time(beat: number): number {
    const b = this.beats;
    if (beat <= 0) return b[0] + beat * this.period(0);
    const i = Math.floor(beat);
    if (i >= b.length - 1) return b[b.length - 1] + (beat - (b.length - 1)) * this.period(b.length - 2);
    return b[i] + (beat - i) * this.period(i);
  }
  beat(time: number): number {
    const b = this.beats;
    if (time <= b[0]) return (time - b[0]) / this.period(0);
    let lo = 0, hi = b.length - 1;
    if (time >= b[hi]) return hi + (time - b[hi]) / this.period(hi - 1);
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (b[m] <= time) lo = m; else hi = m; }
    return lo + (time - b[lo]) / this.period(lo);
  }
  bpmEvents(): BpmEvent[] {
    const ev: BpmEvent[] = [];
    for (let i = 0; i < this.beats.length - 1; i++) {
      const bpm = +(60 / (this.beats[i + 1] - this.beats[i])).toFixed(3);
      if (!ev.length || Math.abs(ev[ev.length - 1].bpm - bpm) > 0.005) ev.push({ beat: i, bpm });
    }
    if (!ev.length) ev.push({ beat: 0, bpm: 120 });
    return ev;
  }
}

interface Cell {
  q: number; // 16th index from beat 0
  beat: number;
  t: number;
  s: number;
  /** Strength of what carries the rhythm (kick, snare, melody…); 0 for hats, bass or guitar alone. */
  c: number;
  /** Only hi-hats/cymbal shimmer here: never a note. */
  hatOnly: boolean;
  pitch: number; // 0 (low) – 1 (high)
  d: number; // how long it rings (s)
  kick: boolean;
  crash: boolean;
}

function pitchOf(o: Onset): number {
  const b = o.b || [];
  let sum = 0, w = 0;
  for (let i = 0; i < b.length; i++) { sum += i * b[i]; w += b[i]; }
  return w > 0 ? sum / w / Math.max(1, b.length - 1) : 0.5;
}

/** Onsets snapped to the 16th grid; several sounds on one step merge. */
/**
 * A crash, the mark of a big moment: from a recording, a hit whose cymbal keeps ringing (`cy`,
 * the analyser's measure; hi-hats die between hits); for pack songs, a loud hit with nearly all
 * its energy up top.
 */
export function isCrash(o: { s: number; b?: number[]; cy?: number }): boolean {
  if (o.cy != null) return o.cy >= 0.12 && o.s >= 0.4;
  const b = o.b || [0, 0, 0, 0, 0];
  return b[4] > 0.9 && b[3] > 0.5 && o.s > 0.85;
}

function cells(analysis: Analysis, grid: BeatGrid): Cell[] {
  const byQ = new Map<number, Cell>();
  for (const o of analysis.onsets) {
    const beat = grid.beat(o.t);
    const q = Math.round(beat * 4);
    if (q < 0) continue;
    const t = grid.time(q / 4);
    if (Math.abs(t - o.t) > 0.06) continue;
    const b = o.b || [0, 0, 0, 0, 0];
    const prev = byQ.get(q);
    const kick = b[0] > 0.8 && o.s > 0.6;
    const crash = isCrash(o);
    // Hat-only: all the energy is up top (MP3s); pack songs say what carries the rhythm directly.
    const hatOnly = o.c != null ? o.c === 0 && o.s <= 0.45 && (b[4] >= 0.9 && Math.max(b[0], b[1], b[2]) < 0.15) : b[4] >= 0.9 && Math.max(b[0], b[1], b[2]) < 0.15;
    const c = hatOnly ? 0 : o.c ?? o.s;
    if (prev) {
      prev.s = Math.max(prev.s, o.s);
      prev.c = Math.max(prev.c, c);
      prev.hatOnly &&= hatOnly;
      prev.d = Math.max(prev.d, o.d || 0);
      prev.kick ||= kick;
      prev.crash ||= crash;
    } else byQ.set(q, { q, beat: q / 4, t, s: o.s, c, hatOnly, pitch: pitchOf(o), d: o.d || 0, kick, crash });
  }
  return [...byQ.values()].sort((a, b) => a.q - b.q);
}

// ---- picking ---------------------------------------------------------------------------------

/**
 * How loud each cell is next to the loudest sound within half a bar either side (1 = it is the
 * loudest). Relative, so a quiet verse still gets notes on whatever leads it.
 */
export function prominence(all: Cell[]): number[] {
  const out: number[] = new Array(all.length);
  let j0 = 0, j1 = 0;
  for (let i = 0; i < all.length; i++) {
    while (all[j0].q < all[i].q - 8) j0++;
    if (j1 < i) j1 = i;
    while (j1 + 1 < all.length && all[j1 + 1].q <= all[i].q + 8) j1++;
    let ref = 0;
    for (let k = j0; k <= j1; k++) ref = Math.max(ref, all[k].s);
    out[i] = all[i].s / Math.max(0.35, ref);
  }
  return out;
}

/**
 * Loudest sound wins: candidates loud enough for the tier are taken loudest first (a downbeat
 * wins a tie), each only if it keeps the minimum gap to the notes already taken and no 2-second
 * stretch goes over the tier's density. A loud snare is never dropped for a quieter note next to it.
 */
function pick(all: Cell[], tier: Tier, known: boolean): Cell[] {
  const e = prominence(all);
  // A tie goes to the beat, then the 8th. Imported audio, whose loudness can't tell a kick from a
  // bright guitar, leans on the beat more: that is where its drums land.
  const [onBeat, on8th] = known ? [0.15, 0.07] : [0.3, 0.12];
  const pos = (q: number) => (q % 4 === 0 ? onBeat : q % 2 === 0 ? on8th : 0);
  const cand = all.map((c, i) => ({ c, score: e[i] + pos(c.q) + 0.1 * c.s })).filter((_, i) => e[i] >= tier.floor - 1e-9);
  cand.sort((a, b) => b.score - a.score || a.c.q - b.c.q);
  const cap = Math.max(2, Math.floor(tier.maxNps * 2));
  const taken: Cell[] = [];
  for (const { c } of cand) {
    let lo = 0, hi = taken.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (taken[m].t < c.t) lo = m + 1; else hi = m; }
    if (lo > 0 && c.t - taken[lo - 1].t < tier.minGap) continue;
    if (lo < taken.length && taken[lo].t - c.t < tier.minGap) continue;
    // Every 2-second window holding c: those starting at a taken note in the 2 s before it, or at c.
    let k = lo;
    while (k > 0 && c.t - taken[k - 1].t <= 2) k--;
    let full = false;
    for (let a = k; a <= lo && !full; a++) {
      const start = a < lo ? taken[a].t : c.t;
      let b = lo;
      while (b < taken.length && taken[b].t - start <= 2) b++;
      if (b - a + 1 > cap) full = true;
    }
    if (!full) taken.splice(lo, 0, c);
  }
  return taken;
}

/**
 * What a cell weighs when picking notes. Only what a player taps along to counts: the drums
 * that carry the beat and the melody. Hats, bass, guitar and arps alone never make a note on
 * any tier; harder tiers take more of the core sounds (lower thresholds), not other parts.
 */
function forTier(all: Cell[]): Cell[] {
  const out: Cell[] = [];
  for (const c of all) if (!c.hatOnly && c.c > 0) out.push({ ...c, s: c.c });
  return out;
}

/** A bar's music, as a string: equal strings mean the bar sounds the same. */
function barSignatures(all: Cell[]): Map<number, string> {
  const parts = new Map<number, string[]>();
  for (const c of all) {
    const bar = Math.floor(c.q / 16);
    (parts.get(bar) || parts.set(bar, []).get(bar)!).push(`${c.q % 16}:${c.s.toFixed(2)}:${c.c.toFixed(2)}:${c.pitch.toFixed(2)}`);
  }
  const out = new Map<number, string>();
  for (const [bar, p] of parts) out.set(bar, p.join(' '));
  return out;
}

/**
 * Same music, same rhythm: a bar that sounds exactly like an earlier one gets that bar's picks,
 * so a player who learns a pattern by ear can trust it the next time it comes round.
 */
function repeatBars(all: Cell[], picked: Cell[], sigs: Map<number, string>): Cell[] {
  const first = new Map<string, Set<number>>();
  const byBar = new Map<number, Cell[]>();
  for (const c of all) { const bar = Math.floor(c.q / 16); (byBar.get(bar) || byBar.set(bar, []).get(bar)!).push(c); }
  const pickedQ = new Set(picked.map((c) => c.q));
  const out: Cell[] = [];
  for (const bar of [...byBar.keys()].sort((a, b) => a - b)) {
    const sig = sigs.get(bar)!;
    const cellsHere = byBar.get(bar)!;
    let keep = first.get(sig);
    if (!keep) { keep = new Set(cellsHere.filter((c) => pickedQ.has(c.q)).map((c) => c.q % 16)); first.set(sig, keep); }
    for (const c of cellsHere) if (keep.has(c.q % 16)) out.push(c);
  }
  return out;
}

// ---- building ------------------------------------------------------------------------------

interface Hand { center: number; busyUntil: number; lastT: number }
interface PrevNote { beat: number; center: number; sound: string; stay: number }

export function generate(input: GenInput, difficulty: Difficulty): ChartFile {
  const tier = TIERS[difficulty];
  const grid = new BeatGrid(input.analysis.beats);
  const all = forTier(cells(input.analysis, grid));
  const sigs = barSignatures(all);
  const known = input.analysis.onsets.some((o) => o.c != null);
  const picked = repeatBars(all, pick(all, tier, known), sigs);
  // Choices for a note (hold or tap, flick or not, width…) come from the music around it, not
  // from a running random stream: the same bar played twice is charted the same way.
  const seedBase = input.song + ':' + difficulty + ':';
  const randFor = (c: Cell) => rng(hashSeed(seedBase + (sigs.get(Math.floor(c.q / 16)) || '') + ':' + (c.q % 16)));
  // Pitch as a rank within the song (0 lowest … 1 highest), so the whole highway gets used.
  const pitches = picked.map((c) => c.pitch).sort((a, b) => a - b);
  const pitchRank = (p: number) => {
    let lo = 0, hi = pitches.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (pitches[m] < p) lo = m + 1; else hi = m; }
    let top = lo;
    while (top < pitches.length && pitches[top] === p) top++;
    return pitches.length > 1 ? ((lo + top - 1) / 2) / (pitches.length - 1) : 0.5;
  };
  const sections = input.sections || [];
  const sectionAt = (beat: number) => sections.find((x) => beat >= x.start && beat < x.end);
  const sectionStarts = new Set(sections.map((x) => x.start));
  // Traces are rare: one run per section at most, and at least 16 bars apart.
  const sectionKey = (beat: number) => sectionAt(beat)?.start ?? Math.floor(beat / 64) * 64;
  const traceSections = new Set<number>();
  let lastTraceRun = -99;
  // What became of each step the first time a bar's music came round (a hold, dropped, a note),
  // so repeats come out the same even when cooldowns from earlier bars differ.
  type Fate = 'hold' | 'handoff' | 'skip' | 'note' | 'chord' | 'cross';
  const plans = new Map<string, { bar: number; fate: Map<number, Fate> }>();
  const planOf = (c: Cell) => {
    const bar = Math.floor(c.q / 16), sig = sigs.get(bar) || '';
    let p = plans.get(sig);
    if (!p) { p = { bar, fate: new Map() }; plans.set(sig, p); }
    return { first: p.bar === bar, fate: p.fate, k: c.q % 16 };
  };
  const remember = (c: Cell, f: Fate) => { const p = planOf(c); if (p.first && !p.fate.has(p.k)) p.fate.set(p.k, f); };
  const notes: ChartNote[] = [];
  const hands: [Hand, Hand] = [
    { center: 3, busyUntil: -1, lastT: -9 },
    { center: 9, busyUntil: -1, lastT: -9 },
  ];
  const holdSpans: { h: number; t0: number; t1: number; lane0: number; lane1: number; width: number }[] = [];
  let prevHand = 1;
  let prevT = -9;
  let prevPitch = 0.5;
  /** The last single note: where it was, what it sounded like, and how often it stayed put. */
  let prevNote: PrevNote | null = null;
  let lastHold = -99, lastFlick = -99, lastChord = -99, lastTraceHold = -99, lastCross = -99, lastCritical = -99, endCount = 0;
  const top = difficulty === 'master' || difficulty === 'overdrive';
  let i = 0;

  const half = SUBLANES / 2;
  // Each hand owns its half of the highway (left thumb 0–6, right thumb 6–12) and reaches
  // a little past the centre line for its highest / lowest notes, so the middle is used, not lived in.
  const REACH = 1.5;
  const region = (h: number, w: number): [number, number] => (h === 0 ? [w / 2, Math.max(w / 2, half + REACH - w / 2)] : [Math.min(SUBLANES - w / 2, half - REACH + w / 2), SUBLANES - w / 2]);
  const laneFor = (center: number, w: number) => clamp(Math.round(center - w / 2), 0, SUBLANES - w);
  /** Where in a hand's half a pitch sits: low notes to the left, high to the right. */
  // The melody maps onto the hand's own half (the reach past the middle is only for moving away).
  const pitchSpot = (h: number, w: number, pitch: number) => {
    const [lo, hi] = region(h, w);
    const a = h === 0 ? lo : lo + REACH, b = h === 0 ? hi - REACH : hi;
    return a + (b - a) * pitchRank(pitch);
  };
  const soundOf = (c: Cell) => `${c.c.toFixed(2)}:${c.s.toFixed(2)}:${c.pitch.toFixed(2)}`;

  // Where a hold of the other hand is at time t, to keep this hand's note off it.
  const busyBy = (h: number, t: number) => holdSpans.find((x) => x.h !== h && t >= x.t0 - 0.05 && t <= x.t1 + 0.05);

  const place = (h: number, c: Cell, w: number, r: () => number): number => {
    const hand = hands[h];
    const [lo, hi] = region(h, w);
    // Follow the melody within the hand's half, moving at most maxJump at a time.
    let center = hand.center + clamp(pitchSpot(h, w, c.pitch) - hand.center, -tier.maxJump, tier.maxJump);
    center = clamp(center, lo, hi);
    // Not on the previous note's spot a beat later, unless it's the same sound again (and then
    // only twice in a row): moving is what makes a pattern.
    if (prevNote && c.beat - prevNote.beat <= 1 + 1e-6 && Math.abs(center - prevNote.center) < 1.5) {
      const same = prevNote.sound === soundOf(c) && prevNote.stay < 1;
      if (!same) {
        const step = 2 + Math.floor(r() * 2);
        const away = center >= prevNote.center ? 1 : -1;
        let moved = clamp(center + away * step, lo, hi);
        if (Math.abs(moved - prevNote.center) < 1.5) moved = clamp(prevNote.center - away * step, lo, hi);
        center = moved;
      }
    }
    let lane = laneFor(center, w);
    const other = busyBy(h, c.t);
    if (other) {
      const k = clamp((c.t - other.t0) / Math.max(0.01, other.t1 - other.t0), 0, 1);
      const oLane = other.lane0 + (other.lane1 - other.lane0) * k;
      const oL = oLane - 0.5, oR = oLane + other.width + 0.5;
      if (lane + w > oL && lane < oR) lane = h === 0 ? clamp(Math.floor(oL - w), 0, SUBLANES - w) : clamp(Math.ceil(oR), 0, SUBLANES - w);
    }
    hand.center = lane + w / 2;
    return lane;
  };
  const placed = (c: Cell, lane: number, w: number) => {
    const center = lane + w / 2;
    const stay = prevNote && Math.abs(center - prevNote.center) < 1.5 && c.beat - prevNote.beat <= 1 + 1e-6 ? prevNote.stay + 1 : 0;
    prevNote = { beat: c.beat, center, sound: soundOf(c), stay };
  };

  while (i < picked.length) {
    const c = picked[i];
    const r = randFor(c);
    const widthPick = () => tier.widths[0] + Math.floor(r() * (tier.widths[1] - tier.widths[0] + 1));
    const next = picked[i + 1];
    const gapAfter = next ? next.t - c.t : 9;
    const beatsAfter = next ? next.beat - c.beat : 8;
    const sectionStart = sectionStarts.has(c.beat) && c.beat > 0;
    const plan = planOf(c);
    const was = plan.first ? undefined : plan.fate.get(plan.k);
    if (was === 'skip') { i++; continue; }

    // Which hand.
    const freeHands = [0, 1].filter((h) => hands[h].busyUntil < c.t - 0.01);
    if (!freeHands.length) { remember(c, 'skip'); i++; continue; }
    // While one hand holds, the other can't take everything: thin its notes out.
    if (was === undefined && freeHands.length === 1 && c.t - hands[freeHands[0]].lastT < tier.minGap * 1.6 && c.q % 4 !== 0) { remember(c, 'skip'); i++; continue; }
    let h: number;
    if (freeHands.length === 1) h = freeHands[0];
    else if (c.t - prevT < 0.3) h = 1 - prevHand;
    // Slower notes follow the tune's direction; when it holds still, the hands take turns.
    else h = c.pitch < prevPitch - 0.05 ? 0 : c.pitch > prevPitch + 0.05 ? 1 : 1 - prevHand;
    // The same thumb right back on the same spot with a different sound: the other thumb takes it.
    const pn = prevNote as PrevNote | null; // set inside placed(): TS can't see that
    if (freeHands.length === 2 && h === prevHand && pn && c.beat - pn.beat <= 1 + 1e-6 && pn.sound !== soundOf(c) &&
      Math.abs(pitchSpot(h, tier.widths[0], c.pitch) - pn.center) < 2) h = 1 - h;

    // Chords: strong accents, section starts. Both hands, mirrored.
    // Expert/Master also slide on bar starts every so often, sustained sound or not.
    // Holds follow a sound that rings: they start with it and end when it stops (to the nearest
    // 16th). ringLen is that length in beats; soundEndT is when the sound actually stops.
    const spb = Math.max(0.2, grid.time(c.beat + 1) - grid.time(c.beat));
    const ringBeats = c.d / spb;
    const ringLen = r4(ringBeats);
    /**
     * A clean stop, for a timed release: the sound ends on the grid (within a 16th's fraction)
     * and no new sound starts in the 16th before it, so the release is the moment you hear it end.
     */
    const cleanStop = (endT: number) => Math.abs(ringLen - ringBeats) <= 0.12 &&
      !all.some((x) => x.t > endT - spb / 4 + 0.005 && x.t < endT - 0.005);

    // A note that rings long enough to hold becomes a hold (Normal and up), not a chord.
    const rings = tier.slide >= 1 && c.d >= tier.holdMin && ringLen >= 1 && ringLen <= tier.holdMax;
    const chord = freeHands.length === 2 && !rings && (was !== undefined ? was === 'chord' : c.beat - lastChord >= tier.cool.chord && (
      (c.s >= tier.chordThr && (c.q % 16 === 0 || c.crash || c.q % tier.chordGrid === 0)) ||
      (sectionStart && tier.chordThr < 2)
    ) && c.t - prevT > tier.minGap * 1.5 && gapAfter > tier.minGap * 1.5);

    // Traces: a quiet fast run swept by one finger, Expert/Master only, one run per section.
    // A run: notes an 8th or closer, not too loud (accents stay taps), 4 to 8 long.
    const quiet = top ? 0.85 : 0.75;
    if (tier.traces > 0 && !chord && c.s < quiet && next && beatsAfter <= 0.5 && !traceSections.has(sectionKey(c.beat)) && c.beat - lastTraceRun >= 64) {
      let j = i;
      while (j + 1 < picked.length && picked[j + 1].beat - picked[j].beat <= 0.5 && picked[j + 1].s < quiet && j - i < 7) j++;
      if (j - i >= 3 && r() < tier.traces) {
        traceSections.add(sectionKey(c.beat));
        lastTraceRun = c.beat;
        const w = 2;
        const dir = r() < 0.5 ? 1 : -1;
        const [lo, hi] = region(h, w);
        let center = clamp(hands[h].center, lo, hi);
        for (let k = i; k <= j; k++) {
          remember(picked[k], 'note');
          const lane = laneFor(center, w);
          const lastOfRun = k === j;
          const after = picked[k + 1] ? picked[k + 1].t - picked[k].t : 9;
          if (lastOfRun && after > 0.3 && r() < 0.6) notes.push({ type: 'flick', beat: picked[k].beat, lane, width: 3 > SUBLANES - lane ? w : Math.min(3, SUBLANES - lane), dir: dir > 0 ? 'right' : 'left' });
          else notes.push({ type: 'trace', beat: picked[k].beat, lane, width: w });
          placed(picked[k], lane, w);
          center = clamp(center + dir * 1, lo, hi);
        }
        hands[h].center = center;
        hands[h].lastT = picked[j].t;
        prevHand = h; prevT = picked[j].t; prevPitch = picked[j].pitch;
        i = j + 1;
        continue;
      }
    }

    const w = c.crash && difficulty === 'easy' ? 6 : widthPick();
    // Gold only on the big moments: a section's first note, or a crash (kept a bar apart).
    const critical = (sectionStart && c.s >= 0.6) || (c.crash && c.beat - lastCritical >= 4);
    if (critical) lastCritical = c.beat;

    // Crossing holds (Expert and up), only on a long held note (or two at once) with no loud hit under it:
    // both thumbs take a ribbon from their own side to the other for exactly as long as the note
    // rings; where they cross, each thumb carries on with the ribbon now on its side.
    const crossEndT = grid.time(c.beat + ringLen);
    const crossRoom = freeHands.length === 2 && c.t - prevT > tier.minGap * 1.5 && ringLen >= 1.5 && ringLen <= tier.holdMax &&
      !all.some((x) => x.t > c.t + 0.01 && x.t <= crossEndT + 0.05 && x.s >= LOUD);
    const cross = crossRoom && (was !== undefined ? was === 'cross' :
      tier.cross > 0 && c.beat - lastCross >= tier.crossCool && c.beat - lastHold >= tier.cool.hold && r() < tier.cross);
    if (cross) {
      const len = ringLen;
      const endBeat = c.beat + len, endT = grid.time(endBeat);
      const cw = 2;
      const spread = 3 + Math.floor(r() * 2);
      const left = clamp(Math.round(half - spread - cw / 2), 0, half - cw), right = SUBLANES - left - cw;
      const timed = tier.timed > 0 && cleanStop(endT);
      for (const [from, to] of [[left, right], [right, left]] as const) {
        const hold: HoldNote = {
          type: 'hold',
          waypoints: [
            { beat: c.beat, lane: from, width: cw, ease: 'inOut' },
            { beat: endBeat, lane: to, width: cw },
          ],
        };
        if (critical) hold.critical = true;
        if (timed) hold.end = 'timed';
        notes.push(hold);
      }
      remember(c, 'cross');
      lastCross = c.beat; lastHold = c.beat;
      holdSpans.push({ h: 0, t0: c.t, t1: endT, lane0: left, lane1: right, width: cw }, { h: 1, t0: c.t, t1: endT, lane0: right, lane1: left, width: cw });
      hands[0].busyUntil = hands[1].busyUntil = endT + 0.08;
      hands[0].center = left + cw / 2; hands[1].center = right + cw / 2;
      hands[0].lastT = hands[1].lastT = endT;
      prevNote = null;
      prevT = c.t; prevPitch = c.pitch;
      // Only quiet notes can fall under a crossing (no loud hit is ever dropped for one).
      while (i + 1 < picked.length && picked[i + 1].t <= endT + 0.05) { i++; remember(picked[i], 'skip'); }
      i++;
      continue;
    }

    const holdRoom = tier.slide >= 1 ? freeHands.length === 2 : beatsAfter >= 1;
    // The sound must ring long enough, not longer than the tier's longest hold, and stop before
    // the next note (Easy), or have at most a note a beat under it for the other thumb (Normal).
    const sparseUnder = (len: number) => {
      let last = c.beat;
      for (let k = i + 1; k < picked.length && picked[k].beat < c.beat + len + 0.25; k++) {
        if (picked[k].beat - last < 1 - 1e-6) return false;
        last = picked[k].beat;
      }
      return true;
    };
    const ringFits = c.d >= tier.holdMin && ringLen >= (tier.slide >= 2 ? 0.5 : 1) && ringLen <= tier.holdMax && (tier.slide >= 2 || (tier.slide === 1 ? sparseUnder(ringLen) : ringLen <= beatsAfter - 0.5));
    const canHold = !chord && ringFits && (was !== undefined ? (was === 'hold' || was === 'handoff') && holdRoom :
      c.beat - lastHold >= tier.cool.hold && r() < tier.holdShare && holdRoom);
    if (canHold) {
      const lenBeats = ringLen;
      const endBeat = c.beat + lenBeats;
      const endT = grid.time(endBeat);
      const lane0 = place(h, c, w, r);
      placed(c, lane0, w);
      const wps: Waypoint[] = [{ beat: c.beat, lane: lane0, width: w }];
      // The next note this hand might play after the hold: the ribbon leads toward it.
      const after = picked.find((x) => x.beat > endBeat + 0.2);
      const [lo, hi] = region(h, w);
      let targetCenter = lane0 + w / 2;
      // A hand-off: the ribbon crosses the middle to the other side, where the other thumb
      // takes it over, and this thumb is free to play again.
      const handoffFits = tier.handoff > 0 && freeHands.length === 2 && lenBeats >= 2 && c.beat + lenBeats <= Math.floor(c.beat / 4) * 4 + 4;
      const handoff = handoffFits && (was !== undefined ? was === 'handoff' : r() < tier.handoff);
      if (handoff) {
        const [lo2, hi2] = region(1 - h, w);
        targetCenter = clamp(pitchSpot(1 - h, w, after ? after.pitch : c.pitch), lo2 + 1, hi2);
        if (Math.abs(targetCenter - half) < 3) targetCenter = h === 0 ? Math.min(hi2, half + 3) : Math.max(lo2, half - 3);
        wps[0].ease = 'inOut';
        wps.push({ beat: r4(c.beat + lenBeats / 2), lane: laneFor(half, w), width: w, ease: 'inOut', tick: true });
      } else if (tier.slide >= 1) {
        const want = after ? pitchSpot(h, w, after.pitch) : (lo + hi) / 2;
        const reach = tier.slide === 1 ? 2 : tier.slide === 2 ? 4 : 6;
        targetCenter = clamp(lane0 + w / 2 + clamp(want - (lane0 + w / 2), -reach, reach), lo, hi);
        if (Math.abs(targetCenter - (lane0 + w / 2)) < 1 && tier.slide >= 2 && lenBeats >= 1) targetCenter = clamp(targetCenter + (r() < 0.5 ? -2 : 2), lo, hi);
      }
      if (handoff) { /* the middle waypoint is the hand-off */ }
      else if (tier.slide >= 3 && lenBeats >= 1.5) {
        // Expert/Master: bend through a middle waypoint, and change width along the way.
        const midBeat = r4(c.beat + lenBeats / 2);
        const swing = (r() < 0.5 ? -1 : 1) * (1 + Math.floor(r() * 3));
        const midW = clamp(w + (r() < 0.5 ? 1 : -1), 2, 4);
        const midCenter = clamp((lane0 + w / 2 + targetCenter) / 2 + swing, lo, hi);
        wps[0].ease = 'inOut';
        wps.push({ beat: midBeat, lane: laneFor(midCenter, midW), width: midW, ease: 'inOut', tick: true });
      } else if (tier.slide >= 2) wps[0].ease = r() < 0.5 ? 'out' : 'inOut';
      const endW = tier.slide >= 3 && !handoff ? clamp(w + (r() < 0.4 ? -1 : 0), 2, 4) : w;
      wps.push({ beat: endBeat, lane: laneFor(targetCenter, endW), width: endW });
      const hold: HoldNote = { type: 'hold', waypoints: wps };
      if (critical) hold.critical = true;
      const freeAfter = !after || after.t - endT > 0.25;
      // Trace-style ends and starts count as traces too: at most one per 16 bars.
      const traceHoldOk = endBeat - lastTraceHold >= 64;
      if (freeAfter && r() < tier.holdEndFlick) {
        hold.end = 'flick';
        hold.endDir = r() < tier.dirFlicks ? (wps[wps.length - 1].lane > wps[0].lane ? 'right' : wps[wps.length - 1].lane < wps[0].lane ? 'left' : 'up') : 'up';
      } else if (traceHoldOk && r() < tier.holdEndTrace) { hold.end = 'trace'; lastTraceHold = endBeat; }
      else if (tier.timed > 0 && cleanStop(endT)) {
        // Only where the sound cleanly stops; spread evenly among those, not by chance.
        endCount++;
        if (Math.floor(endCount * tier.timed + 0.5) > Math.floor((endCount - 1) * tier.timed + 0.5)) hold.end = 'timed';
      }
      if (top && c.beat - lastTraceHold >= 64 && r() < 0.05 && c.s < 0.6) { hold.start = 'trace'; lastTraceHold = c.beat; }
      notes.push(hold);
      remember(c, handoff ? 'handoff' : 'hold');
      lastHold = c.beat;
      if (hold.end === 'flick') lastFlick = endBeat;
      const last = wps[wps.length - 1];
      if (handoff) {
        const mid = wps[1], midT = grid.time(mid.beat);
        holdSpans.push({ h, t0: c.t, t1: midT, lane0, lane1: mid.lane, width: w }, { h: 1 - h, t0: midT, t1: endT, lane0: mid.lane, lane1: last.lane, width: w });
        // This thumb plays again from the hand-off; the other one has the ribbon to its end.
        hands[h].busyUntil = midT + 0.08;
        hands[h].center = h === 0 ? 3 : 9;
        hands[h].lastT = midT;
        hands[1 - h].busyUntil = endT + 0.08;
        hands[1 - h].center = last.lane + last.width / 2;
        hands[1 - h].lastT = endT;
      } else {
        holdSpans.push({ h, t0: c.t, t1: endT, lane0, lane1: last.lane, width: Math.max(w, endW) });
        hands[h].busyUntil = endT + 0.08;
        hands[h].center = last.lane + last.width / 2;
        hands[h].lastT = endT;
      }
      prevHand = h; prevT = c.t; prevPitch = c.pitch;
      // Easy: the hold has the song to itself until just after it ends (Normal plays the
      // sparse notes under it with the other thumb).
      if (tier.slide === 0) { while (i + 1 < picked.length && picked[i + 1].t <= endT + 0.2) { i++; remember(picked[i], 'skip'); } }
      i++;
      continue;
    }

    // Flicks: at the end of a phrase (a gap after), or a section's last note.
    const crossesPhrase = !!next && Math.floor(next.beat / 8) > Math.floor(c.beat / 8);
    const phraseEnd = beatsAfter >= 1.5 || (crossesPhrase && beatsAfter >= 0.75);
    const backbeat = tier.cool.flick <= 1.5 && (c.q % 16 === 12 || (top && c.q % 8 === 4)) && beatsAfter >= 0.5 && r() < 0.35;
    const flick = c.beat - lastFlick >= tier.cool.flick && ((phraseEnd && r() < tier.flick) || backbeat);
    if (flick) lastFlick = c.beat;
    if (chord) lastChord = c.beat;
    const flickDir = (hand: number): FlickDir => (r() < tier.dirFlicks ? (hand === 0 ? 'left' : 'right') : 'up');

    remember(c, chord ? 'chord' : 'note');
    if (chord) {
      // Both thumbs, mirrored well out to the sides (never a pile in the middle).
      const w2 = difficulty === 'easy' ? 4 : Math.min(w, 3);
      const spread = 2.5 + Math.floor(r() * 3);
      const left = clamp(Math.round(half - spread - w2 / 2), 0, half - w2), right = SUBLANES - left - w2;
      for (const [hh, lane] of [[0, left], [1, right]] as const) {
        const base = { beat: c.beat, lane, width: w2, ...(critical ? { critical: true } : {}) };
        if (flick) notes.push({ type: 'flick', ...base, dir: flickDir(hh) });
        else notes.push({ type: 'tap', ...base });
        hands[hh].center = lane + w2 / 2;
        hands[hh].lastT = c.t;
      }
      prevNote = null;
      prevT = c.t; prevPitch = c.pitch;
      i++;
      continue;
    }

    const lane = place(h, c, w, r);
    placed(c, lane, w);
    const base = { beat: c.beat, lane, width: w, ...(critical ? { critical: true } : {}) };
    if (flick) notes.push({ type: 'flick', ...base, dir: flickDir(h) });
    else notes.push({ type: 'tap', ...base });
    hands[h].lastT = c.t;
    prevHand = h; prevT = c.t; prevPitch = c.pitch;
    i++;
  }

  // The finale: Master and Overdrive end on a full-width critical flick, when the last note is a big moment.
  if (top && notes.length) {
    const last = notes[notes.length - 1];
    if ((last.type === 'tap' || last.type === 'flick') && last.critical) {
      const lastBeat = last.beat;
      const together = notes.filter((n) => n.type !== 'hold' && n.beat === lastBeat);
      if (together.length === 1) notes[notes.length - 1] = { type: 'flick', beat: lastBeat, lane: 0, width: 12, dir: 'up', critical: true };
    }
  }

  const fever = input.sections ? feverFromSections(input.sections) : feverFromEnergy(picked, grid);
  const chart: ChartFile = {
    format: FORMAT,
    song: input.song,
    ...(input.title ? { title: input.title } : {}),
    difficulty,
    level: 0,
    offset: +grid.beats[0].toFixed(4),
    bpmEvents: grid.bpmEvents(),
    notes,
    fever,
  };
  chart.level = levelFor(chart, grid, difficulty);
  return chart;
}

function feverFromSections(sections: SectionInfo[]): Span[] {
  const out: Span[] = [];
  for (const s of sections) {
    if (s.kind !== 'chorus' && s.kind !== 'solo') continue;
    const last = out[out.length - 1];
    if (last && last.end === s.start) last.end = s.end; else out.push({ start: s.start, end: s.end });
  }
  return out;
}

/** MP3s: the busiest stretches (16 beats at a time, top third) light up. */
function feverFromEnergy(picked: Cell[], grid: BeatGrid): Span[] {
  const blocks = Math.ceil((grid.beats.length - 1) / 16);
  const energy = new Array(blocks).fill(0);
  for (const c of picked) energy[Math.min(blocks - 1, Math.floor(c.beat / 16))] += c.s;
  const sorted = [...energy].sort((a, b) => b - a);
  const cut = sorted[Math.floor(blocks / 3)] || Infinity;
  const out: Span[] = [];
  energy.forEach((e, k) => {
    if (e < cut || e === 0) return;
    const last = out[out.length - 1];
    if (last && last.end === k * 16) last.end = (k + 1) * 16; else out.push({ start: k * 16, end: (k + 1) * 16 });
  });
  return out;
}

/** Level from note density (busiest 5 seconds) within the tier's range. */
export function levelFor(chart: ChartFile, grid: BeatGrid, difficulty: Difficulty): number {
  const tier = TIERS[difficulty];
  const times: number[] = [];
  for (const n of chart.notes) {
    if (n.type === 'hold') { times.push(grid.time(n.waypoints[0].beat), grid.time(n.waypoints[n.waypoints.length - 1].beat)); }
    else times.push(grid.time(n.beat));
  }
  times.sort((a, b) => a - b);
  let peak = 0;
  for (let i = 0, j = 0; i < times.length; i++) {
    while (times[i] - times[j] > 5) j++;
    peak = Math.max(peak, (i - j + 1) / 5);
  }
  const avg = times.length / Math.max(30, times[times.length - 1] - times[0]);
  const d = 0.7 * peak + 0.3 * avg;
  const k = clamp((d - tier.nps[0]) / (tier.nps[1] - tier.nps[0]), 0, 1);
  return Math.round(tier.levels[0] + k * (tier.levels[1] - tier.levels[0]));
}
