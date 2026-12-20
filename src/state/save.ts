/**
 * What's kept on the device (localStorage): settings, the player's name tag, best runs per chart,
 * and world posts waiting for a connection. Beat Frets 1.x data (beatfrets.save.v2) is left alone.
 */
import type { Difficulty } from '../chart/schema.ts';

export interface Settings {
  /** Note speed 1.0–12.0: how long notes take to come down the highway. */
  speed: number;
  /** Timing offset in ms (−200…+200). Positive = notes are judged later. */
  offsetMs: number;
  music: number;
  sfx: number;
  chordLines: boolean;
  fastLate: boolean;
  apIndicator: boolean;
  fever: boolean;
  /** 'high' renders at up to 2× pixels, 'balanced' at up to 1.5×, 'battery' at 1×. */
  quality: 'high' | 'balanced' | 'battery';
  /** Brief vibration on a miss (Android). */
  haptics: boolean;
  /** How much the stage behind the highway is darkened while playing, 0–1. */
  bgDim: number;
  /** Mirror the charts left to right (diagonal flicks swap sides too). */
  mirror: boolean;
  /** Quiet clicks on menu swipes and picks. */
  uiSounds: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  speed: 8,
  offsetMs: 0,
  music: 0.85,
  sfx: 0.6,
  chordLines: true,
  fastLate: true,
  apIndicator: true,
  fever: true,
  quality: 'high',
  haptics: false,
  bgDim: 0.55,
  mirror: false,
  uiSounds: true,
};

export interface Best {
  score: number;
  grade: string;
  accuracy: number;
  maxCombo: number;
  fullCombo: boolean;
  allPerfect: boolean;
  plays: number;
  at: number;
}

export interface Pending { board: string; meta: Record<string, unknown>; entry: Record<string, unknown> }

export interface SaveData {
  version: 3;
  profileId: string;
  initials: string | null;
  settings: Settings;
  best: Record<string, Best>;
  pending: Pending[];
  calibrated: boolean;
  /** Set once the 2.1 louder-hit-sounds default has been applied to an old save. */
  sfx21?: boolean;
}

const KEY = 'beatfrets.v3';

function uid(): string {
  const a = new Uint8Array(9);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => (b % 36).toString(36)).join('');
}

function fresh(): SaveData {
  return { version: 3, profileId: uid(), initials: null, settings: { ...DEFAULT_SETTINGS }, best: {}, pending: [], calibrated: false, sfx21: true };
}

export function clampSettings(s: Partial<Settings>): Settings {
  const out = { ...DEFAULT_SETTINGS, ...s };
  out.speed = Math.round(Math.max(1, Math.min(12, Number(out.speed) || 8)) * 10) / 10;
  out.offsetMs = Math.round(Math.max(-200, Math.min(200, Number(out.offsetMs) || 0)));
  out.music = Math.max(0, Math.min(1, Number(out.music)));
  out.sfx = Math.max(0, Math.min(1, Number(out.sfx)));
  if (!['high', 'balanced', 'battery'].includes(out.quality)) out.quality = 'high';
  const dim = Number(out.bgDim);
  out.bgDim = Number.isFinite(dim) ? Math.round(Math.max(0, Math.min(1, dim)) * 100) / 100 : DEFAULT_SETTINGS.bgDim;
  out.mirror = !!out.mirror;
  out.uiSounds = out.uiSounds !== false;
  return out;
}

export class Store {
  data: SaveData;
  private storage: Storage | null;

  constructor(storage: Storage | null = typeof localStorage !== 'undefined' ? localStorage : null) {
    this.storage = storage;
    this.data = fresh();
    try {
      const raw = storage && storage.getItem(KEY);
      if (raw) {
        const d = JSON.parse(raw) as Partial<SaveData>;
        this.data = { ...fresh(), ...d, settings: clampSettings(d.settings || {}), version: 3 };
        // 2.1 made hit sounds clearer and louder by default: move the old default along with it.
        if (!d.sfx21) { if (this.data.settings.sfx === 0.35) this.data.settings.sfx = DEFAULT_SETTINGS.sfx; this.data.sfx21 = true; }
      }
    } catch { /* corrupt: start fresh */ }
  }

  save(): void {
    try { if (this.storage) this.storage.setItem(KEY, JSON.stringify(this.data)); } catch { /* full or private mode */ }
  }

  get settings(): Settings { return this.data.settings; }

  setSettings(patch: Partial<Settings>): void {
    this.data.settings = clampSettings({ ...this.data.settings, ...patch });
    this.save();
  }

  /** Record a finished run; returns whether it's a new best score. */
  recordRun(chartKey: string, run: Omit<Best, 'plays' | 'at'>): { best: Best; improved: boolean } {
    const prev = this.data.best[chartKey];
    const improved = !prev || run.score > prev.score;
    const best: Best = improved
      ? { ...run, plays: (prev?.plays || 0) + 1, at: Date.now(), fullCombo: run.fullCombo || !!prev?.fullCombo, allPerfect: run.allPerfect || !!prev?.allPerfect }
      : { ...prev, plays: prev.plays + 1, fullCombo: prev.fullCombo || run.fullCombo, allPerfect: prev.allPerfect || run.allPerfect, maxCombo: Math.max(prev.maxCombo, run.maxCombo) };
    this.data.best[chartKey] = best;
    this.save();
    return { best, improved };
  }

  bestFor(chartKey: string): Best | null { return this.data.best[chartKey] || null; }
}

export const chartKey = (songKey: string, d: Difficulty) => songKey + '|' + d;
