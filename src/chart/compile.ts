/**
 * Turns a ChartFile (beats) into what the game plays (seconds): a tempo map, every judged
 * object in time order, hold ribbons with their ticks, and chord groups.
 */
import type { BpmEvent, ChartFile, Ease, FlickDir, HoldNote, Span } from './schema.ts';
import { SUBLANES } from './schema.ts';

export type Kind = 'tap' | 'flick' | 'trace' | 'holdStart' | 'holdTick' | 'holdEnd';
export type Judgement = 'perfect' | 'great' | 'good' | 'bad' | 'miss';

export interface Obj {
  id: number;
  kind: Kind;
  t: number;
  beat: number;
  lane: number;
  width: number;
  critical: boolean;
  /** Flicks and flick-ended holds. */
  dir?: FlickDir;
  /** holdStart: started by a trace instead of a tap. holdEnd: 'release' | 'timed' | 'trace' | 'flick'. */
  style?: 'tap' | 'trace' | 'release' | 'timed' | 'flick';
  hold?: Hold;
  /** Score weight: 1 a note, 1.5 critical, 0.1 a hold tick. */
  weight: number;
  /** Index of the chord this object belongs to, or -1. */
  chord: number;
  // ---- set while playing ----
  result: Judgement | null;
  /** Seconds early (−) or late (+) for timed judgements. */
  delta: number;
  wrongDir: boolean;
}

export interface Point { t: number; beat: number; lane: number; width: number; ease: Ease; tick: boolean }

export interface Hold {
  id: number;
  critical: boolean;
  pts: Point[];
  t0: number;
  t1: number;
  start: Obj;
  end: Obj;
  ticks: Obj[];
  // ---- set while playing ----
  /** The pointer holding it, or -1. */
  pointer: number;
  /** Song time the ribbon was last covered by a finger. */
  coveredAt: number;
  /** Covered right now (for drawing). */
  live: boolean;
  /** Covered by a finger on the last update (timed releases watch for it to end). */
  covered: boolean;
}

export interface Chord { t: number; left: number; right: number; members: Obj[] }

export interface Compiled {
  chart: ChartFile;
  tempo: TempoMap;
  objs: Obj[];
  holds: Hold[];
  chords: Chord[];
  fever: { t0: number; t1: number }[];
  cues: { t: number; text: string }[];
  /** Song time when the last object is done. */
  lastT: number;
  /** Song time to stop the audio, if the chart is an excerpt. */
  endT: number | null;
  /** Sum of weights: the score's denominator. */
  totalWeight: number;
}

// ---- tempo -----------------------------------------------------------------------------------

export class TempoMap {
  readonly offset: number;
  private readonly beats: number[];
  private readonly times: number[];
  private readonly spb: number[];

  constructor(events: BpmEvent[], offset: number) {
    const ev = [...events].sort((a, b) => a.beat - b.beat);
    if (!ev.length || ev[0].beat > 0) ev.unshift({ beat: 0, bpm: ev.length ? ev[0].bpm : 120 });
    this.offset = offset;
    this.beats = [];
    this.times = [];
    this.spb = [];
    let t = offset;
    for (let i = 0; i < ev.length; i++) {
      if (i > 0) t += (ev[i].beat - ev[i - 1].beat) * this.spb[i - 1];
      this.beats.push(ev[i].beat);
      this.times.push(t);
      this.spb.push(60 / ev[i].bpm);
    }
  }

  private seg(arr: number[], v: number): number {
    let lo = 0, hi = arr.length - 1;
    if (v <= arr[0]) return 0;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (arr[mid] <= v) lo = mid; else hi = mid - 1;
    }
    return lo;
  }

  /** Seconds into the audio for a beat. */
  time(beat: number): number {
    const i = this.seg(this.beats, beat);
    return this.times[i] + (beat - this.beats[i]) * this.spb[i];
  }

  /** Beat for a time (seconds into the audio). */
  beat(time: number): number {
    const i = this.seg(this.times, time);
    return this.beats[i] + (time - this.times[i]) / this.spb[i];
  }

  /** Seconds per beat at a beat. */
  secondsPerBeat(beat: number): number { return this.spb[this.seg(this.beats, beat)]; }
}

// ---- ribbons ---------------------------------------------------------------------------------

export function ease(kind: Ease, k: number): number {
  switch (kind) {
    case 'in': return k * k;
    case 'out': return 1 - (1 - k) * (1 - k);
    case 'inOut': return k < 0.5 ? 2 * k * k : 1 - 2 * (1 - k) * (1 - k);
    default: return k;
  }
}

/** Where a hold's ribbon is at time t: left edge and width, in sublanes (fractional). */
export function holdSpan(h: Hold, t: number, out: { lane: number; width: number } = { lane: 0, width: 0 }) {
  const p = h.pts;
  if (t <= p[0].t) { out.lane = p[0].lane; out.width = p[0].width; return out; }
  const last = p[p.length - 1];
  if (t >= last.t) { out.lane = last.lane; out.width = last.width; return out; }
  let i = 0;
  while (i < p.length - 2 && p[i + 1].t <= t) i++;
  const a = p[i], b = p[i + 1];
  const k = ease(a.ease, (t - a.t) / Math.max(1e-6, b.t - a.t));
  out.lane = a.lane + (b.lane - a.lane) * k;
  out.width = a.width + (b.width - a.width) * k;
  return out;
}

