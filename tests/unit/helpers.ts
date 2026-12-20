import { FORMAT, type ChartFile, type ChartNote } from '../../src/chart/schema.ts';

/** A small chart at 120 BPM (a beat = 0.5 s), beat 0 at 1 s. */
export function chart(notes: ChartNote[], extra: Partial<ChartFile> = {}): ChartFile {
  return {
    format: FORMAT, song: 'test', difficulty: 'normal', level: 5, offset: 1,
    bpmEvents: [{ beat: 0, bpm: 120 }], notes, ...extra,
  };
}

export const finger = (id: number, lane: number, extra: Partial<{ inZone: boolean; ghost: boolean }> = {}) =>
  ({ id, lane, inZone: true, ghost: false, ...extra });
