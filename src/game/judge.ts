/**
 * The judge: timing windows, note rules, combo, life and score. Pure: it only sees song times
 * (seconds) and finger positions in sublanes, so tests can drive it directly.
 *
 * Windows (either side of the note):  PERFECT ±41.7 ms (critical taps ±50 ms), GREAT ±83.3 ms,
 * GOOD ±108.3 ms, BAD ±125 ms, beyond that MISS. GREAT keeps the combo; GOOD, BAD and MISS break
 * it. BAD costs 40 life, MISS 80, a dropped hold tick 40; each PERFECT note heals 2, GREAT 1, so
 * longer songs give more room. Life starts at 1000; at 0 the song plays on with the score frozen
 * (LIFE OUT) and a retry is always one tap away.
 *
 * Hold ends: a 'release' end (the default) only asks you to stay on to the end, and a finger may
 * come off whenever after that. A 'timed' end judges the moment the last finger leaves the
 * ribbon against the end, on RELEASE_WINDOWS (1.5× the tap windows): early or late is GREAT,
 * GOOD or BAD; letting go before the window is a MISS, and still holding past it is BAD.
 *
 * Score: each object is worth 1000 × weight (1 a note, 1.5 critical, 0.1 a hold tick) ×
 * PERFECT 1 / GREAT 0.7 / GOOD 0.5 / BAD 0 / MISS 0, plus 1% per 100 combo (up to +10%).
 */
import type { Compiled, Hold, Judgement, Obj } from '../chart/compile.ts';
import { holdSpan } from '../chart/compile.ts';

export const WINDOWS = { perfect: 0.0417, great: 0.0833, good: 0.1083, bad: 0.125 };
export const CRITICAL_PERFECT = 0.05;
/** Timed hold releases: a lift is harder to time than a touch, so 1.5× the tap windows. */
export const RELEASE_SCALE = 1.5;
export const RELEASE_WINDOWS = {
  perfect: WINDOWS.perfect * RELEASE_SCALE, great: WINDOWS.great * RELEASE_SCALE,
  good: WINDOWS.good * RELEASE_SCALE, bad: WINDOWS.bad * RELEASE_SCALE,
};
export const FACTOR: Record<Judgement, number> = { perfect: 1, great: 0.7, good: 0.5, bad: 0, miss: 0 };
/**
 * Life. Damage per mistake is fixed (the reference game's values), and every PERFECT or GREAT
 * note heals a little, so the room for mistakes grows with the song: a 2-minute chart of ~300
 * notes can take about 20 misses spread through otherwise perfect play, a 10-minute chart of ~1,800
 * about 55, and any song outlasts a steady miss rate below ~2.4%. Hold ticks don't heal.
 */
export const LIFE = { start: 1000, max: 1000, miss: 80, bad: 40, tick: 40, healPerfect: 2, healGreat: 1 };
/** Invisible padding around notes, in sublanes: thumbs land a little off. */
export const PAD = 0.75;
/** Extra padding for a finger already on a hold ribbon. */
export const HOLD_PAD = 1.5;
/** A finger off a hold for less than this doesn't lose the next tick. */
export const HOLD_GRACE = 0.15;
const MAX_BONUS = 0.1;

export interface Finger {
  id: number;
  /** Position across the highway in sublanes (0–12; outside = off the edge). */
  lane: number;
  /** In the playing area (not on the pause button, not up in the sky). */
  inZone: boolean;
  /** A finger the browser cancelled a moment ago (still counts for its hold). */
  ghost: boolean;
}

export interface JudgeEvent { obj: Obj; result: Judgement; delta: number; lane: number }

export interface Stats {
  score: number;
  combo: number;
  maxCombo: number;
  life: number;
  lifeOut: boolean;
  counts: Record<Judgement, number>;
  fast: number;
  late: number;
  /** Still all PERFECT so far. */
  allPerfect: boolean;
  /** No GOOD, BAD or MISS so far. */
  fullCombo: boolean;
  judged: number;
  /** Σ weight × factor, for accuracy. */
  earned: number;
  weightSoFar: number;
}

export function classify(delta: number, critical: boolean): Judgement {
  const d = Math.abs(delta);
  if (d <= (critical ? CRITICAL_PERFECT : WINDOWS.perfect)) return 'perfect';
  if (d <= WINDOWS.great) return 'great';
  if (d <= WINDOWS.good) return 'good';
  if (d <= WINDOWS.bad) return 'bad';
  return 'miss';
}

/** A timed hold release, `delta` seconds early (−) or late (+). */
export const classifyRelease = (delta: number): Judgement => classify(delta / RELEASE_SCALE, false);

