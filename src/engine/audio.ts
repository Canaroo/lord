/**
 * Audio: one AudioContext for the whole game, unlocked by the first touch; music and hit-sound
 * volume buses; hit sounds pre-rendered into AudioBuffers so they play with no synthesis delay.
 *
 * iOS: the context starts suspended until a touch, can be "interrupted" by a call, Siri or an
 * alarm, and Web Audio is muted by the silent switch unless the page's audio session says it
 * plays media (navigator.audioSession, Safari 16.4+). All of that is handled here; the game
 * hears about any state change through onState().
 */

export type SfxName = 'tap' | 'great' | 'critical' | 'flick' | 'trace' | 'tick' | 'release' | 'click' | 'clickHi';

let ctx: AudioContext | null = null;
let music: GainNode | null = null;
let sfx: GainNode | null = null;
const buffers = new Map<SfxName, AudioBuffer>();
const stateListeners = new Set<(state: string) => void>();
let sfxReady: Promise<void> | null = null;
const volume = { music: 0.85, sfx: 0.35 };

export function context(): AudioContext {
  if (!ctx) {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new AC({ latencyHint: 'interactive' });
    music = ctx.createGain();
    sfx = ctx.createGain();
    music.connect(ctx.destination);
    sfx.connect(ctx.destination);
    applyVolumes();
    ctx.addEventListener('statechange', () => stateListeners.forEach((fn) => fn(ctx!.state)));
    sfxReady = buildSfx(ctx.sampleRate).catch(() => {});
  }
  return ctx;
}

export const musicBus = () => { context(); return music!; };
export const ready = () => { context(); return sfxReady!; };

/** Call from inside a touch handler: creates/resumes the context and makes iOS play it. */
export function unlock(): void {
  const nav = navigator as Navigator & { audioSession?: { type: string } };
  try { if (nav.audioSession) nav.audioSession.type = 'playback'; } catch { /* older Safari */ }
  const c = context();
  if (c.state !== 'running') c.resume().catch(() => {});
  // A one-sample silent sound inside the gesture is what finally unlocks old iOS.
  const b = c.createBuffer(1, 1, c.sampleRate);
  const s = c.createBufferSource();
  s.buffer = b;
  s.connect(c.destination);
  s.start();
}

export function running(): boolean { return !!ctx && ctx.state === 'running'; }

export function onState(fn: (state: string) => void): () => void {
  stateListeners.add(fn);
  return () => stateListeners.delete(fn);
}

export function setVolumes(m: number, s: number): void {
  volume.music = m;
  volume.sfx = s;
  applyVolumes();
}

function applyVolumes() {
  if (!ctx) return;
  // Squared: sliders feel even to the ear.
  music!.gain.setTargetAtTime(volume.music * volume.music, ctx.currentTime, 0.02);
  sfx!.gain.setTargetAtTime(volume.sfx * volume.sfx * 1.6, ctx.currentTime, 0.02);
}

/** Play a hit sound now, or at a context time. */
export function play(name: SfxName, when = 0, gain = 1): void {
  if (!ctx || ctx.state !== 'running') return;
  const b = buffers.get(name);
  if (!b) return;
  const src = ctx.createBufferSource();
  src.buffer = b;
  if (gain !== 1) {
    const g = ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(sfx!);
  } else src.connect(sfx!);
  src.start(Math.max(when, ctx.currentTime));
}

// ---- music --------------------------------------------------------------------------------------

export class MusicPlayer {
  private src: AudioBufferSourceNode | null = null;
  private gain: GainNode | null = null;

  /** Start `buffer` so that position `offset` (seconds; may be negative) plays at context time `when`. */
  start(buffer: AudioBuffer, when: number, offset: number): void {
    this.stop();
    const c = context();
    const src = c.createBufferSource();
    src.buffer = buffer;
    const g = c.createGain();
    src.connect(g).connect(musicBus());
    if (offset >= 0) src.start(when, offset);
    else src.start(when - offset, 0);
    this.src = src;
    this.gain = g;
  }

  fadeOut(seconds: number): void {
    if (!this.src || !ctx) return;
    const t = ctx.currentTime;
    this.gain!.gain.setValueAtTime(this.gain!.gain.value, t);
    this.gain!.gain.linearRampToValueAtTime(0, t + seconds);
    const src = this.src;
    setTimeout(() => { try { src.stop(); } catch { /* done */ } }, seconds * 1000 + 50);
    this.src = null;
  }

  stop(): void {
    if (this.src) {
      try { this.src.stop(); } catch { /* not started */ }
      this.src.disconnect();
    }
    this.src = null;
  }
}

// ---- hit sounds ----------------------------------------------------------------------------------

