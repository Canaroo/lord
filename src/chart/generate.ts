/**
 * Chart generator: rhythm analysis (a pack song's composition, or an imported MP3) → a
 * 12-sublane chart for one difficulty.
 *
 * 1. Grid: the song's beats, split into 16ths. Onsets snap to it (off-grid sounds are dropped).
 * 2. Pick: per difficulty, which grid positions get a note (strength thresholds per beat,
 *    8th and 16th; a minimum gap; a cap on notes per second).
 * 3. Hands: two thumbs/hands. Quick notes alternate hands, slower ones follow the melody's
 *    pitch (low = left, high = right); while one hand holds, the other plays everything else.
 * 4. Types: holds on sustained sounds (sliding toward the next note on harder tiers, with
 *    waypoints and width changes on Expert/Master), flicks at phrase ends, chords on strong
 *    accents, criticals on chorus downbeats, trace streams on fast quiet runs (Master), holds
 *    that end in a flick or a trace.
 *
 * Pure and deterministic: the same input gives the same chart (seeded by song + difficulty).
 */
import type { Analysis, Onset } from '../songs/pack.js';
import type { BpmEvent, ChartFile, ChartNote, Difficulty, FlickDir, HoldNote, Span, Waypoint } from './schema.ts';
import { FORMAT, SUBLANES } from './schema.ts';

export interface SectionInfo { start: number; end: number; kind: 'intro' | 'verse' | 'chorus' | 'solo' | 'outro' | 'other' }

export interface GenInput {
  song: string;
  title?: string;
  analysis: Analysis;
  /** Song sections in beats (pack songs). MP3s get fever spans from their energy instead. */
  sections?: SectionInfo[];
}

interface Tier {
  /** Strength needed on a beat, an 8th, a 16th. */
  thr: [number, number, number];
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
  /** Chance a fast run becomes a trace sweep. */
  traces: number;
  /** Chance a free bar start becomes a sliding hold. */
  slideBar: number;
  holdEndFlick: number;
  holdEndTrace: number;
  maxJump: number;
  /** Beats between holds, flicks and chords (so each stays special). */
  cool: { hold: number; flick: number; chord: number; trace: number };
  levels: [number, number];
  nps: [number, number];
}

