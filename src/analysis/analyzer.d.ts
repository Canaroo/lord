import type { Analysis } from '../songs/pack.js';
/** Types for the MP3 analyzer (analyzer.js): onsets in 5 bands, tempo and beat tracking. */
export const BeatAnalyzer: {
  analyze(channels: Float32Array[], sampleRate: number, onProgress?: (fraction: number) => void): Promise<Analysis>;
  VERSION: number;
  NUM_BANDS: number;
};