// ---- compile -----------------------------------------------------------------------------------

const CHORD_EPS = 0.002;

function makeObj(id: number, kind: Kind, t: number, beat: number, lane: number, width: number, critical: boolean, weight: number): Obj {
  return { id, kind, t, beat, lane, width, critical, weight, chord: -1, result: null, delta: 0, wrongDir: false };
}

export function compile(chart: ChartFile): Compiled {
  const tempo = new TempoMap(chart.bpmEvents, chart.offset);
  const objs: Obj[] = [];
  const holds: Hold[] = [];
  let id = 0;
  const w = (critical: boolean) => (critical ? 1.5 : 1);

  for (const n of chart.notes) {
    if (n.type === 'hold') {
      holds.push(compileHold(n, holds.length, tempo, () => id++, objs, w));
      continue;
    }
    const crit = !!n.critical;
    const o = makeObj(id++, n.type, tempo.time(n.beat), n.beat, n.lane, n.width, crit, w(crit));
    if (n.type === 'flick') o.dir = n.dir;
    objs.push(o);
  }
  objs.sort((a, b) => a.t - b.t || a.lane - b.lane);

  // Chords: objects (not ticks) that land together.
  const chords: Chord[] = [];
  const heads = objs.filter((o) => o.kind !== 'holdTick');
  for (let i = 0; i < heads.length;) {
    let j = i + 1;
    while (j < heads.length && heads[j].t - heads[i].t < CHORD_EPS) j++;
    if (j - i >= 2) {
      const group = heads.slice(i, j);
      const c: Chord = {
        t: heads[i].t,
        left: Math.min(...group.map((o) => o.lane + o.width)),
        right: Math.max(...group.map((o) => o.lane)),
        members: group,
      };
      // Only draw a bar when there's a gap between the notes to bridge.
      if (c.right > c.left - 0.01) {
        for (const o of group) o.chord = chords.length;
        chords.push(c);
      }
    }
    i = j;
  }

  const span = (s: Span) => ({ t0: tempo.time(s.start), t1: tempo.time(s.end) });
  const lastT = objs.length ? objs[objs.length - 1].t : 0;
  return {
    chart,
    tempo,
    objs,
    holds,
    chords,
    fever: (chart.fever || []).map(span),
    cues: (chart.cues || []).map((c) => ({ t: tempo.time(c.beat), text: c.text })),
    lastT,
    endT: chart.endBeat != null ? tempo.time(chart.endBeat) : null,
    totalWeight: objs.reduce((s, o) => s + o.weight, 0),
  };
}

function compileHold(n: HoldNote, index: number, tempo: TempoMap, nextId: () => number, objs: Obj[], w: (c: boolean) => number): Hold {
  const crit = !!n.critical;
  const pts: Point[] = n.waypoints.map((p) => ({
    t: tempo.time(p.beat), beat: p.beat, lane: p.lane, width: p.width, ease: p.ease || 'linear', tick: !!p.tick,
  }));
  const first = pts[0], last = pts[pts.length - 1];
  const start = makeObj(nextId(), 'holdStart', first.t, first.beat, first.lane, first.width, crit, w(crit));
  start.style = n.start === 'trace' ? 'trace' : 'tap';
  const endStyle = n.end || 'release';
  const end = makeObj(nextId(), 'holdEnd', last.t, last.beat, last.lane, last.width, crit, w(crit));
  end.style = endStyle === 'flick' || endStyle === 'trace' || endStyle === 'timed' ? endStyle : 'release';
  if (endStyle === 'flick') end.dir = n.endDir || 'up';
  const hold: Hold = { id: index, critical: crit, pts, t0: first.t, t1: last.t, start, end, ticks: [], pointer: -1, coveredAt: -Infinity, live: false, covered: false };
  start.hold = hold;
  end.hold = hold;

  // Ticks every half beat, and at waypoints marked as ticks; none too close to the ends.
  const beats = new Set<number>();
  for (let b = Math.ceil(first.beat * 2 + 1e-6) / 2; b < last.beat - 0.24; b += 0.5) {
    if (b > first.beat + 0.24) beats.add(+b.toFixed(4));
  }
  for (const p of pts.slice(1, -1)) if (p.tick) beats.add(+p.beat.toFixed(4));
  const span = { lane: 0, width: 0 };
  for (const b of [...beats].sort((x, y) => x - y)) {
    const t = tempo.time(b);
    holdSpan(hold, t, span);
    const tick = makeObj(nextId(), 'holdTick', t, b, span.lane, span.width, crit, crit ? 0.15 : 0.1);
    tick.hold = hold;
    hold.ticks.push(tick);
  }
  objs.push(start, ...hold.ticks, end);
  return hold;
}

/** Reset every play-time field, for a retry. */
export function resetCompiled(c: Compiled): void {
  for (const o of c.objs) { o.result = null; o.delta = 0; o.wrongDir = false; }
  for (const h of c.holds) { h.pointer = -1; h.coveredAt = -Infinity; h.live = false; h.covered = false; }
}

export const clampLane = (lane: number, width: number) => Math.max(0, Math.min(SUBLANES - width, lane));
