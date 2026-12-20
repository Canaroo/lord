/** Checks a chart against the format; returns a list of problems (empty when it's good). */
import type { ChartFile, ChartNote } from './schema.ts';
import { DIFFICULTIES, FORMAT, SUBLANES } from './schema.ts';

const DIRS = ['up', 'left', 'right'];
const EASES = ['linear', 'in', 'out', 'inOut'];

function place(where: string, lane: unknown, width: unknown, beat: unknown, errors: string[]) {
  if (typeof beat !== 'number' || !Number.isFinite(beat) || beat < 0) errors.push(`${where}: bad beat ${String(beat)}`);
  if (!Number.isInteger(lane) || (lane as number) < 0 || (lane as number) >= SUBLANES) errors.push(`${where}: lane must be 0–11, got ${String(lane)}`);
  if (!Number.isInteger(width) || (width as number) < 1 || (width as number) > SUBLANES) errors.push(`${where}: width must be 1–12, got ${String(width)}`);
  else if (Number.isInteger(lane) && (lane as number) + (width as number) > SUBLANES) errors.push(`${where}: lane ${String(lane)} + width ${String(width)} runs off the highway`);
}

export function validateChart(c: ChartFile): string[] {
  const errors: string[] = [];
  if (!c || typeof c !== 'object') return ['not a chart'];
  if (c.format !== FORMAT) errors.push(`format must be "${FORMAT}"`);
  if (!DIFFICULTIES.includes(c.difficulty)) errors.push(`unknown difficulty ${String(c.difficulty)}`);
  if (typeof c.offset !== 'number' || !Number.isFinite(c.offset)) errors.push('offset must be a number');
  if (!Array.isArray(c.bpmEvents) || !c.bpmEvents.length) errors.push('bpmEvents must have at least one tempo');
  else {
    if (c.bpmEvents[0].beat !== 0) errors.push('the first tempo must be at beat 0');
    c.bpmEvents.forEach((e, i) => {
      if (!(e.bpm > 0 && e.bpm < 1000)) errors.push(`bpmEvents[${i}]: bpm must be 0–1000`);
      if (i > 0 && !(e.beat > c.bpmEvents[i - 1].beat)) errors.push(`bpmEvents[${i}]: beats must increase`);
    });
  }
  if (!Array.isArray(c.notes) || !c.notes.length) { errors.push('a chart needs notes'); return errors; }

  const heads: { beat: number; lane: number; width: number; where: string }[] = [];
  c.notes.forEach((n: ChartNote, i) => {
    const where = `notes[${i}] (${n && n.type})`;
    switch (n.type) {
      case 'tap': case 'trace':
        place(where, n.lane, n.width, n.beat, errors);
        heads.push({ beat: n.beat, lane: n.lane, width: n.width, where });
        break;
      case 'flick':
        place(where, n.lane, n.width, n.beat, errors);
        if (!DIRS.includes(n.dir)) errors.push(`${where}: dir must be up, left or right`);
        heads.push({ beat: n.beat, lane: n.lane, width: n.width, where });
        break;
      case 'hold': {
        const pts = n.waypoints;
        if (!Array.isArray(pts) || pts.length < 2) { errors.push(`${where}: a hold needs at least 2 waypoints`); break; }
        pts.forEach((p, k) => {
          place(`${where} waypoint ${k}`, p.lane, p.width, p.beat, errors);
          if (k > 0 && !(p.beat > pts[k - 1].beat)) errors.push(`${where}: waypoint beats must increase`);
          if (p.ease != null && !EASES.includes(p.ease)) errors.push(`${where}: unknown ease ${p.ease}`);
        });
        if (n.end != null && !['release', 'timed', 'trace', 'flick'].includes(n.end)) errors.push(`${where}: end must be release, timed, trace or flick`);
        if (n.endDir != null && !DIRS.includes(n.endDir)) errors.push(`${where}: endDir must be up, left or right`);
        if (n.start != null && !['tap', 'trace'].includes(n.start)) errors.push(`${where}: start must be tap or trace`);
        heads.push({ beat: pts[0].beat, lane: pts[0].lane, width: pts[0].width, where });
        break;
      }
      default:
        errors.push(`${where}: unknown note type`);
    }
  });

  // Two notes at the same moment can't overlap: one finger couldn't play both.
  heads.sort((a, b) => a.beat - b.beat || a.lane - b.lane);
  for (let i = 1; i < heads.length; i++) {
    for (let j = i - 1; j >= 0 && heads[i].beat - heads[j].beat < 1e-6; j--) {
      if (heads[j].lane + heads[j].width > heads[i].lane) errors.push(`${heads[i].where} overlaps ${heads[j].where}`);
    }
  }
  if (!(c.level >= 1 && c.level <= 40)) errors.push('level must be 1–40');
  return errors;
}