export const comboBonus = (combo: number) => Math.min(MAX_BONUS, Math.floor(combo / 100) * 0.01);

/** The best score a chart allows: everything PERFECT. */
export function maxScore(c: Compiled): number {
  let s = 0;
  c.objs.forEach((o, i) => { s += Math.round(1000 * o.weight * (1 + comboBonus(i + 1))); });
  return s;
}

export function gradeFor(score: number, max: number): string {
  const r = max > 0 ? score / max : 0;
  return r >= 0.95 ? 'S' : r >= 0.88 ? 'A' : r >= 0.78 ? 'B' : r >= 0.65 ? 'C' : 'D';
}

const inside = (lane: number, o: { lane: number; width: number }, pad: number) => lane >= o.lane - pad && lane <= o.lane + o.width + pad;
const outsideBy = (lane: number, o: { lane: number; width: number }) => (lane < o.lane ? o.lane - lane : lane > o.lane + o.width ? lane - (o.lane + o.width) : 0);
const TIMED = new Set(['tap', 'flick', 'holdStart']);

/** Diagonal flicks point this far off straight up (radians): the arrows are drawn at it. */
export const FLICK_TILT = (40 * Math.PI) / 180;
const FLICK_CONE = Math.cos((55 * Math.PI) / 180);

/**
 * Is a flick with velocity (vx, vy) (screen pixels, y down) the right way for an arrow? Up
 * arrows take any direction. A diagonal takes anything within 55° of its arrow that also
 * leans its way, so a straight-up flick on a diagonal is the wrong way, and so is a
 * flick toward the other side.
 */
export function flickDirOk(dir: Obj['dir'], vx: number, vy: number): boolean {
  if (!dir || dir === 'up') return true;
  const side = dir === 'left' ? -1 : 1;
  const speed = Math.hypot(vx, vy) || 1;
  const along = (vx * side * Math.sin(FLICK_TILT) - vy * Math.cos(FLICK_TILT)) / speed;
  return along >= FLICK_CONE && side * vx > 0.1 * speed;
}

export class Judge {
  readonly c: Compiled;
  readonly stats: Stats;
  onJudge: (e: JudgeEvent) => void = () => {};
  onLifeOut: () => void = () => {};
  /** First object that might still be unjudged (everything before is done). */
  private cursor = 0;
  /** Flick notes a finger has touched down on, waiting for the swipe. */
  private armed = new Map<number, { obj: Obj; downT: number }>();
  /** Traces touched in their window, waiting to be awarded on the beat. */
  private touchedTraces = new Set<Obj>();
  private span = { lane: 0, width: 0 };

  constructor(c: Compiled) {
    this.c = c;
    this.stats = {
      score: 0, combo: 0, maxCombo: 0, life: LIFE.start, lifeOut: false,
      counts: { perfect: 0, great: 0, good: 0, bad: 0, miss: 0 }, fast: 0, late: 0,
      allPerfect: true, fullCombo: true, judged: 0, earned: 0, weightSoFar: 0,
    };
  }

  get done(): boolean { return this.stats.judged >= this.c.objs.length; }

  accuracy(): number {
    return this.c.totalWeight > 0 ? (this.stats.earned / this.c.totalWeight) * 100 : 0;
  }

  // ---- recording ----

  private record(o: Obj, result: Judgement, delta: number, lane: number) {
    if (o.result) return;
    o.result = result;
    o.delta = delta;
    const s = this.stats;
    s.judged++;
    s.counts[result]++;
    s.weightSoFar += o.weight;
    s.earned += o.weight * FACTOR[result];
    if (result !== 'perfect') s.allPerfect = false;
    if (result === 'perfect' || result === 'great') {
      s.combo++;
      if (s.combo > s.maxCombo) s.maxCombo = s.combo;
    } else {
      s.combo = 0;
      s.fullCombo = false;
    }
    if (TIMED.has(o.kind) || (o.kind === 'holdEnd' && (o.style === 'flick' || o.style === 'timed'))) {
      if (result === 'great' || result === 'good' || result === 'bad') { if (delta < 0) s.fast++; else s.late++; }
    }
    if (!s.lifeOut) {
      s.score += Math.round(1000 * o.weight * FACTOR[result] * (1 + comboBonus(s.combo)));
      const cost = result === 'miss' ? (o.kind === 'holdTick' ? LIFE.tick : LIFE.miss) : result === 'bad' ? LIFE.bad : 0;
      if (cost) {
        s.life = Math.max(0, s.life - cost);
        if (s.life === 0) { s.lifeOut = true; this.onLifeOut(); }
      } else if (o.kind !== 'holdTick' && (result === 'perfect' || result === 'great')) {
        s.life = Math.min(LIFE.max, s.life + (result === 'perfect' ? LIFE.healPerfect : LIFE.healGreat));
      }
    }
    this.onJudge({ obj: o, result, delta, lane });
  }

