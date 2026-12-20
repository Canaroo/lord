/**
 * One play of one chart: wires the clock, music, fingers, judge and renderer together.
 *
 * Timing: the song is scheduled on the AudioContext, the clock maps "now" to the heard song
 * position, every touch is judged at its own event timestamp, and every frame draws the notes
 * where they are at the frame's timestamp. Nothing accumulates frame deltas, so there's no drift.
 *
 * Pause (button, Back, app switch, screen lock, an iOS audio interruption, turning the phone
 * upright) stops the music; resume rewinds 1.5 s and counts 3-2-1 back in, in time.
 */
import type { Compiled, Judgement, Obj } from '../chart/compile.ts';
import { resetCompiled } from '../chart/compile.ts';
import * as Audio from '../engine/audio.ts';
import { SongClock } from '../engine/clock.ts';
import type { Flick, Track } from '../engine/input.ts';
import { GHOST_MS } from '../engine/input.ts';
import type { Layout } from '../render/geometry.ts';
import { inPause, laneAtX, travelTime } from '../render/geometry.ts';
import type { FingerView, Renderer } from '../render/renderer.ts';
import type { Settings } from '../state/save.ts';
import type { Finger, JudgeEvent } from './judge.ts';
import { Judge, gradeFor, maxScore } from './judge.ts';

export interface RunResult {
  score: number;
  maxScore: number;
  accuracy: number;
  grade: string;
  counts: Record<Judgement, number>;
  fast: number;
  late: number;
  maxCombo: number;
  fullCombo: boolean;
  allPerfect: boolean;
  lifeOut: boolean;
  objects: number;
}

export interface SessionOptions {
  compiled: Compiled;
  music: AudioBuffer;
  settings: Settings;
  renderer: Renderer;
  title: string;
  label: string;
  onFinish(r: RunResult): void;
  onPause(paused: boolean): void;
  onLifeOut(): void;
  onJudge?(e: JudgeEvent): void;
  /** Calibration: no life out, no end screen. */
  practice?: boolean;
}

const REWIND = 1.5;
/** At least this much lead-in before the first note: room for the title banner. */
const LEAD_MIN = 2.8;

export class Session {
  readonly o: SessionOptions;
  readonly judge: Judge;
  readonly clock: SongClock;
  readonly max: number;
  private music = new Audio.MusicPlayer();
  private travel: number;
  private raf = 0;
  private running = false;
  paused = false;
  private pausedT = 0;
  private pausedAudio = 0;
  private resumeUntil = -Infinity;
  private fever = 0;
  private finished = false;
  private lastT = -Infinity;
  private fingers = new Map<number, Track>();
  private ghosts = new Map<number, Track>();
  private fingerList: Finger[] = [];
  private fingerViews: FingerView[] = [];
  private offState: () => void;
  private finishT: number;
  /** For tests and the debug hook: the song time of the last frame. */
  frameT = -Infinity;
  /**
   * How far ahead of the frame's time the notes are drawn, seconds: one display frame. A frame
   * started at rAF time ts reaches the screen about a frame later, so drawing it for ts would
   * show every note a frame behind the music it's judged against.
   */
  displayLead = 1 / 60;
  private lastTs = 0;

  constructor(o: SessionOptions) {
    this.o = o;
    resetCompiled(o.compiled);
    this.judge = new Judge(o.compiled);
    this.clock = new SongClock(Audio.context());
    this.clock.offset = o.settings.offsetMs / 1000;
    this.travel = travelTime(o.settings.speed);
    this.max = maxScore(o.compiled);
    this.finishT = Math.min(o.compiled.endT ?? Infinity, o.music.duration - 0.05, o.compiled.lastT + 1.2);
    this.finishT = Math.max(this.finishT, o.compiled.lastT + 0.5);
    this.judge.onJudge = (e) => this.judged(e);
    this.judge.onLifeOut = () => { if (!o.practice) o.onLifeOut(); };
    this.offState = Audio.onState((state) => { if (state !== 'running' && this.running && !this.paused) this.pause(); });
  }

  get layout(): Layout { return this.o.renderer.L; }

  start(): void {
    const ctx = Audio.context();
    const first = this.o.compiled.objs.length ? this.o.compiled.objs[0].t : 0;
    // Enough lead for the first notes to come all the way down the highway.
    const lead = Math.max(LEAD_MIN, this.travel + 0.6 - first);
    const when = ctx.currentTime + 0.12;
    this.clock.startAt = when + lead;
    this.clock.reset();
    this.music.start(this.o.music, when, -lead);
    this.o.renderer.reset();
    this.running = true;
    this.raf = requestAnimationFrame(this.frame);
  }

