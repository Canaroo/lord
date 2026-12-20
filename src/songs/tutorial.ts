/**
 * NOTE LAB: a hand-authored chart that teaches every note type, played over the opening of
 * Pixel Overture (104 BPM; beat 0 is 1.0 s into the audio). It ends at beat 74 and the music
 * fades out. Also the browser tests' fixture: it has every note type, chords, a hold with taps
 * beside it, a hold into a flick and a trace run into a flick.
 */
import type { ChartFile, ChartNote } from '../chart/schema.ts';
import { FORMAT } from '../chart/schema.ts';

const tap = (beat: number, lane: number, width: number, critical = false): ChartNote => ({ type: 'tap', beat, lane, width, ...(critical ? { critical } : {}) });
const flick = (beat: number, lane: number, width: number, dir: 'up' | 'left' | 'right', critical = false): ChartNote => ({ type: 'flick', beat, lane, width, dir, ...(critical ? { critical } : {}) });
const trace = (beat: number, lane: number, width = 2): ChartNote => ({ type: 'trace', beat, lane, width });

const notes: ChartNote[] = [
  // Taps, left and right.
  tap(4, 2, 4), tap(5, 6, 4), tap(6, 2, 4), tap(7, 6, 4), tap(8, 1, 4), tap(9, 7, 4), tap(10, 3, 4), tap(11, 5, 4),
  // Critical (gold).
  tap(13, 4, 4, true), tap(14, 4, 4, true), tap(15, 3, 6, true),
  // Chords: two thumbs together.
  tap(17, 1, 3), tap(17, 8, 3), tap(19, 2, 3), tap(19, 7, 3), tap(21, 1, 3), tap(21, 8, 3), tap(23, 0, 4), tap(23, 8, 4),
  // Holds that slide.
  { type: 'hold', waypoints: [{ beat: 25, lane: 1, width: 3, ease: 'inOut' }, { beat: 28, lane: 5, width: 3 }] },
  { type: 'hold', waypoints: [{ beat: 29, lane: 8, width: 3, ease: 'inOut' }, { beat: 30.5, lane: 6, width: 4, ease: 'inOut', tick: true }, { beat: 32, lane: 4, width: 3 }] },
  // Flicks: up (any way), left, right.
  flick(34, 4, 4, 'up'), flick(36, 2, 3, 'left'), flick(38, 7, 3, 'right'),
  // Traces: just touch.
  trace(41, 2), trace(41.5, 3), trace(42, 4), trace(42.5, 5), trace(43, 6), trace(43.5, 7), flick(44, 8, 3, 'right'),
  // Hold with one thumb, tap with the other.
  { type: 'hold', waypoints: [{ beat: 47, lane: 1, width: 3 }, { beat: 51, lane: 1, width: 3 }] },
  tap(48, 8, 3), tap(49, 7, 3), tap(50, 8, 3), tap(50.5, 7, 3),
  // A hold into a flick.
  { type: 'hold', waypoints: [{ beat: 53, lane: 4, width: 4, ease: 'out' }, { beat: 55, lane: 6, width: 3 }], end: 'flick', endDir: 'up' },
  // All together.
  tap(57, 2, 3), tap(57.5, 7, 3), tap(58, 3, 3), tap(59, 1, 3, true), tap(59, 8, 3, true),
  { type: 'hold', waypoints: [{ beat: 60, lane: 8, width: 3, ease: 'inOut' }, { beat: 62, lane: 6, width: 3 }] },
  tap(60.5, 2, 3), tap(61, 3, 3), tap(61.5, 2, 3),
  flick(62.5, 1, 3, 'left'), flick(63, 8, 3, 'right'),
  trace(64, 3), trace(64.25, 4), trace(64.5, 5), trace(64.75, 6), flick(65, 6, 3, 'up'),
  tap(66, 4, 4), tap(67, 4, 4, true),
  { type: 'hold', critical: true, waypoints: [{ beat: 68, lane: 4, width: 4, ease: 'inOut' }, { beat: 69, lane: 2, width: 3, ease: 'inOut', tick: true }, { beat: 70, lane: 6, width: 3 }], end: 'flick', endDir: 'up' },
  flick(71, 1, 3, 'left', true), flick(71, 8, 3, 'right', true),
];

export const NOTE_LAB: ChartFile = {
  format: FORMAT,
  song: 'note-lab',
  title: 'Note Lab',
  difficulty: 'normal',
  level: 6,
  offset: 1.0,
  bpmEvents: [{ beat: 0, bpm: 104 }],
  notes,
  fever: [{ start: 56, end: 72 }],
  cues: [
    { beat: 0.5, text: 'TAP NOTES AS THEY HIT THE LINE' },
    { beat: 11.5, text: 'GOLD = CRITICAL' },
    { beat: 15.5, text: 'CHORDS: BOTH THUMBS' },
    { beat: 23.5, text: 'HOLD AND FOLLOW THE RIBBON' },
    { beat: 32.5, text: 'FLICK: SWIPE THE WAY THE ARROW POINTS' },
    { beat: 39.5, text: 'TRACE: JUST KEEP A FINGER THERE' },
    { beat: 45.5, text: 'HOLD ONE SIDE, TAP THE OTHER' },
    { beat: 51.5, text: 'HOLD, THEN FLICK OFF THE END' },
    { beat: 55.5, text: 'NOW ALL TOGETHER!' },
  ],
  endBeat: 74,
};