  // ---- fingers ----

  /** A finger touched down. Returns the object it hit, if any. */
  tap(f: Finger, t: number): Obj | null {
    if (!f.inZone) return null;
    let best: Obj | null = null;
    let bestScore = Infinity;
    for (let i = this.cursor; i < this.c.objs.length; i++) {
      const o = this.c.objs[i];
      if (o.t - t > WINDOWS.bad) break;
      if (o.result || t - o.t > WINDOWS.bad) continue;
      const tappable = o.kind === 'tap' || o.kind === 'flick' || (o.kind === 'holdStart' && o.style === 'tap');
      if (!tappable || !inside(f.lane, o, PAD)) continue;
      if (o.kind === 'flick' && this.isArmed(o)) continue;
      // Nearest in time; a finger just outside a note counts a little less than one on it.
      const score = Math.abs(o.t - t) + outsideBy(f.lane, o) * 0.02;
      if (score < bestScore) { bestScore = score; best = o; }
    }
    if (!best) {
      // Not a note: maybe a finger landing on a hold ribbon to pick it back up.
      const h = this.holdUnder(f, t, PAD);
      if (h && h.pointer < 0) h.pointer = f.id;
      return null;
    }
    if (best.kind === 'flick') {
      this.armed.set(f.id, { obj: best, downT: t });
      return best;
    }
    this.record(best, classify(t - best.t, best.critical), t - best.t, f.lane);
    if (best.kind === 'holdStart' && best.hold) {
      best.hold.pointer = f.id;
      best.hold.coveredAt = t;
    }
    return best;
  }

  /** A finger flicked (direction from its velocity). Returns the object judged, if any. */
  flick(f: Finger, t: number, vx: number, vy: number): Obj | null {
    const dirOk = (o: Obj) => flickDirOk(o.dir, vx, vy);
    const judgeFlick = (o: Obj, at: number) => {
      const delta = at - o.t;
      let r = classify(delta, o.critical);
      if (r === 'miss') return false;
      if (!dirOk(o)) { o.wrongDir = true; if (r === 'perfect') r = 'great'; }
      this.record(o, r, delta, f.lane);
      return true;
    };
    // 1. A flick note this finger touched down on: timed from the touch if it was quick.
    const a = this.armed.get(f.id);
    if (a && !a.obj.result) {
      this.armed.delete(f.id);
      const at = t - a.downT < 0.2 ? a.downT : t;
      if (judgeFlick(a.obj, at)) return a.obj;
    }
    // 2. The end of a hold this finger is on.
    for (const h of this.c.holds) {
      if (h.pointer !== f.id || h.end.result || h.end.style !== 'flick') continue;
      if (Math.abs(t - h.end.t) <= WINDOWS.bad && judgeFlick(h.end, t)) return h.end;
    }
    // 3. Sliding into a flick note with a finger that was already down.
    if (!f.inZone) return null;
    for (let i = this.cursor; i < this.c.objs.length; i++) {
      const o = this.c.objs[i];
      if (o.t - t > WINDOWS.bad) break;
      if (o.result || o.kind !== 'flick' || this.isArmed(o) || Math.abs(t - o.t) > WINDOWS.bad) continue;
      if (inside(f.lane, o, PAD) && judgeFlick(o, t)) return o;
    }
    return null;
  }

  /** A finger lifted (or was cancelled) at song time t (if known: it times hold releases). */
  release(f: Finger, ghost: boolean, t?: number): void {
    this.armed.delete(f.id);
    if (ghost) return; // a cancelled finger keeps its hold for a moment (see update)
    for (const h of this.c.holds) {
      // The lift is the moment a ribbon stops being covered, to the millisecond, not the last frame.
      if (t != null && h.covered && !h.end.result && t <= h.t1 + RELEASE_WINDOWS.bad) {
        holdSpan(h, Math.min(t, h.t1), this.span);
        if (h.pointer === f.id || inside(f.lane, this.span, PAD)) h.coveredAt = Math.max(h.coveredAt, t);
      }
      if (h.pointer === f.id) h.pointer = -1;
    }
  }

  /** A new finger takes over a hold from a cancelled one (same thumb, re-reported). */
  handOver(from: number, to: number): void {
    for (const h of this.c.holds) if (h.pointer === from) h.pointer = to;
  }