  /** Speed or offset changed (calibration): apply at once. */
  retune(settings: Settings): void {
    this.clock.offset = settings.offsetMs / 1000;
    this.travel = travelTime(settings.speed);
  }

  pause(): void {
    if (!this.running || this.paused || this.finished) return;
    const now = performance.now();
    this.pausedT = this.clock.songTime(now);
    this.pausedAudio = this.pausedT + this.clock.offset;
    this.music.stop();
    this.paused = true;
    this.clearFingers(now);
    this.o.onPause(true);
  }

  resume(): void {
    if (!this.running || !this.paused) return;
    Audio.unlock();
    const ctx = Audio.context();
    const go = () => {
      const when = ctx.currentTime + 0.08;
      const from = this.pausedAudio - REWIND;
      this.clock.startAt = when - from;
      this.clock.reset();
      this.music.start(this.o.music, when, from);
      this.resumeUntil = this.pausedT;
      this.paused = false;
      this.o.onPause(false);
    };
    if (ctx.state === 'running') go();
    else ctx.resume().then(go).catch(() => {});
  }

  quit(): void {
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.music.stop();
    this.offState();
  }

  // ---- fingers ----

  private finger(tr: Track, ghost = false): Finger {
    const L = this.layout;
    return { id: tr.id, lane: laneAtX(L, tr.x), inZone: tr.y >= L.zoneTop && !inPause(L, tr.x, tr.y), ghost };
  }

  down(tr: Track, ts: number): void {
    if (!this.running) return;
    if (inPause(this.layout, tr.x, tr.y)) { if (!this.paused) this.pause(); return; }
    if (this.paused) return;
    this.fingers.set(tr.id, tr);
    const f = this.finger(tr);
    // The same thumb, reported again after the browser cancelled it: it keeps its hold.
    for (const [id, gh] of this.ghosts) {
      if (gh.ghostUntil >= ts && Math.abs(laneAtX(this.layout, gh.x) - f.lane) < 2.5) {
        this.judge.handOver(id, tr.id);
        this.ghosts.delete(id);
        break;
      }
    }
    const t = this.clock.songTime(ts);
    if (f.inZone) this.o.renderer.touch(f.lane);
    const hit = this.judge.tap(f, t);
    if (hit && hit.kind !== 'flick') this.sound(hit, hit.result!);
  }

  move(tr: Track, ts: number, flick: Flick | null): void {
    if (!this.running || this.paused || !flick) return;
    const obj = this.judge.flick(this.finger(tr), this.clock.songTime(ts), flick.vx, flick.vy);
    if (obj) {
      Audio.play('flick');
      if (obj.critical) Audio.play('critical', 0, 0.8);
    }
  }

  up(tr: Track, ts: number, cancelled: boolean): void {
    this.fingers.delete(tr.id);
    if (!this.running) return;
    this.judge.release(this.finger(tr), cancelled, this.clock.songTime(ts));
    if (cancelled) { tr.ghostUntil = ts + GHOST_MS; this.ghosts.set(tr.id, tr); }
  }

  private clearFingers(now: number) {
    for (const tr of this.fingers.values()) this.judge.release(this.finger(tr), false);
    this.fingers.clear();
    this.ghosts.clear();
    void now;
  }

  private sound(o: Obj, r: Judgement) {
    if (r === 'miss') return;
    if (o.critical && o.kind !== 'holdTick') Audio.play('critical');
    else if (o.kind === 'holdTick') Audio.play('tick');
    else if (o.kind === 'trace' || (o.kind === 'holdStart' && o.style === 'trace')) Audio.play('trace');
    else if (o.kind === 'holdEnd') Audio.play('release');
    else Audio.play(r === 'perfect' ? 'tap' : r === 'great' ? 'great' : 'good');
  }

  private judged(e: JudgeEvent) {
    const r = this.o.renderer;
    const now = performance.now() / 1000;
    r.hit(e.obj, e.result, e.lane);
    if (e.obj.kind !== 'holdTick' || e.result === 'miss') r.judgement(e.result, e.delta, e.obj.wrongDir, this.o.settings.fastLate, now);
    if (e.result === 'perfect' || e.result === 'great') r.comboPop(now);
    // Sounds for what the frame judged (taps and flicks sound from their own handlers).
    const k = e.obj.kind;
    if (k === 'trace' || k === 'holdTick' || (k === 'holdEnd' && e.obj.style !== 'flick') || (k === 'holdStart' && e.obj.style === 'trace')) this.sound(e.obj, e.result);
    if (this.o.settings.haptics && typeof navigator.vibrate === 'function') this.buzz(e);
    if (this.o.onJudge) this.o.onJudge(e);
  }

