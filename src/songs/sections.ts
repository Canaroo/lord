/** A pack song's sections in beats (verse, chorus, solo…), read from its form. */
import type { PackSong } from './pack.js';
import type { SectionInfo } from '../chart/generate.ts';

export function packSections(song: PackSong): SectionInfo[] {
  const out: SectionInfo[] = [];
  let beat = 0;
  song.form.forEach((sec, i) => {
    const len = sec.bars * 4;
    const lead = sec.lead || '';
    let kind: SectionInfo['kind'] = 'verse';
    if (/chorus|hook|refrain|rush/i.test(lead)) kind = 'chorus';
    else if (/solo|brk|break|bridge/i.test(lead)) kind = 'solo';
    else if (/outro|end/i.test(lead) || i === song.form.length - 1) kind = 'outro';
    else if (!lead) kind = i === 0 ? 'intro' : 'other';
    out.push({ start: beat, end: beat + len, kind });
    beat += len;
  });
  // No chorus in the song (a classical theme): its second half is the big finish.
  if (!out.some((s) => s.kind === 'chorus')) {
    for (const s of out) if (s.start >= beat / 2 && s.kind !== 'outro') s.kind = 'chorus';
  }
  return out;
}
