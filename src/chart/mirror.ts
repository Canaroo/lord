/**
 * Mirror a chart left to right: every note, ribbon waypoint and flick direction swaps sides. The
 * judging, timing and scoring are untouched; only where things sit changes.
 */
import type { ChartFile, ChartNote, FlickDir } from './schema.ts';
import { SUBLANES } from './schema.ts';

const flip = (lane: number, width: number) => SUBLANES - lane - width;
const swap = (d: FlickDir | undefined): FlickDir | undefined => (d === 'left' ? 'right' : d === 'right' ? 'left' : d);

function mirrorNote(n: ChartNote): ChartNote {
  if (n.type === 'hold') {
    const out = { ...n, waypoints: n.waypoints.map((w) => ({ ...w, lane: flip(w.lane, w.width) })) };
    if (n.endDir) out.endDir = swap(n.endDir);
    return out;
  }
  if (n.type === 'flick') return { ...n, lane: flip(n.lane, n.width), dir: swap(n.dir)! };
  return { ...n, lane: flip(n.lane, n.width) };
}

export function mirrorChart(c: ChartFile): ChartFile {
  return { ...c, notes: c.notes.map(mirrorNote) };
}
