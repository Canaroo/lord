/**
 * The master clock. Song time = the audio position the player is HEARING right now, minus their
 * offset; everything (note positions, judgements, hit sounds) runs on it.
 *
 *   songTime(perfMs) = heardContextTime(perfMs) − startAt − offset
 *
 * `startAt` is the AudioContext time at which song position 0 leaves the speaker (the music
 * source is started at `startAt`). The heard context time at a performance.now() moment comes
 * from a steady mapping between the two clocks, sampled each frame:
 *   - getOutputTimestamp() when the browser has it: the context time at the speaker, paired with
 *     the performance time it was measured at. Averaged gently to drop jitter.
 *   - otherwise currentTime − outputLatency. currentTime moves in coarse steps on some phones (it
 *     only ever lags the truth), so the mapping keeps the highest recent reading, which is the
 *     closest to the real position.
 * A big jump (the context was suspended and resumed, or a device change) resets the mapping.
 *
 * Input events are judged at their own timeStamp through the same mapping, never at the frame.
 */

export interface ClockSource {
  readonly currentTime: number;
  readonly outputLatency?: number;
  readonly baseLatency?: number;
  getOutputTimestamp?: () => { contextTime?: number; performanceTime?: number };
}

const SNAP = 0.04; // a reading this far off the mapping replaces it
const SMOOTH = 0.1;
const WINDOW_MS = 600;

export class SongClock {
  readonly src: ClockSource;
  /** Context time of song position 0. */
  startAt = 0;
  /** Player offset, seconds. Positive = judge later (for players who hit late). */
  offset = 0;
  private map = NaN; // heard context time − perf seconds
  private recent: { perf: number; v: number }[] = [];
  private precise: boolean | null = null;

  constructor(src: ClockSource) { this.src = src; }

  /** Take a reading of the audio clock; call once a frame (and before starting a song). */
  sample(perfNow: number): void {
    let v: number | null = null;
    const ts = this.src.getOutputTimestamp ? this.src.getOutputTimestamp() : null;
    if (ts && ts.contextTime! > 0 && ts.performanceTime! > 0) {
      v = ts.contextTime! - ts.performanceTime! / 1000;
      if (this.precise === false) this.map = NaN;
      this.precise = true;
    } else {
      const latency = this.src.outputLatency || this.src.baseLatency || 0;
      v = this.src.currentTime - latency - perfNow / 1000;
      if (this.precise === true) this.map = NaN;
      this.precise = false;
    }
    if (!Number.isFinite(this.map) || Math.abs(v - this.map) > SNAP) {
      this.map = v;
      this.recent = [{ perf: perfNow, v }];
      return;
    }
    if (this.precise) {
      this.map += (v - this.map) * SMOOTH;
    } else {
      this.recent.push({ perf: perfNow, v });
      while (this.recent.length && perfNow - this.recent[0].perf > WINDOW_MS) this.recent.shift();
      let best = -Infinity;
      for (const r of this.recent) if (r.v > best) best = r.v;
      // Never move backwards by more than a hair: the song must not stutter.
      this.map = Math.max(best, this.map - 0.002);
    }
  }

  /** Forget the mapping (after a suspend or resume). */
  reset(): void { this.map = NaN; this.recent = []; }

  /** Context time being heard at a performance.now() moment. */
  heard(perfMs: number): number {
    if (!Number.isFinite(this.map)) this.sample(perfMs);
    return perfMs / 1000 + this.map;
  }

  /** Song position (seconds) at a performance.now() moment, offset applied. */
  songTime(perfMs: number): number {
    return this.heard(perfMs) - this.startAt - this.offset;
  }

  /** Context time at which song position `t` is heard (to schedule a sound on a note). */
  contextTimeFor(t: number): number {
    return this.startAt + t;
  }
}