export const TIERS: Record<Difficulty, Tier> = {
  easy: {
    thr: [0.3, 0.97, 9], minGap: 0.42, maxNps: 2.4, widths: [4, 6], holdMin: 0.7, holdShare: 0.3, holdMax: 4,
    slide: 0, flick: 0.35, dirFlicks: 0, chordThr: 9, traces: 0, slideBar: 0, holdEndFlick: 0, holdEndTrace: 0, maxJump: 4,
    cool: { hold: 4, flick: 6, chord: 99, trace: 99 },
    levels: [5, 9], nps: [0.8, 2.2],
  },
  normal: {
    thr: [0.22, 0.6, 9], minGap: 0.27, maxNps: 3.8, widths: [3, 4], holdMin: 0.55, holdShare: 0.35, holdMax: 4,
    slide: 1, flick: 0.45, dirFlicks: 0, chordThr: 1.5, traces: 0, slideBar: 0, holdEndFlick: 0.1, holdEndTrace: 0, maxJump: 5,
    cool: { hold: 4, flick: 4, chord: 8, trace: 99 },
    levels: [10, 15], nps: [1.5, 3.6],
  },
  hard: {
    thr: [0.12, 0.33, 0.8], minGap: 0.165, maxNps: 5.6, widths: [3, 3], holdMin: 0.45, holdShare: 0.4, holdMax: 4,
    slide: 2, flick: 0.55, dirFlicks: 0.3, chordThr: 0.98, traces: 0, slideBar: 0.3, holdEndFlick: 0.25, holdEndTrace: 0, maxJump: 6,
    cool: { hold: 3, flick: 2, chord: 4, trace: 24 },
    levels: [16, 22], nps: [2.5, 5.5],
  },
  expert: {
    thr: [0.08, 0.2, 0.45], minGap: 0.12, maxNps: 7.6, widths: [2, 3], holdMin: 0.4, holdShare: 0.45, holdMax: 6,
    slide: 3, flick: 0.6, dirFlicks: 0.6, chordThr: 0.9, traces: 0.55, slideBar: 0.6, holdEndFlick: 0.3, holdEndTrace: 0.1, maxJump: 8,
    cool: { hold: 2.5, flick: 1.5, chord: 2, trace: 10 },
    levels: [22, 28], nps: [3.5, 7.5],
  },
  master: {
    thr: [0.05, 0.12, 0.22], minGap: 0.092, maxNps: 9.8, widths: [2, 3], holdMin: 0.36, holdShare: 0.5, holdMax: 8,
    slide: 3, flick: 0.7, dirFlicks: 0.75, chordThr: 0.82, traces: 0.75, slideBar: 0.6, holdEndFlick: 0.35, holdEndTrace: 0.12, maxJump: 10,
    cool: { hold: 2, flick: 1, chord: 1.5, trace: 6 },
    levels: [26, 33], nps: [4.5, 9.5],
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
    const crash = b[4] > 0.9 && b[3] > 0.5 && o.s > 0.85;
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

function pick(all: Cell[], tier: Tier): Cell[] {
  const thrFor = (q: number) => (q % 4 === 0 ? tier.thr[0] : q % 2 === 0 ? tier.thr[1] : tier.thr[2]);
  const out: Cell[] = [];
  for (const c of all) {
    if (c.s < thrFor(c.q)) continue;
    const last = out[out.length - 1];
    if (last && c.t - last.t < tier.minGap) {
      // Keep whichever matters more: the downbeat, then the stronger sound.
      const rank = (x: Cell) => x.s + (x.q % 4 === 0 ? 0.3 : x.q % 2 === 0 ? 0.1 : 0);
      if (rank(c) > rank(last) + 0.05) out[out.length - 1] = c;
      continue;
    }
    out.push(c);
  }
  // Cap the density: in any 2-second window, drop the weakest off-beat notes.
  const cap = Math.max(2, Math.floor(tier.maxNps * 2));
  let changed = true;
  while (changed) {
    changed = false;
    for (let i = 0, j = 0; i < out.length; i++) {
      while (out[i].t - out[j].t > 2) j++;
      if (i - j + 1 > cap) {
        let worst = j, ws = Infinity;
        for (let k = j; k <= i; k++) {
          const sc = out[k].s + (out[k].q % 4 === 0 ? 0.5 : out[k].q % 2 === 0 ? 0.2 : 0);
          if (sc < ws) { ws = sc; worst = k; }
        }
        out.splice(worst, 1);
        changed = true;
        break;
      }
    }
  }
  return out;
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

export function generate(input: GenInput, difficulty: Difficulty): ChartFile {
  const tier = TIERS[difficulty];
  const grid = new BeatGrid(input.analysis.beats);
  const all = forTier(cells(input.analysis, grid));
  const sigs = barSignatures(all);
  const picked = repeatBars(all, pick(all, tier), sigs);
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
  type Fate = 'hold' | 'skip' | 'note' | 'chord';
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
  let prevNote: { beat: number; center: number; sound: string; stay: number } | null = null;
  let lastHold = -99, lastFlick = -99, lastChord = -99, lastTraceHold = -99;
  let i = 0;

  const half = SUBLANES / 2;
  // Each hand owns its half of the highway (left thumb 0–6, right thumb 6–12) and reaches
  // a little past the centre line for its highest / lowest notes, so the middle is used, not lived in.
  const REACH = 1.5;
  const region = (h: number, w: number): [number, number] => (h === 0 ? [w / 2, Math.max(w / 2, half + REACH - w / 2)] : [Math.min(SUBLANES - w / 2, half - REACH + w / 2), SUBLANES - w / 2]);
  const laneFor = (center: number, w: number) => clamp(Math.round(center - w / 2), 0, SUBLANES - w);
  /** Where in a hand's half a pitch sits: low notes to the left, high to the right. */
  const pitchSpot = (h: number, w: number, pitch: number) => { const [lo, hi] = region(h, w); return lo + (hi - lo) * pitchRank(pitch); };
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
    const sec = sectionAt(c.beat);
    const sectionStart = sectionStarts.has(c.beat) && c.beat > 0;
    const chorusStart = sectionStart && sec?.kind === 'chorus';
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

    // Chords: strong accents, section starts. Both hands, mirrored.
    // Expert/Master also slide on bar starts every so often, sustained sound or not.
    const slideBar = tier.slideBar > 0 && c.q % 16 === 0 && c.beat - lastHold >= (tier.slide >= 3 ? 6 : 8) && freeHands.length === 2 && r() < tier.slideBar;
    const chord = !slideBar && freeHands.length === 2 && (was !== undefined ? was === 'chord' : c.beat - lastChord >= tier.cool.chord && (
      (c.s >= tier.chordThr && (c.q % 16 === 0 || c.crash || (tier.cool.chord <= 2 && c.q % 8 === 0))) ||
      (sectionStart && tier.chordThr < 2)
    ) && c.t - prevT > tier.minGap * 1.5 && gapAfter > tier.minGap * 1.5);

    // Traces: a quiet fast run swept by one finger, Expert/Master only, one run per section.
    // A run: notes an 8th or closer, not too loud (accents stay taps), 4 to 8 long.
    const quiet = difficulty === 'master' ? 0.85 : 0.75;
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
    const critical = chorusStart || (!next) || (c.crash && c.s > 0.97 && r() < (difficulty === 'easy' ? 0.2 : 0.35));

    // A hold, on a sound that rings.
    const ringBeats = c.d / Math.max(0.2, grid.time(c.beat + 1) - grid.time(c.beat));
    const holdRoom = tier.slide >= 2 ? freeHands.length === 2 : beatsAfter >= 1;
    const canHold = !chord && (was !== undefined ? was === 'hold' && (slideBar || holdRoom) :
      c.beat - lastHold >= tier.cool.hold && (slideBar || (c.d >= tier.holdMin && r() < tier.holdShare && holdRoom)));
    if (canHold) {
      let lenBeats = clamp(r4(Math.min(slideBar && ringBeats < 2 ? 2 + Math.floor(r() * 2) : ringBeats, tier.holdMax)), 0.5, tier.holdMax);
      // Easy and Normal: nothing else during a hold, so it may not run into the next note.
      if (tier.slide <= 1) lenBeats = Math.min(lenBeats, Math.max(0.5, r4(beatsAfter - 0.75)));
      const endBeat = c.beat + lenBeats;
      const endT = grid.time(endBeat);
      const lane0 = place(h, c, w, r);
      placed(c, lane0, w);
      const wps: Waypoint[] = [{ beat: c.beat, lane: lane0, width: w }];
      // The next note this hand might play after the hold: the ribbon leads toward it.
      const after = picked.find((x) => x.beat > endBeat + 0.2);
      const [lo, hi] = region(h, w);
      let targetCenter = lane0 + w / 2;
      if (tier.slide >= 1) {
        const want = after ? pitchSpot(h, w, after.pitch) : (lo + hi) / 2;
        const reach = tier.slide === 1 ? 2 : tier.slide === 2 ? 4 : 6;
        targetCenter = clamp(lane0 + w / 2 + clamp(want - (lane0 + w / 2), -reach, reach), lo, hi);
        if (Math.abs(targetCenter - (lane0 + w / 2)) < 1 && tier.slide >= 2 && lenBeats >= 1) targetCenter = clamp(targetCenter + (r() < 0.5 ? -2 : 2), lo, hi);
      }
      if (tier.slide >= 3 && lenBeats >= 1.5) {
        // Expert/Master: bend through a middle waypoint, and change width along the way.
        const midBeat = r4(c.beat + lenBeats / 2);
        const swing = (r() < 0.5 ? -1 : 1) * (1 + Math.floor(r() * 3));
        const midW = clamp(w + (r() < 0.5 ? 1 : -1), 2, 4);
        const midCenter = clamp((lane0 + w / 2 + targetCenter) / 2 + swing, lo, hi);
        wps[0].ease = 'inOut';
        wps.push({ beat: midBeat, lane: laneFor(midCenter, midW), width: midW, ease: 'inOut', tick: true });
      } else if (tier.slide >= 2) wps[0].ease = r() < 0.5 ? 'out' : 'inOut';
      const endW = tier.slide >= 3 ? clamp(w + (r() < 0.4 ? -1 : 0), 2, 4) : w;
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
      if (difficulty === 'master' && c.beat - lastTraceHold >= 64 && r() < 0.05 && c.s < 0.6) { hold.start = 'trace'; lastTraceHold = c.beat; }
      notes.push(hold);
      remember(c, 'hold');
      lastHold = c.beat;
      if (hold.end === 'flick') lastFlick = endBeat;
      const last = wps[wps.length - 1];
      holdSpans.push({ h, t0: c.t, t1: endT, lane0, lane1: last.lane, width: Math.max(w, endW) });
      hands[h].busyUntil = endT + 0.08;
      hands[h].center = last.lane + last.width / 2;
      hands[h].lastT = endT;
      prevHand = h; prevT = c.t; prevPitch = c.pitch;
      // Easy/Normal: drop whatever the hold covers.
      if (tier.slide <= 1) { while (i + 1 < picked.length && picked[i + 1].t <= endT + 0.2) { i++; remember(picked[i], 'skip'); } }
      i++;
      continue;
    }

    // Flicks: at the end of a phrase (a gap after), or a section's last note.
    const crossesPhrase = !!next && Math.floor(next.beat / 8) > Math.floor(c.beat / 8);
    const phraseEnd = beatsAfter >= 1.5 || (crossesPhrase && beatsAfter >= 0.75);
    const backbeat = tier.cool.flick <= 1.5 && (c.q % 16 === 12 || (difficulty === 'master' && c.q % 8 === 4)) && beatsAfter >= 0.5 && r() < 0.35;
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

  // The finale: Master ends on a full-width critical flick.
  if (difficulty === 'master' && notes.length) {
    const last = notes[notes.length - 1];
    if (last.type === 'tap' || last.type === 'flick') {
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
