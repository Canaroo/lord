/**
 * Playfield geometry: a perspective highway (a plane receding toward the top of the screen),
 * 12 sublanes wide, with the judgement line low on the screen. Pure maths, so tests can check
 * what's drawn where.
 *
 * A note `d` = (noteTime − now) / travelTime of the way up the highway (0 = on the line, 1 = the
 * far end) is drawn at scale s = 1 / (1 + K·d): that's a real perspective, so notes speed up as
 * they come close, like an object approaching at a steady speed.
 */
import { SUBLANES } from '../chart/schema.ts';

export interface Insets { l: number; r: number; t: number; b: number }

export interface Layout {
  w: number;
  h: number;
  dpr: number;
  insets: Insets;
  cx: number;
  /** Judgement line y. */
  yJ: number;
  /** Far end of the highway y. */
  yF: number;
  /** Highway width at the judgement line. */
  wJ: number;
  K: number;
  sFar: number;
  laneW: number;
  noteH: number;
  /** The line's glow band and flares: sized as before notes got thicker. */
  fxH: number;
  /** Touches above this y are in the sky (ignored). */
  zoneTop: number;
  pause: { x: number; y: number; r: number };
}

const S_FAR = 0.17;
/** Share of the screen height kept below the judgement line (system-gesture guard). */
export const GESTURE_BOTTOM = 0.24;
/** Pixels kept free at each side of the highway at the line (system back-swipe guard). */
export const GESTURE_SIDE = 48;

export function makeLayout(w: number, h: number, dpr: number, insets: Insets): Layout {
  const left = insets.l, right = w - insets.r;
  const cx = (left + right) / 2;
  // The line stays well clear of the bottom edge, where Android's home and switch-apps swipes
  // start: a flick (diagonal ones especially) that begins there can leave the game.
  const yJ = h - Math.max(Math.max(insets.b, 0) + h * 0.17, h * GESTURE_BOTTOM);
  const yF = Math.max(insets.t * 0.4, 0) + h * 0.05;
  // ...and the highway clear of the side edges, where the back swipe starts.
  const wJ = Math.min(right - left - 36, w - 2 * GESTURE_SIDE, h * 1.95);
  const K = 1 / S_FAR - 1;
  return {
    w, h, dpr, insets, cx, yJ, yF, wJ, K, sFar: S_FAR,
    laneW: wJ / SUBLANES,
    noteH: noteHeight(wJ / SUBLANES, h),
    fxH: Math.max(12, h * 0.05),
    zoneTop: yF + (yJ - yF) * 0.3,
    pause: { x: right - 30, y: insets.t + 28, r: 20 },
  };
}

/**
 * Note thickness at the line. Measured against the lane, not just the screen: on a wide phone
 * the lanes are wide, and a note 5% of the screen tall read as a sliver. The reference game's
 * note is about half a lane tall; ours is a little slimmer (0.42 of a lane, so a 3-lane note is
 * about 7:1), and never more than 7.5% of the screen.
 */
export const noteHeight = (laneW: number, h: number) => Math.max(12, Math.min(h * 0.075, Math.max(h * 0.05, laneW * 0.42)));

/** Scale at depth d. Depths below the line are clamped so the scale stays positive and finite. */
export const scaleAt = (L: Layout, d: number) => 1 / Math.max(0.35, 1 + L.K * d);

/** Screen y at depth d (d may be negative: below the line). */
export function yAt(L: Layout, d: number): number {
  const s = scaleAt(L, d);
  return L.yJ - (L.yJ - L.yF) * (1 - s) / (1 - L.sFar);
}

/** Depth for a screen y (inverse of yAt). */
export function depthAtY(L: Layout, y: number): number {
  const s = 1 - ((L.yJ - y) * (1 - L.sFar)) / (L.yJ - L.yF);
  return (1 / s - 1) / L.K;
}

/** Screen x of a position across the highway (sublanes, 0–12) at scale s. */
export const xAt = (L: Layout, lane: number, s: number) => L.cx + (lane / SUBLANES - 0.5) * L.wJ * s;

/** Which sublane position a touch at screen x is on (measured at the judgement line). */
export const laneAtX = (L: Layout, x: number) => ((x - L.cx) / L.wJ + 0.5) * SUBLANES;

/** Seconds a note takes from the far end to the line, for a note speed of 1.0–12.0. */
export function travelTime(speed: number): number {
  const s = Math.max(1, Math.min(12, speed));
  return 0.35 + 3.65 * Math.pow((12 - s) / 11, 1.6);
}

export const inPause = (L: Layout, x: number, y: number) => Math.hypot(x - L.pause.x, y - L.pause.y) <= L.pause.r + 12;
