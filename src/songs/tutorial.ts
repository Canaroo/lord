/**
 * NOTE LAB: a hand-authored chart that teaches every note type, played over the opening of
 * Pixel Overture (104 BPM; beat 0 is 1.0 s into the audio). It ends at beat 82 and the music
 * fades out. Also the browser tests' fixture: it has every note type, chords, both kinds of hold
 * end (let go whenever, and timed), a hold with taps beside it, a hold into a flick, crossing
 * holds, a hand-off and a trace run into a flick.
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
  // Holds that slide: a thin end (let go whenever), then a solid cap (let go on it).
  { type: 'hold', waypoints: [{ beat: 25, lane: 1, width: 3, ease: 'inOut' }, { beat: 28, lane: 5, width: 3 }] },
  { type: 'hold', waypoints: [{ beat: 29, lane: 8, width: 3, ease: 'inOut' }, { beat: 30.5, lane: 6, width: 4, ease: 'inOut', tick: true }, { beat: 32, lane: 4, width: 3 }], end: 'timed' },
  // Flicks: up (any way), left, right.
  flick(34, 4, 4, 'up'), flick(36, 2, 3, 'left'), flick(38, 7, 3, 'right'),
  // Traces: just touch.
  trace(41, 2), trace(41.5, 3), trace(42, 4), trace(42.5, 5), trace(43, 6), trace(43.5, 7), flick(44, 8, 3, 'right'),
  // Hold with one thumb, tap with the other.
  { type: 'hold', waypoints: [{ beat: 47, lane: 1, width: 3 }, { beat: 51, lane: 1, width: 3 }] },
  tap(48, 8, 3), tap(49, 7, 3), tap(50, 8, 3), tap(50.5, 7, 3),
  // A hold into a flick.
  { type: 'hold', waypoints: [{ beat: 53, lane: 4, width: 4, ease: 'out' }, { beat: 55, lane: 6, width: 3 }], end: 'flick', endDir: 'up' },
  // Crossing holds: the ribbons swap sides; each thumb keeps the ribbon on its side.
  { type: 'hold', waypoints: [{ beat: 57, lane: 2, width: 2, ease: 'inOut' }, { beat: 59, lane: 8, width: 2 }] },
  { type: 'hold', waypoints: [{ beat: 57, lane: 8, width: 2, ease: 'inOut' }, { beat: 59, lane: 2, width: 2 }] },
  // A hand-off: the ribbon crosses over and the right thumb takes it; the left one taps again.
  { type: 'hold', waypoints: [{ beat: 61, lane: 2, width: 2, ease: 'inOut' }, { beat: 62, lane: 5, width: 2, ease: 'inOut', tick: true }, { beat: 63, lane: 8, width: 2 }], end: 'timed' },
  tap(62.5, 1, 3),
  // All together.
  tap(65, 2, 3), tap(65.5, 7, 3), tap(66, 3, 3), tap(67, 1, 3, true), tap(67, 8, 3, true),
  { type: 'hold', waypoints: [{ beat: 68, lane: 8, width: 3, ease: 'inOut' }, { beat: 70, lane: 6, width: 3 }] },
  tap(68.5, 2, 3), tap(69, 3, 3), tap(69.5, 2, 3),
  flick(70.5, 1, 3, 'left'), flick(71, 8, 3, 'right'),
  trace(72, 3), trace(72.25, 4), trace(72.5, 5), trace(72.75, 6), flick(73, 6, 3, 'up'),
  tap(74, 4, 4), tap(75, 4, 4, true),
  { type: 'hold', critical: true, waypoints: [{ beat: 76, lane: 4, width: 4, ease: 'inOut' }, { beat: 77, lane: 2, width: 3, ease: 'inOut', tick: true }, { beat: 78, lane: 6, width: 3 }], end: 'flick', endDir: 'up' },
  flick(79, 1, 3, 'left', true), flick(79, 8, 3, 'right', true),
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
  fever: [{ start: 64, end: 80 }],
  cues: [
    { beat: 0.5, text: 'TAP NOTES AS THEY HIT THE LINE' },
    { beat: 11.5, text: 'GOLD = CRITICAL' },
    { beat: 15.5, text: 'CHORDS: BOTH THUMBS' },
    { beat: 23.5, text: 'HOLD AND FOLLOW THE RIBBON' },
    { beat: 28.25, text: 'SOLID END: LET GO RIGHT ON IT' },
    { beat: 32.5, text: 'FLICK: SWIPE THE WAY THE ARROW POINTS' },
    { beat: 39.5, text: 'TRACE: JUST KEEP A FINGER THERE' },
    { beat: 45.5, text: 'HOLD ONE SIDE, TAP THE OTHER' },
    { beat: 51.5, text: 'HOLD, THEN FLICK OFF THE END' },
    { beat: 55.5, text: 'CROSSING: EACH THUMB KEEPS ITS SIDE' },
    { beat: 59.5, text: 'HAND-OFF: THE OTHER THUMB TAKES IT' },
    { beat: 63.5, text: 'NOW ALL TOGETHER!' },
  ],
  endBeat: 82,
};