  /** A short buzz for a hit (Android; iPhone browsers have no vibration). Ticks stay silent. */
  private buzz(e: JudgeEvent) {
    const o = e.obj;
    if (o.kind === 'holdTick' && e.result !== 'miss') return;
    const flick = o.kind === 'flick' || (o.kind === 'holdEnd' && o.style === 'flick');
    const ms = e.result === 'miss' ? 35 : e.result === 'bad' || e.result === 'good' ? 6 : flick ? 18 : o.critical ? 14 : 9;
    try { navigator.vibrate(ms); } catch { /* not allowed */ }
  }

  // ---- frames ----

  private frame = (ts: number) => {
    if (!this.running) return;
    this.raf = requestAnimationFrame(this.frame);
    const perf = performance.now();
    const c = this.o.compiled;
    // The frame interval, smoothed (60, 90 or 120 Hz screens; ignores stalls and duplicates).
    const gap = ts - this.lastTs;
    if (this.lastTs && gap > 4 && gap < 50) this.displayLead += (gap / 1000 - this.displayLead) * 0.05;
    this.lastTs = ts;
    let t: number;
    if (this.paused) t = this.pausedT;
    else {
      this.clock.sample(perf);
      t = this.clock.songTime(ts > perf - 100 && ts <= perf + 20 ? ts : perf);
      // Never step backwards (a clock re-sync after a resume).
      if (t < this.lastT && this.lastT - t < 0.05) t = this.lastT;
      this.lastT = t;
      this.fingerList.length = 0;
      for (const tr of this.fingers.values()) this.fingerList.push(this.finger(tr));
      for (const [id, gh] of this.ghosts) {
        if (gh.ghostUntil < perf) this.ghosts.delete(id);
        else this.fingerList.push(this.finger(gh, true));
      }
      this.judge.update(t, this.fingerList);
    }
    this.frameT = t;
    // Notes, beat pulse and holds are drawn for when this frame is seen; judging stays at t.
    const tv = this.paused ? t : t + this.displayLead;

    // Fever: in a chorus with a combo going, or a long combo anywhere.
    const s = this.judge.stats;
    const inFever = c.fever.some((f) => t >= f.t0 && t < f.t1);
    const target = Math.max(inFever ? 0.55 + 0.45 * Math.min(1, s.combo / 60) : 0, s.combo >= 150 ? 0.6 : 0) * (s.lifeOut ? 0.3 : 1);
    this.fever += (target - this.fever) * Math.min(1, 0.04);

    this.fingerViews.length = 0;
    for (const tr of this.fingers.values()) this.fingerViews.push({ x: tr.x, y: tr.y, lane: laneAtX(this.layout, tr.x) });
    let cue: string | null = null;
    for (const q of c.cues) if (tv >= q.t - 0.4 && tv < q.t + 2.2) cue = q.text;
    const countdown = !this.paused && t < this.resumeUntil ? Math.max(1, Math.ceil((this.resumeUntil - t) / (REWIND / 3))) : null;
    const st = this.o.settings;
    this.o.renderer.draw({
      c, t: tv, travel: this.travel, beat: c.tempo.beat(tv), fingers: this.fingerViews, stats: s, maxScore: this.max,
      fever: this.fever, chordLines: st.chordLines, apIndicator: st.apIndicator, feverFx: st.fever,
      title: this.o.title, label: this.o.label, progress: c.lastT > 0 ? t / c.lastT : 0,
      countdown, cue, paused: this.paused, bgDim: st.bgDim, intro: !this.o.practice,
    });

    if (!this.paused && !this.finished && t >= this.finishT && (this.judge.done || t > this.finishT + 1)) this.finish();
  };

  private finish() {
    this.finished = true;
    this.music.fadeOut(0.8);
    const s = this.judge.stats;
    const result: RunResult = {
      score: s.score, maxScore: this.max, accuracy: +this.judge.accuracy().toFixed(2), grade: gradeFor(s.score, this.max),
      counts: { ...s.counts }, fast: s.fast, late: s.late, maxCombo: s.maxCombo,
      fullCombo: s.fullCombo && s.judged === this.o.compiled.objs.length, allPerfect: s.allPerfect && s.judged === this.o.compiled.objs.length,
      lifeOut: s.lifeOut, objects: this.o.compiled.objs.length,
    };
    setTimeout(() => { this.quit(); this.o.onFinish(result); }, 900);
  }
}