/**
 * Short, punchy sounds rendered once offline. Kept bright and brief so they sit on top of the
 * music without masking it; the bus defaults quiet.
 */
async function buildSfx(sampleRate: number): Promise<void> {
  const OAC = window.OfflineAudioContext || (window as unknown as { webkitOfflineAudioContext: typeof OfflineAudioContext }).webkitOfflineAudioContext;
  const make = async (len: number, draw: (c: OfflineAudioContext) => void) => {
    const c = new OAC(1, Math.ceil(len * sampleRate), sampleRate);
    draw(c);
    return c.startRendering();
  };
  const noise = (c: OfflineAudioContext, len: number) => {
    const b = c.createBuffer(1, Math.ceil(len * c.sampleRate), c.sampleRate);
    const d = b.getChannelData(0);
    let seed = 1234567;
    for (let i = 0; i < d.length; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; d[i] = seed / 0x3fffffff - 1; }
    const s = c.createBufferSource();
    s.buffer = b;
    return s;
  };
  const env = (c: OfflineAudioContext, peak: number, attack: number, decay: number) => {
    const g = c.createGain();
    g.gain.setValueAtTime(0, 0);
    g.gain.linearRampToValueAtTime(peak, attack);
    g.gain.exponentialRampToValueAtTime(0.0001, attack + decay);
    g.connect(c.destination);
    return g;
  };
  const tone = (c: OfflineAudioContext, type: OscillatorType, f0: number, f1: number, peak: number, decay: number, at = 0) => {
    const o = c.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, at);
    o.frequency.exponentialRampToValueAtTime(f1, at + decay);
    const g = c.createGain();
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(peak, at + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0001, at + decay);
    o.connect(g).connect(c.destination);
    o.start(at);
    o.stop(at + decay + 0.01);
  };

  const jobs: [SfxName, Promise<AudioBuffer>][] = [
    // A tight synth "tick-thock": click transient plus a short pitched body.
    ['tap', make(0.12, (c) => {
      const n = noise(c, 0.03);
      const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 3000;
      n.connect(f).connect(env(c, 0.5, 0.001, 0.025)); n.start(0);
      tone(c, 'triangle', 1400, 700, 0.55, 0.07);
    })],
    ['great', make(0.1, (c) => {
      tone(c, 'triangle', 1100, 600, 0.4, 0.06);
    })],
    // Metallic chime: inharmonic partials, a little longer.
    ['critical', make(0.45, (c) => {
      const n = noise(c, 0.03);
      const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = 5000;
      n.connect(f).connect(env(c, 0.45, 0.001, 0.03)); n.start(0);
      for (const [ratio, peak] of [[1, 0.35], [2.76, 0.22], [5.4, 0.14], [8.93, 0.08]]) tone(c, 'sine', 1320 * ratio, 1320 * ratio * 0.995, peak, 0.38);
    })],
    // Whoosh / snap: a fast bandpass sweep over noise plus a high blip.
    ['flick', make(0.16, (c) => {
      const n = noise(c, 0.16);
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 2.5;
      f.frequency.setValueAtTime(1800, 0); f.frequency.exponentialRampToValueAtTime(9000, 0.1);
      n.connect(f).connect(env(c, 0.9, 0.004, 0.13)); n.start(0);
      tone(c, 'square', 2400, 3600, 0.08, 0.05);
    })],
    ['trace', make(0.06, (c) => { tone(c, 'sine', 2600, 2400, 0.22, 0.045); })],
    ['tick', make(0.04, (c) => { tone(c, 'sine', 3200, 3000, 0.1, 0.03); })],
    ['release', make(0.08, (c) => { tone(c, 'triangle', 900, 1200, 0.3, 0.06); })],
    ['click', make(0.05, (c) => { tone(c, 'square', 1000, 1000, 0.25, 0.03); })],
    ['clickHi', make(0.05, (c) => { tone(c, 'square', 1500, 1500, 0.3, 0.03); })],
  ];
  for (const [name, job] of jobs) buffers.set(name, await job);
}

/** A click track (for calibration): `beats` clicks at `bpm`, starting after `lead` seconds. */
export async function clickTrack(bpm: number, beats: number, lead: number): Promise<AudioBuffer> {
  const c = context();
  await ready();
  const sr = c.sampleRate;
  const spb = 60 / bpm;
  const len = lead + beats * spb + 0.5;
  const out = c.createBuffer(1, Math.ceil(len * sr), sr);
  const d = out.getChannelData(0);
  for (let i = 0; i < beats; i++) {
    const src = buffers.get(i % 4 === 0 ? 'clickHi' : 'click')!.getChannelData(0);
    const at = Math.round((lead + i * spb) * sr);
    for (let k = 0; k < src.length && at + k < d.length; k++) d[at + k] += src[k] * 0.9;
  }
  return out;
}