  private isArmed(o: Obj): boolean {
    for (const a of this.armed.values()) if (a.obj === o) return true;
    return false;
  }

  private holdUnder(f: Finger, t: number, pad: number): Hold | null {
    for (const h of this.c.holds) {
      if (t < h.t0 - WINDOWS.bad || t > h.t1) continue;
      holdSpan(h, t, this.span);
      if (inside(f.lane, this.span, pad)) return h;
    }
    return null;
  }

  // ---- every frame ----

  update(t: number, fingers: Finger[]): void {
    const objs = this.c.objs;

    // Holds: who's on each ribbon.
    for (const h of this.c.holds) {
      if (t < h.t0 - WINDOWS.great || h.end.result) { h.live = false; continue; }
      holdSpan(h, Math.min(t, h.t1), this.span);
      let covered = false;
      for (const f of fingers) {
        if (f.id === h.pointer) { if (inside(f.lane, this.span, HOLD_PAD)) covered = true; }
        else if (!f.ghost && f.inZone && inside(f.lane, this.span, PAD)) {
          covered = true;
          if (h.pointer < 0 && !this.c.holds.some((o) => o !== h && o.pointer === f.id && !o.end.result)) h.pointer = f.id;
        }
      }
      if (h.pointer >= 0 && !fingers.some((f) => f.id === h.pointer)) h.pointer = -1;
      if (covered) h.coveredAt = t;
      h.covered = covered;
      h.live = covered && t >= h.t0 - WINDOWS.perfect;
    }

    for (let i = this.cursor; i < objs.length; i++) {
      const o = objs[i];
      if (o.t - t > WINDOWS.bad) break;
      if (o.result) continue;
      const late = t - o.t;
      switch (o.kind) {
        case 'tap':
        case 'flick':
          if (late > WINDOWS.bad) {
            this.record(o, 'miss', late, o.lane + o.width / 2);
            for (const [id, a] of this.armed) if (a.obj === o) this.armed.delete(id);
          }
          break;
        case 'holdStart':
          if (o.style === 'trace') {
            if (late >= -WINDOWS.great && t - o.hold!.coveredAt < 0.02) this.touchedTraces.add(o);
            if (this.touchedTraces.has(o) && late >= 0) { this.touchedTraces.delete(o); this.record(o, 'perfect', 0, o.lane + o.width / 2); }
            else if (late > WINDOWS.great) this.record(o, 'miss', late, o.lane + o.width / 2);
          } else if (late > WINDOWS.bad) this.record(o, 'miss', late, o.lane + o.width / 2);
          break;
        case 'trace': {
          if (late >= -WINDOWS.great && fingers.some((f) => !f.ghost && f.inZone && inside(f.lane, o, PAD))) this.touchedTraces.add(o);
          if (this.touchedTraces.has(o) && late >= 0) { this.touchedTraces.delete(o); this.record(o, 'perfect', 0, o.lane + o.width / 2); }
          else if (late > WINDOWS.great) { this.touchedTraces.delete(o); this.record(o, 'miss', late, o.lane + o.width / 2); }
          break;
        }
        case 'holdTick':
          if (late >= 0) this.record(o, t - o.hold!.coveredAt <= HOLD_GRACE ? 'perfect' : 'miss', 0, o.lane + o.width / 2);
          break;
        case 'holdEnd': {
          const h = o.hold!;
          if (o.style === 'flick') {
            if (late > WINDOWS.bad) { this.record(o, 'miss', late, o.lane + o.width / 2); h.pointer = -1; }
          } else if (o.style === 'timed') {
            // Judged on the lift: the moment no finger covers the ribbon any more.
            const RW = RELEASE_WINDOWS;
            if (h.covered) {
              if (late > RW.bad) { this.record(o, 'bad', RW.bad, o.lane + o.width / 2); h.pointer = -1; }
            } else if (h.coveredAt >= o.t - RW.bad) {
              const d = h.coveredAt - o.t;
              this.record(o, classifyRelease(d), d, o.lane + o.width / 2);
              h.pointer = -1;
            } else if (late > RW.bad) { this.record(o, 'miss', late, o.lane + o.width / 2); h.pointer = -1; }
          } else if (late >= 0) {
            // No punishing release: covered up to (nearly) the end is PERFECT.
            this.record(o, o.t - h.coveredAt <= HOLD_GRACE ? 'perfect' : 'miss', 0, o.lane + o.width / 2);
            h.pointer = -1;
          }
          break;
        }
      }
    }
    while (this.cursor < objs.length && objs[this.cursor].result) this.cursor++;
  }
}
