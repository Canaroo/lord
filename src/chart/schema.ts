/**
 * Beat Frets chart format, version 1 ("beatfrets-chart/1").
 *
 * The playfield is 12 sublanes wide. Every note has a left edge (`lane`, 0–11) and a width in
 * sublanes (1–12), with lane + width ≤ 12. Times are in beats, so tempo changes only touch
 * `bpmEvents`; `offset` is the time (seconds into the audio) of beat 0.
 *
 * Note types:
 *   tap      tap it on the line
 *   flick    touch and swipe; dir 'up' accepts any direction, 'left'/'right' need that way
 *   trace    no fresh tap needed: any finger on it as it crosses the line
 *   hold     a ribbon through `waypoints` (time, position, width and easing per point);
 *            its start is a tap (or a trace with start: 'trace'); its end is
 *              'release'  let go whenever (the default): only staying on to the end counts
 *              'timed'    let go ON the end: the release is judged like a tap (a looser window),
 *                         early or late costs; drawn with a solid outlined cap
 *              'trace'    a trace at the end
 *              'flick'    flick off the end
 * Any note can be `critical` (gold): worth more, with a wider PERFECT window for taps.
 */

export const FORMAT = 'beatfrets-chart/1';
export const SUBLANES = 12;

export type Difficulty = 'easy' | 'normal' | 'hard' | 'expert' | 'master' | 'overdrive';
export const DIFFICULTIES: readonly Difficulty[] = ['easy', 'normal', 'hard', 'expert', 'master', 'overdrive'];
export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  easy: 'EASY', normal: 'NORMAL', hard: 'HARD', expert: 'EXPERT', master: 'MASTER', overdrive: 'OVERDRIVE',
};

export type FlickDir = 'up' | 'left' | 'right';
export type Ease = 'linear' | 'in' | 'out' | 'inOut';

export interface BpmEvent { beat: number; bpm: number }

interface NoteBase {
  beat: number;
  lane: number;
  width: number;
  critical?: boolean;
}
export interface TapNote extends NoteBase { type: 'tap' }
export interface FlickNote extends NoteBase { type: 'flick'; dir: FlickDir }
export interface TraceNote extends NoteBase { type: 'trace' }

export interface Waypoint {
  beat: number;
  lane: number;
  width: number;
  /** How the ribbon eases from this point to the next. Default linear. */
  ease?: Ease;
  /** Show a tick diamond here and judge it (ticks are also added every half beat). */
  tick?: boolean;
}
export interface HoldNote {
  type: 'hold';
  critical?: boolean;
  start?: 'tap' | 'trace';
  waypoints: Waypoint[];
  end?: 'release' | 'timed' | 'trace' | 'flick';
  endDir?: FlickDir;
}

export type ChartNote = TapNote | FlickNote | TraceNote | HoldNote;

export interface Cue { beat: number; text: string }
export interface Span { start: number; end: number }

export interface ChartFile {
  format: typeof FORMAT;
  song: string;
  title?: string;
  difficulty: Difficulty;
  level: number;
  offset: number;
  bpmEvents: BpmEvent[];
  notes: ChartNote[];
  /** Chorus / peak sections (beats): the stage lights up there. */
  fever?: Span[];
  /** Short banners shown at a beat (tutorials). */
  cues?: Cue[];
  /** Stop the song here (beats), for excerpts. */
  endBeat?: number;
}

/** A pack of charts for one song, as shipped in public/charts/<song>.json. */
export interface SongCharts {
  song: string;
  /** Imported songs: the generator version that wrote them (older ones are charted again). */
  gen?: number;
  charts: Partial<Record<Difficulty, ChartFile>>;
}
