/** Types for the song pack (pack.js): original songs written as data and synthesised in the browser. */
export interface PackSection {
  bars: number;
  drums?: string;
  bass?: string;
  gtr?: string;
  lead?: string;
  arp?: boolean;
  crash?: boolean;
  fill?: boolean;
  bpm?: number;
}
export interface PackSong {
  id: string;
  tier: 'rookie' | 'pro' | 'boss';
  theme?: string;
  title: string;
  blurb: string;
  bpm: number;
  form: PackSection[];
  [key: string]: unknown;
}
export interface PackEvent { t: number; inst: string; midi?: number; dur?: number; vel: number; open?: boolean }
export interface BuiltSong { song: PackSong; events: PackEvent[]; beats: number[]; duration: number }
/** s: strength of everything; c: strength of what carries the rhythm (pack songs; MP3s leave it out). */
export interface Onset { t: number; s: number; c?: number; b: number[]; d: number; /** Recordings only: how long (s) a cymbal rings on after the hit. */ cy?: number }
export interface Analysis { version: number | string; duration: number; bpm: number; beats: number[]; onsets: Onset[] }
export const SongPack: {
  SONGS: PackSong[];
  build(song: PackSong): BuiltSong;
  toAnalysis(built: BuiltSong): Analysis;
  render(built: BuiltSong, onProgress?: (fraction: number) => void): Promise<AudioBuffer>;
  keyFor(song: PackSong): string;
};
