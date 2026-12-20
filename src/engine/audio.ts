/**
 * Audio: one AudioContext for the whole game, unlocked by the first touch; music and hit-sound
 * volume buses; hit sounds pre-rendered into AudioBuffers so they play with no synthesis delay.
 *
 * iOS: the context starts suspended until a touch, can be "interrupted" by a call, Siri or an
 * alarm, and Web Audio is muted by the silent switch unless the page's audio session says it
 * plays media (navigator.audioSession, Safari 16.4+). All of that is handled here; the game
 * hears about any state change through onState().
 */

export type SfxName = 'tap' | 'great' | 'good' | 'critical' | 'flick' | 'trace' | 'tick' | 'release' | 'click' | 'clickHi' | 'uiTick' | 'uiPick' | 'uiBack';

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
    // Hit sounds go through a gentle limiter, so a dense chord or a stack of ticks stays loud and
    // clear without clipping.
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -8;
    limit.knee.value = 6;
    limit.ratio.value = 6;
    limit.attack.value = 0.001;
    limit.release.value = 0.08;
    sfx.connect(limit).connect(ctx.destination);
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

  const hp = (c: OfflineAudioContext, f: number) => { const b = c.createBiquadFilter(); b.type = 'highpass'; b.frequency.value = f; return b; };
  const bp = (c: OfflineAudioContext, f: number, q: number) => { const b = c.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q; return b; };

  // Each judgement and note type has its own sound, so a player hears what happened without
  // looking: PERFECT is bright and snappy, GREAT a step duller, GOOD/BAD a soft thud; flicks swish,
  // criticals ring, traces and ticks tink. All short, with a hard attack right on the hit.
  const jobs: [SfxName, number, Promise<AudioBuffer>][] = [
    // PERFECT: a crisp click, a bright pitched "tock" and a little low body.
    ['tap', 0.95, make(0.14, (c) => {
      const n = noise(c, 0.02);
      n.connect(hp(c, 2500)).connect(env(c, 0.9, 0.0005, 0.018)); n.start(0);
      tone(c, 'triangle', 1900, 950, 0.7, 0.075);
      tone(c, 'sine', 520, 300, 0.55, 0.09);
      tone(c, 'square', 3800, 3800, 0.05, 0.02);
    })],
    // GREAT: the same family, lower and softer.
    ['great', 0.75, make(0.12, (c) => {
      const n = noise(c, 0.015);
      n.connect(hp(c, 1800)).connect(env(c, 0.5, 0.0005, 0.014)); n.start(0);
      tone(c, 'triangle', 1250, 700, 0.6, 0.065);
      tone(c, 'sine', 420, 260, 0.45, 0.07);
    })],
    // GOOD / BAD: a muffled thud.
    ['good', 0.55, make(0.1, (c) => {
      tone(c, 'sine', 330, 180, 0.8, 0.07);
      const n = noise(c, 0.03);
      n.connect(bp(c, 700, 1.2)).connect(env(c, 0.3, 0.001, 0.03)); n.start(0);
    })],
    // Critical: the PERFECT click with a bell on top (inharmonic partials ring for a moment).
    ['critical', 0.95, make(0.5, (c) => {
      const n = noise(c, 0.03);
      n.connect(hp(c, 4000)).connect(env(c, 0.8, 0.0005, 0.025)); n.start(0);
      tone(c, 'triangle', 2100, 1050, 0.45, 0.07);
      for (const [ratio, peak] of [[1, 0.42], [2.76, 0.26], [5.4, 0.16], [8.93, 0.1]]) tone(c, 'sine', 1480 * ratio, 1480 * ratio * 0.996, peak, 0.42);
    })],
    // Flick: a fast rising swish with a snap at the front.
    ['flick', 0.95, make(0.2, (c) => {
      const n = noise(c, 0.2);
      const f = bp(c, 1500, 3);
      f.frequency.setValueAtTime(1500, 0); f.frequency.exponentialRampToValueAtTime(10000, 0.12);
      n.connect(f).connect(env(c, 1, 0.003, 0.16)); n.start(0);
      const k = noise(c, 0.015);
      k.connect(hp(c, 3000)).connect(env(c, 0.7, 0.0005, 0.012)); k.start(0);
      tone(c, 'triangle', 1600, 3400, 0.35, 0.07);
    })],
    // Trace: a short glassy tink.
    ['trace', 0.7, make(0.08, (c) => { tone(c, 'sine', 2900, 2750, 0.6, 0.055); tone(c, 'sine', 5800, 5600, 0.18, 0.03); })],
    // Hold tick: quieter still, so long holds don't get noisy.
    ['tick', 0.4, make(0.05, (c) => { tone(c, 'sine', 3300, 3150, 0.5, 0.032); })],
    // Hold end: a small rising blip.
    ['release', 0.75, make(0.1, (c) => { tone(c, 'triangle', 900, 1600, 0.6, 0.07); tone(c, 'sine', 1800, 3000, 0.2, 0.05); })],
    ['click', 0.6, make(0.05, (c) => { tone(c, 'square', 1000, 1000, 0.25, 0.03); })],
    ['clickHi', 0.75, make(0.05, (c) => { tone(c, 'square', 1500, 1500, 0.3, 0.03); })],
    // Menus: a soft glassy tick for swipes, a rising two-note chime for picks, a falling one for back.
    ['uiTick', 0.35, make(0.04, (c) => { tone(c, 'sine', 2600, 2400, 0.5, 0.022); })],
    ['uiPick', 0.45, make(0.16, (c) => { tone(c, 'sine', 1320, 1320, 0.5, 0.06); tone(c, 'sine', 1980, 1980, 0.45, 0.12); })],
    ['uiBack', 0.4, make(0.12, (c) => { tone(c, 'sine', 1760, 1760, 0.45, 0.05); tone(c, 'sine', 1175, 1175, 0.4, 0.09); })],
  ];
  // Normalise each to its own peak level: loud enough to cut through the music, balanced between them.
  for (const [name, level, job] of jobs) {
    const buf = await job;
    const d = buf.getChannelData(0);
    let peak = 0;
    for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
    if (peak > 0) { const k = level / peak; for (let i = 0; i < d.length; i++) d[i] *= k; }
    buffers.set(name, buf);
  }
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
