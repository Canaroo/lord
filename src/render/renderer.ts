/**
 * Draws the game on one canvas at the device's resolution: a synthwave sky, the perspective
 * highway, every note type, hold ribbons, chord bars, hit effects and the HUD.
 *
 * Speed: everything that doesn't move each frame (sky, highway, glows, note bodies) is drawn once
 * into offscreen canvases when the layout changes, then stamped with drawImage. Notes use
 * 3-slice sprites, so any width costs three stamps. Particles, rings and flashes come from fixed
 * pools (typed arrays), so a dense Master section makes no garbage.
 */
import type { Compiled, Judgement, Obj } from '../chart/compile.ts';
import { holdSpan } from '../chart/compile.ts';
import { SUBLANES } from '../chart/schema.ts';
import type { Stats } from '../game/judge.ts';
import { FLICK_TILT } from '../game/judge.ts';
import type { Layout } from './geometry.ts';
import { depthAtY, scaleAt, xAt, yAt } from './geometry.ts';

export const FONT = '"Orbitron", "Rajdhani", system-ui, sans-serif';
export const UI_FONT = '"Rajdhani", system-ui, sans-serif';

export const COLORS = {
  tap: ['#9ff8ff', '#19a9ff', '#2bd9ff'],
  critical: ['#fff6b8', '#ffad14', '#ffd23a'],
  // Flicks: hot magenta with a white outline, unlike any other note (taps cyan, holds violet).
  flick: ['#ffd3ec', '#ff0f74', '#ff2a8a'],
  hold: ['#e2ccff', '#8a4dff', '#b07bff'],
  trace: ['#c8fff0', '#18cf95', '#5cffc4'],
} as const;
type Look = keyof typeof COLORS;

/** Flick arrow size limits, in note heights, and how long one glide of it takes (s). */
const ARROW_MIN = 2.0, ARROW_MAX = 2.8, ARROW_PERIOD = 0.6;
const JUDGE_TEXT: Record<Judgement, string> = { perfect: 'PERFECT', great: 'GREAT', good: 'GOOD', bad: 'BAD', miss: 'MISS' };
const JUDGE_COLOR: Record<Judgement, string> = { perfect: '#7ff8ff', great: '#ff8fe0', good: '#7dffb0', bad: '#b08cff', miss: '#9aa0b8' };

export interface FingerView { x: number; y: number; lane: number }

export interface View {
  c: Compiled;
  t: number;
  travel: number;
  beat: number;
  fingers: FingerView[];
  stats: Stats;
  maxScore: number;
  fever: number;
  chordLines: boolean;
  apIndicator: boolean;
  feverFx: boolean;
  title: string;
  label: string;
  progress: number;
  countdown: number | null;
  cue: string | null;
  paused: boolean;
}

// ---- small helpers ----------------------------------------------------------------------------

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return [c, c.getContext('2d')!];
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, h / 2, w / 2);
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

interface Slice { img: HTMLCanvasElement; cap: number; pad: number; bodyH: number }

// ---- the renderer ------------------------------------------------------------------------------

export class Renderer {
  readonly el: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  L!: Layout;
  private scale = 1;
  private sky!: HTMLCanvasElement;
  private road!: HTMLCanvasElement;
  private roadFever!: HTMLCanvasElement;
  private lineGlow!: HTMLCanvasElement;
  private notes = new Map<string, Slice>();
  private arrows = new Map<string, HTMLCanvasElement>();
  private diamond = new Map<string, HTMLCanvasElement>();
  private dots: HTMLCanvasElement[] = [];
  private column!: HTMLCanvasElement;
  private span = { lane: 0, width: 0 };
  private ribbon = new Float32Array(4 * 96);

  // pools
  private readonly P = 420;
  private px = new Float32Array(this.P); private py = new Float32Array(this.P);
  private pvx = new Float32Array(this.P); private pvy = new Float32Array(this.P);
  private plife = new Float32Array(this.P); private pmax = new Float32Array(this.P);
  private psize = new Float32Array(this.P); private pcol = new Uint8Array(this.P);
  private pnext = 0;
  private readonly R = 32;
  private rx = new Float32Array(this.R); private ry = new Float32Array(this.R);
  private rw = new Float32Array(this.R); private rlife = new Float32Array(this.R); private rcol = new Uint8Array(this.R);
  private rnext = 0;
  private readonly F = 32;
  private fl = new Float32Array(this.F); private fw = new Float32Array(this.F);
  private flife = new Float32Array(this.F); private fcol = new Uint8Array(this.F); private fint = new Float32Array(this.F);
  private fnext = 0;
  // Flares: a burst of light along the line where a note was hit.
  private readonly Q = 24;
  private qx0 = new Float32Array(this.Q); private qx1 = new Float32Array(this.Q);
  private qlife = new Float32Array(this.Q); private qcol = new Uint8Array(this.Q); private qint = new Float32Array(this.Q);
  private qnext = 0;
  // Streaks: a flicked note's arrow shooting off the way it was flicked.
  private readonly S = 16;
  private sx = new Float32Array(this.S); private sy = new Float32Array(this.S);
  private sdir = new Uint8Array(this.S); private slife = new Float32Array(this.S); private scrit = new Uint8Array(this.S); private ssize = new Float32Array(this.S);
  private snext = 0;
  private flares: HTMLCanvasElement[] = [];
  private popup = { text: '', color: '', at: -9, sub: '', subColor: '', miss: false };
  private comboAt = -9;
  private lastCombo = 0;
  private broken = { value: 0, at: -9 };
  private milestoneAt = -9;
  private shownScore = 0;
  private lifeLag = 1000;
  private lifeHitAt = -9;
  private lastLife = 1000;
  private badge = { kind: '', lost: '', lostAt: -9 };
  private lastFrame = 0;
  private gridPhase = 0;
  private now = 0;
  private dt = 0;

  constructor(el: HTMLCanvasElement) {
    this.el = el;
    this.g = el.getContext('2d', { alpha: false, desynchronized: true } as CanvasRenderingContext2DSettings)!;
  }

  /** (Re)build for a new screen size. */
  setLayout(L: Layout, scale: number): void {
    this.L = L;
    this.scale = scale;
    this.el.width = Math.round(L.w * scale);
    this.el.height = Math.round(L.h * scale);
    this.buildSky();
    this.road = this.buildRoad(false);
    this.roadFever = this.buildRoad(true);
    this.buildSprites();
  }

  // ---- static layers ----

  private buildSky() {
    const { w, h } = this.L, k = this.scale;
    const [c, g] = canvas(w * k, h * k);
    g.scale(k, k);
    const sky = g.createLinearGradient(0, 0, 0, h);
    sky.addColorStop(0, '#05021a');
    sky.addColorStop(0.45, '#1a0840');
    sky.addColorStop(0.72, '#4a0f5e');
    sky.addColorStop(1, '#12051f');
    g.fillStyle = sky;
    g.fillRect(0, 0, w, h);
    // Stars.
    let seed = 42;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 90; i++) {
      g.globalAlpha = 0.25 + rnd() * 0.6;
      g.fillStyle = rnd() < 0.2 ? '#ffd6f5' : '#cfe8ff';
      const r = rnd() < 0.1 ? 1.4 : 0.8;
      g.fillRect(rnd() * w, rnd() * h * 0.5, r, r);
    }
    g.globalAlpha = 1;
    // The sun on the horizon, cut by stripes.
    const hz = this.L.yF + (this.L.yJ - this.L.yF) * 0.18;
    const sr = h * 0.3;
    const sun = g.createLinearGradient(0, hz - sr, 0, hz + sr * 0.2);
    sun.addColorStop(0, '#ffe26b');
    sun.addColorStop(0.5, '#ff6aa8');
    sun.addColorStop(1, '#a0207a');
    g.save();
    g.beginPath();
    g.arc(this.L.cx, hz, sr, Math.PI, 0);
    g.closePath();
    g.clip();
    g.fillStyle = sun;
    g.shadowColor = '#ff4fb8';
    g.fillRect(this.L.cx - sr, hz - sr, sr * 2, sr);
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 7; i++) {
      const y = hz - sr * 0.55 + i * sr * 0.085;
      g.fillRect(this.L.cx - sr, y, sr * 2, 1.2 + i * 0.9);
    }
    g.restore();
    // Haze over the horizon.
    const haze = g.createRadialGradient(this.L.cx, hz, 0, this.L.cx, hz, w * 0.6);
    haze.addColorStop(0, 'rgba(255,80,170,0.28)');
    haze.addColorStop(1, 'rgba(255,80,170,0)');
    g.fillStyle = haze;
    g.fillRect(0, 0, w, h);
    // Mountains.
    g.fillStyle = '#16052c';
    g.beginPath();
    g.moveTo(0, hz + 4);
    let x = 0;
    seed = 7;
    while (x < w) {
      const peak = hz - (8 + rnd() * h * 0.08);
      g.lineTo(x + 20 + rnd() * 30, peak);
      x += 50 + rnd() * 60;
      g.lineTo(x, hz + 2);
    }
    g.lineTo(w, h);
    g.lineTo(0, h);
    g.closePath();
    g.fill();
    // The floor below the horizon.
    const floor = g.createLinearGradient(0, hz, 0, h);
    floor.addColorStop(0, '#1a0638');
    floor.addColorStop(1, '#07021a');
    g.fillStyle = floor;
    g.fillRect(0, hz + 2, w, h - hz);
    this.sky = c;
  }

  private buildRoad(fever: boolean): HTMLCanvasElement {
    const L = this.L, k = this.scale;
    const [c, g] = canvas(L.w * k, L.h * k);
    g.scale(k, k);
    // The road runs to the bottom of the screen (depth just below 0; the scale must stay positive).
    const dBottom = depthAtY(L, L.h + 2);
    const top = yAt(L, 1), bot = yAt(L, dBottom);
    const sT = scaleAt(L, 1), sB = scaleAt(L, dBottom);
    const corner = (lane: number, s: number, y: number) => [xAt(L, lane, s), y] as const;
    const path = () => {
      g.beginPath();
      g.moveTo(...corner(0, sT, top));
      g.lineTo(...corner(SUBLANES, sT, top));
      g.lineTo(...corner(SUBLANES, sB, bot));
      g.lineTo(...corner(0, sB, bot));
      g.closePath();
    };
    path();
    const fill = g.createLinearGradient(0, top, 0, bot);
    fill.addColorStop(0, fever ? 'rgba(60,10,60,0.55)' : 'rgba(8,6,34,0.4)');
    fill.addColorStop(0.7, fever ? 'rgba(30,6,40,0.9)' : 'rgba(6,4,26,0.88)');
    fill.addColorStop(1, 'rgba(4,2,16,0.95)');
    g.fillStyle = fill;
    g.fill();
    // Sublane dividers: every 2 brighter, the centre brightest.
    for (let lane = 1; lane < SUBLANES; lane++) {
      const major = lane % 2 === 0;
      g.strokeStyle = lane === 6 ? (fever ? 'rgba(255,200,120,0.4)' : 'rgba(120,220,255,0.32)') : major ? 'rgba(160,140,255,0.2)' : 'rgba(160,140,255,0.07)';
      g.lineWidth = major ? 1.2 : 0.8;
      g.beginPath();
      g.moveTo(...corner(lane, sT, top));
      g.lineTo(...corner(lane, sB, bot));
      g.stroke();
    }
    // Neon rails.
    const rail = (lane: number, color: string) => {
      g.save();
      g.strokeStyle = color;
      g.shadowColor = color;
      g.shadowBlur = 12;
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(...corner(lane, sT, top));
      g.lineTo(...corner(lane, sB, bot));
      g.stroke();
      g.restore();
    };
    rail(0, fever ? '#ffcf4a' : '#36e6ff');
    rail(SUBLANES, fever ? '#ffcf4a' : '#ff4fb8');
    // The judgement line.
    const yJ = L.yJ, sJ = 1;
    g.save();
    g.shadowColor = fever ? '#ffd23a' : '#7ff8ff';
    g.shadowBlur = 16;
    g.strokeStyle = fever ? '#fff0b0' : '#e8fdff';
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(xAt(L, 0, sJ) - 6, yJ);
    g.lineTo(xAt(L, SUBLANES, sJ) + 6, yJ);
    g.stroke();
    g.restore();
    // A faint band around the line: where to play.
    const band = g.createLinearGradient(0, yJ - L.fxH * 1.6, 0, yJ + L.fxH * 1.6);
    band.addColorStop(0, 'rgba(120,230,255,0)');
    band.addColorStop(0.5, fever ? 'rgba(255,200,80,0.16)' : 'rgba(120,230,255,0.12)');
    band.addColorStop(1, 'rgba(120,230,255,0)');
    g.fillStyle = band;
    g.fillRect(xAt(L, 0, 1), yJ - L.fxH * 1.6, L.wJ, L.fxH * 3.2);
    return c;
  }

  private buildSprites() {
    const L = this.L, k = this.scale;
    const H = Math.max(8, Math.round(L.noteH * k));
    const pad = Math.round(H * 0.5);
    const slice = (look: Look, thin: boolean, outlined = look === 'flick' && !thin): Slice => {
      const [c0, c1, glow] = COLORS[look];
      const bodyH = thin ? Math.round(H * 0.42) : H;
      const cap = Math.round(bodyH * 0.9);
      const W = cap * 2 + 8;
      const [c, g] = canvas(W + pad * 2, bodyH + pad * 2);
      g.save();
      g.shadowColor = glow;
      g.shadowBlur = pad * 0.9;
      const grad = g.createLinearGradient(0, pad, 0, pad + bodyH);
      grad.addColorStop(0, c0);
      grad.addColorStop(0.55, c1);
      grad.addColorStop(1, c1);
      roundRect(g, pad, pad, W, bodyH, bodyH * 0.38);
      g.fillStyle = grad;
      g.fill();
      g.restore();
      // Dark rim and a bright core: reads on any background.
      roundRect(g, pad + 0.5, pad + 0.5, W - 1, bodyH - 1, bodyH * 0.38);
      if (outlined) {
        // A bright white outline: a flick reads as a flick before its arrow does, and a timed
        // hold end (let go on it) as a solid cap, unlike the thin end of a let-go-whenever hold.
        g.strokeStyle = '#ffffff';
        g.lineWidth = Math.max(1.5, bodyH * 0.13);
      } else {
        g.strokeStyle = 'rgba(10,0,30,0.65)';
        g.lineWidth = Math.max(1, bodyH * 0.08);
      }
      g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.85)';
      roundRect(g, pad + cap * 0.35, pad + bodyH * 0.38, W - cap * 0.7, Math.max(1, bodyH * 0.16), bodyH * 0.08);
      g.fill();
      return { img: c, cap: cap + pad, pad, bodyH };
    };
    this.notes.clear();
    for (const look of Object.keys(COLORS) as Look[]) {
      this.notes.set(look, slice(look, false));
      this.notes.set(look + ':thin', slice(look, true));
    }
    for (const look of ['hold', 'critical'] as Look[]) this.notes.set(look + ':cap', slice(look, false, true));
    // Flick arrows: a bold double dart per direction, straight up or tilted FLICK_TILT to
    // either side, and a small white chevron for the note body (same tilt).
    this.arrows.clear();
    // A swept dart (apex about 65°): unlike a wide chevron, it still points when tilted.
    const chevron = (g: CanvasRenderingContext2D, S: number) => {
      g.beginPath();
      g.moveTo(0, -S * 0.34);
      g.lineTo(S * 0.27, S * 0.16);
      g.lineTo(0, S * 0.04);
      g.lineTo(-S * 0.27, S * 0.16);
      g.closePath();
    };
    const rot: Record<string, number> = { up: 0, left: -FLICK_TILT, right: FLICK_TILT };
    for (const look of ['flick', 'critical'] as Look[]) {
      for (const dir of ['up', 'left', 'right']) {
        const S = Math.round(H * ARROW_MAX * 1.25);
        const [c, g] = canvas(S, S);
        g.translate(S / 2, S / 2);
        g.rotate(rot[dir]);
        const [c0, c1, glow] = COLORS[look];
        const grad = g.createLinearGradient(0, -S * 0.44, 0, S * 0.34);
        grad.addColorStop(0, '#ffffff');
        grad.addColorStop(0.3, c0);
        grad.addColorStop(1, c1);
        // The trailing chevron: dimmer and smaller, so the pair reads as motion.
        g.save();
        g.translate(0, S * 0.2);
        g.scale(0.72, 0.72);
        g.globalAlpha = 0.6;
        g.shadowColor = glow;
        g.shadowBlur = S * 0.08;
        g.fillStyle = grad;
        chevron(g, S);
        g.fill();
        g.restore();
        // The lead chevron: dark rim for contrast on any background, then fill and a white edge.
        g.save();
        g.translate(0, -S * 0.1);
        g.lineJoin = 'round';
        chevron(g, S);
        g.strokeStyle = 'rgba(20,0,35,0.75)';
        g.lineWidth = Math.max(2, S * 0.07);
        g.stroke();
        g.shadowColor = glow;
        g.shadowBlur = S * 0.12;
        g.fillStyle = grad;
        g.fill();
        g.shadowBlur = 0;
        g.strokeStyle = 'rgba(255,255,255,0.95)';
        g.lineWidth = Math.max(1.2, S * 0.03);
        g.stroke();
        g.restore();
        this.arrows.set(look + ':' + dir, c);
      }
    }
    for (const dir of ['up', 'left', 'right']) {
      const S = Math.round(H * 1.15);
      const [c, g] = canvas(S, S);
      g.translate(S / 2, S / 2 + S * 0.04);
      g.rotate(rot[dir]);
      g.fillStyle = '#ffffff';
      g.strokeStyle = 'rgba(60,0,40,0.7)';
      g.lineWidth = Math.max(1, S * 0.06);
      g.lineJoin = 'round';
      chevron(g, S * 0.9);
      g.stroke();
      g.fill();
      this.arrows.set('mark:' + dir, c);
    }
    // Diamonds: trace nodes and hold ticks.
    this.diamond.clear();
    for (const look of Object.keys(COLORS) as Look[]) {
      const S = Math.round(H * 1.3);
      const [c, g] = canvas(S, S);
      const [c0, , glow] = COLORS[look];
      g.translate(S / 2, S / 2);
      g.shadowColor = glow;
      g.shadowBlur = S * 0.25;
      g.fillStyle = c0;
      g.beginPath();
      g.moveTo(0, -S * 0.3); g.lineTo(S * 0.3, 0); g.lineTo(0, S * 0.3); g.lineTo(-S * 0.3, 0);
      g.closePath();
      g.fill();
      g.strokeStyle = 'rgba(20,0,40,0.7)';
      g.lineWidth = Math.max(1, S * 0.05);
      g.stroke();
      this.diamond.set(look, c);
    }
    // Glow dots for particles, one per colour index.
    const dotColors = ['#7ff8ff', '#ffd23a', '#ff4fb8', '#b07bff', '#5cffc4', '#ffffff'];
    this.dots = dotColors.map((col) => {
      const S = Math.round(16 * k);
      const [c, g] = canvas(S, S);
      const r = g.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
      r.addColorStop(0, '#ffffff');
      r.addColorStop(0.25, col);
      r.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = r;
      g.fillRect(0, 0, S, S);
      return c;
    });
    // Hit flares: a soft horizontal burst, white in the middle, one per colour.
    this.flares = dotColors.map((col) => {
      const W = Math.round(128 * k), Hh = Math.round(48 * k);
      const [c, g] = canvas(W, Hh);
      g.translate(W / 2, Hh / 2);
      g.scale(W / Hh, 1);
      const r = g.createRadialGradient(0, 0, 0, 0, 0, Hh / 2);
      r.addColorStop(0, 'rgba(255,255,255,1)');
      r.addColorStop(0.18, col);
      r.addColorStop(0.55, col + '55');
      r.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = r;
      g.fillRect(-Hh / 2, -Hh / 2, Hh, Hh);
      return c;
    });
    // A lane flash column.
    const [col, cg] = canvas(32, Math.round(L.h * 0.45 * k));
    const grad = cg.createLinearGradient(0, col.height, 0, 0);
    grad.addColorStop(0, 'rgba(255,255,255,0.55)');
    grad.addColorStop(0.4, 'rgba(255,255,255,0.15)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    cg.fillStyle = grad;
    cg.fillRect(0, 0, 32, col.height);
    this.column = col;
    // The line's flare.
    const [lg, lgg] = canvas(64, Math.round(L.fxH * 3 * k));
    const lgrad = lgg.createLinearGradient(0, 0, 0, lg.height);
    lgrad.addColorStop(0, 'rgba(255,220,120,0)');
    lgrad.addColorStop(0.5, 'rgba(255,220,120,0.7)');
    lgrad.addColorStop(1, 'rgba(255,220,120,0)');
    lgg.fillStyle = lgrad;
    lgg.fillRect(0, 0, 64, lg.height);
    this.lineGlow = lg;
  }

  // ---- effects -------------------------------------------------------------------------------

  private colorIndex(o: Obj): number {
    if (o.critical) return 1;
    if (o.kind === 'flick' || (o.kind === 'holdEnd' && o.style === 'flick')) return 2;
    if (o.kind === 'trace' || o.kind === 'holdTick') return 4;
    if (o.hold) return 3;
    return 0;
  }

  /** A note was hit: flash its lanes, a flare along the line, a ring, sparks; flicks shoot their arrow. */
  hit(o: Obj, result: Judgement, lane: number): void {
    if (result === 'miss') return;
    const L = this.L;
    const small = o.kind === 'holdTick' || o.kind === 'trace';
    const ci = this.colorIndex(o);
    const center = o.kind === 'holdTick' ? lane : o.lane + o.width / 2;
    const x = xAt(L, center, 1), y = L.yJ;
    // Brighter and bigger the better the timing, so PERFECT reads at a glance.
    const power = result === 'perfect' ? 1 : result === 'great' ? 0.7 : result === 'good' ? 0.45 : 0.25;
    const halfW = (o.width / SUBLANES) * L.wJ * 0.5;
    if (!small) {
      const f = this.fnext++ % this.F;
      this.fl[f] = o.lane; this.fw[f] = o.width; this.flife[f] = 1; this.fcol[f] = ci; this.fint[f] = power;
      const q = this.qnext++ % this.Q;
      this.qx0[q] = x - halfW; this.qx1[q] = x + halfW; this.qlife[q] = 1; this.qcol[q] = ci; this.qint[q] = power;
      if (result === 'perfect' || result === 'great') {
        const r = this.rnext++ % this.R;
        this.rx[r] = x; this.ry[r] = y; this.rw[r] = halfW + 10; this.rlife[r] = 1; this.rcol[r] = ci;
        if (o.critical && result === 'perfect') {
          const r2 = this.rnext++ % this.R;
          this.rx[r2] = x; this.ry[r2] = y; this.rw[r2] = halfW * 1.15 + 14; this.rlife[r2] = 1.2; this.rcol[r2] = 1;
        }
      }
      const flick = o.kind === 'flick' || (o.kind === 'holdEnd' && o.style === 'flick');
      if (flick) {
        const st = this.snext++ % this.S;
        this.sx[st] = x; this.sy[st] = y - L.noteH * 0.8; this.slife[st] = 1; this.scrit[st] = o.critical ? 1 : 0;
        this.sdir[st] = o.dir === 'left' ? 1 : o.dir === 'right' ? 2 : 0;
        this.ssize[st] = this.arrowSize(o);
      }
    } else {
      const q = this.qnext++ % this.Q;
      const hw = Math.min(halfW, L.laneW * 1.2);
      this.qx0[q] = x - hw; this.qx1[q] = x + hw; this.qlife[q] = 0.7; this.qcol[q] = ci; this.qint[q] = 0.5;
    }
    const n = small ? 3 : result === 'perfect' ? (o.critical ? 24 : 14) : result === 'great' ? 8 : 4;
    const up = o.kind === 'flick' || o.style === 'flick';
    const side = o.dir === 'left' ? -1 : o.dir === 'right' ? 1 : 0;
    for (let i = 0; i < n; i++) {
      const p = this.pnext++ % this.P;
      this.px[p] = x + (Math.random() * 2 - 1) * halfW;
      this.py[p] = y;
      this.pvx[p] = (Math.random() * 2 - 1) * (small ? 60 : 160) + (up ? side * 420 * Math.sin(FLICK_TILT) : 0);
      this.pvy[p] = -(up ? 260 + Math.random() * 380 : 90 + Math.random() * 260) * (0.6 + 0.4 * power);
      this.pmax[p] = this.plife[p] = 0.35 + Math.random() * 0.35;
      this.psize[p] = (small ? 5 : o.critical ? 11 : 8) * (0.6 + Math.random() * 0.6);
      this.pcol[p] = Math.random() < 0.25 ? 5 : ci;
    }
  }

  /** A finger touched the highway: a faint flash in its lane, so every touch is seen. */
  touch(lane: number): void {
    if (lane < -0.5 || lane > SUBLANES + 0.5) return;
    const f = this.fnext++ % this.F;
    const w = 1.6;
    this.fl[f] = Math.max(0, Math.min(SUBLANES - w, lane - w / 2)); this.fw[f] = w; this.flife[f] = 0.8; this.fcol[f] = 5; this.fint[f] = 0.28;
  }

  judgement(result: Judgement, delta: number, wrongDir: boolean, fastLate: boolean, now: number): void {
    this.popup.text = JUDGE_TEXT[result];
    this.popup.color = JUDGE_COLOR[result];
    this.popup.at = now;
    this.popup.miss = result === 'miss';
    this.popup.sub = '';
    if (wrongDir && fastLate) { this.popup.sub = 'FLICK'; this.popup.subColor = '#ff6ad5'; }
    else if (fastLate && (result === 'great' || result === 'good' || result === 'bad')) {
      this.popup.sub = delta < 0 ? 'FAST' : 'LATE';
      this.popup.subColor = delta < 0 ? '#59c8ff' : '#ff9a4a';
    }
  }

  comboPop(now: number): void { this.comboAt = now; }

  reset(): void {
    this.plife.fill(0); this.rlife.fill(0); this.flife.fill(0); this.qlife.fill(0); this.slife.fill(0);
    this.popup.at = -9; this.comboAt = -9; this.milestoneAt = -9; this.broken.at = -9;
    this.lastCombo = 0; this.shownScore = 0; this.lifeLag = 1000; this.lastLife = 1000; this.lifeHitAt = -9;
    this.badge = { kind: '', lost: '', lostAt: -9 };
  }

  // ---- frames ----------------------------------------------------------------------------------

  /** Menus: just the sky and its moving floor. */
  drawIdle(timeSec: number): void {
    const g = this.g, k = this.scale;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.sky, 0, 0);
    g.setTransform(k, 0, 0, k, 0, 0);
    this.floorGrid(timeSec * 0.6, 0);
  }

  private floorGrid(phase: number, fever: number) {
    const g = this.g, L = this.L;
    const hz = L.yF + (L.yJ - L.yF) * 0.18 + 2;
    g.save();
    g.strokeStyle = fever > 0.05 ? `rgba(255,${Math.round(120 + 80 * fever)},200,${0.2 + 0.25 * fever})` : 'rgba(255,79,184,0.22)';
    g.lineWidth = 1;
    g.beginPath();
    const f = phase % 1;
    for (let i = 0; i < 10; i++) {
      const z = (i + 1 - f) / 10;
      const y = hz + (L.h - hz) * Math.pow(1 - z, 2.2);
      g.moveTo(0, y);
      g.lineTo(L.w, y);
    }
    for (let i = -8; i <= 8; i++) {
      g.moveTo(L.cx + i * L.w * 0.02, hz);
      g.lineTo(L.cx + i * L.w * 0.16, L.h);
    }
    g.stroke();
    g.restore();
  }

  draw(v: View): void {
    const g = this.g, L = this.L, k = this.scale;
    const now = performance.now() / 1000;
    const dt = Math.min(0.05, Math.max(0, now - (this.lastFrame || now)));
    this.lastFrame = now;
    this.now = now;
    this.dt = v.paused ? 0 : dt;
    const fever = v.feverFx ? v.fever : 0;

    // Sky, floor, highway.
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.drawImage(this.sky, 0, 0);
    g.setTransform(k, 0, 0, k, 0, 0);
    this.gridPhase = v.beat * 0.5;
    this.floorGrid(this.gridPhase, fever);
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.drawImage(this.road, 0, 0);
    if (fever > 0.01) { g.globalAlpha = fever; g.drawImage(this.roadFever, 0, 0); g.globalAlpha = 1; }
    g.setTransform(k, 0, 0, k, 0, 0);

    // The beat pulses the line and the rails (stronger on the first beat of a bar). It decays fast,
    // so it marks the tempo without blurring where the line is.
    if (v.beat >= 0 && !v.paused) {
      const ph = v.beat - Math.floor(v.beat);
      const down = Math.floor(v.beat) % 4 === 0;
      const kick = Math.pow(1 - ph, 3) * (down ? 1 : 0.6);
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = (0.22 + 0.2 * fever) * kick;
      g.drawImage(this.lineGlow, xAt(L, 0, 1), L.yJ - L.fxH * 1.5, L.wJ, L.fxH * 3);
      const sT = scaleAt(L, 1), yT = yAt(L, 1);
      g.globalAlpha = 0.5 * kick;
      g.lineWidth = 2 + 2 * kick;
      g.strokeStyle = fever > 0.5 ? '#ffe08a' : '#ffffff';
      g.beginPath();
      g.moveTo(xAt(L, 0, sT), yT); g.lineTo(xAt(L, 0, 1), L.yJ);
      g.moveTo(xAt(L, SUBLANES, sT), yT); g.lineTo(xAt(L, SUBLANES, 1), L.yJ);
      g.stroke();
      g.globalAlpha = 0.35 * kick;
      g.fillStyle = '#ffffff';
      g.fillRect(xAt(L, 0, 1), L.yJ - 1, L.wJ, 2);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }

    // Fingers on the highway: a soft column where each one is.
    g.globalCompositeOperation = 'lighter';
    for (const f of v.fingers) {
      if (f.lane < -1 || f.lane > SUBLANES + 1) continue;
      const lane = Math.floor(Math.max(0, Math.min(SUBLANES - 1, f.lane)));
      g.globalAlpha = 0.22;
      g.drawImage(this.column, xAt(L, lane, 1), L.yJ - this.column.height / k * 0.6, L.laneW, this.column.height / k * 0.6 + L.noteH);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';

    // Lane flashes.
    g.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.F; i++) {
      if (this.flife[i] <= 0) continue;
      this.flife[i] -= this.dt * 4.5;
      const fl = Math.max(0, this.flife[i]);
      g.globalAlpha = fl * fl * 0.85 * this.fint[i];
      const x0 = xAt(L, this.fl[i], 1), x1 = xAt(L, this.fl[i] + this.fw[i], 1);
      const hh = this.column.height / k;
      g.drawImage(this.column, x0, L.yJ - hh, x1 - x0, hh);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';

    this.drawHolds(v);
    if (v.chordLines) this.drawChords(v);
    this.drawNotes(v);
    this.drawFx(this.dt);
    this.drawHud(v, now);
  }

  private depth(v: View, t: number) { return (t - v.t) / v.travel; }

  private drawHolds(v: View) {
    const g = this.g, L = this.L;
    const span = this.span;
    for (const h of v.c.holds) {
      if (h.end.result && h.end.result !== 'miss') continue;
      const tA = Math.max(h.t0, v.t), tB = Math.min(h.t1, v.t + v.travel);
      if (tB <= tA) continue;
      if (h.end.result === 'miss' && v.t > h.t1) continue;
      // Sample the ribbon: denser where the projection changes fastest (near the line).
      const steps = Math.min(48, 8 + Math.ceil((tB - tA) / v.travel * 40) + (h.pts.length - 2) * 6);
      const buf = this.ribbon;
      for (let i = 0; i <= steps; i++) {
        const k = i / steps;
        const t = tA + (tB - tA) * (k * k * 0.6 + k * 0.4);
        holdSpan(h, t, span);
        const s = scaleAt(L, this.depth(v, t));
        const y = yAt(L, this.depth(v, t));
        buf[i * 4] = xAt(L, span.lane + 0.08, s);
        buf[i * 4 + 1] = xAt(L, span.lane + span.width - 0.08, s);
        buf[i * 4 + 2] = y;
      }
      const live = h.live;
      const crit = h.critical;
      g.beginPath();
      g.moveTo(buf[0], buf[2]);
      for (let i = 1; i <= steps; i++) g.lineTo(buf[i * 4], buf[i * 4 + 2]);
      for (let i = steps; i >= 0; i--) g.lineTo(buf[i * 4 + 1], buf[i * 4 + 2]);
      g.closePath();
      const dim = h.start.result === 'miss' && !live;
      g.fillStyle = crit ? (live ? 'rgba(255,210,70,0.6)' : dim ? 'rgba(150,120,50,0.25)' : 'rgba(255,200,60,0.36)')
        : (live ? 'rgba(170,110,255,0.62)' : dim ? 'rgba(90,70,130,0.25)' : 'rgba(140,90,255,0.36)');
      g.fill();
      // Bright edges.
      g.strokeStyle = crit ? 'rgba(255,240,170,0.9)' : 'rgba(220,190,255,0.85)';
      g.lineWidth = live ? 2.4 : 1.6;
      g.beginPath();
      g.moveTo(buf[0], buf[2]);
      for (let i = 1; i <= steps; i++) g.lineTo(buf[i * 4], buf[i * 4 + 2]);
      g.moveTo(buf[1], buf[2]);
      for (let i = 1; i <= steps; i++) g.lineTo(buf[i * 4 + 1], buf[i * 4 + 2]);
      g.stroke();
      // Ticks along the ribbon.
      for (const tick of h.ticks) {
        if (tick.result || tick.t < v.t || tick.t > v.t + v.travel) continue;
        holdSpan(h, tick.t, span);
        const d = this.depth(v, tick.t);
        const s = scaleAt(L, d);
        this.stamp(this.diamond.get(crit ? 'critical' : 'hold')!, xAt(L, span.lane + span.width / 2, s), yAt(L, d), s * 0.7);
      }
      // While it's held, its head rides the line in a pulsing column of light, throwing sparks.
      if (live && v.t > h.t0 && v.t < h.t1) {
        holdSpan(h, v.t, span);
        const x0 = xAt(L, span.lane, 1), x1 = xAt(L, span.lane + span.width, 1);
        const hh = this.column.height / this.scale;
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = 0.4 + 0.18 * Math.sin(this.now * 18);
        g.drawImage(this.column, x0, L.yJ - hh, x1 - x0, hh);
        g.globalAlpha = 0.55 + 0.25 * Math.sin(this.now * 18);
        g.drawImage(this.flares[crit ? 1 : 3], x0 - 10, L.yJ - L.noteH, x1 - x0 + 20, L.noteH * 2);
        g.globalAlpha = 1;
        g.globalCompositeOperation = 'source-over';
        this.bar(crit ? 'critical' : 'hold', span.lane, span.width, 0, false);
        if (Math.random() < this.dt * 40) {
          const p = this.pnext++ % this.P;
          this.px[p] = x0 + Math.random() * (x1 - x0); this.py[p] = L.yJ;
          this.pvx[p] = (Math.random() * 2 - 1) * 40; this.pvy[p] = -(120 + Math.random() * 160);
          this.pmax[p] = this.plife[p] = 0.3 + Math.random() * 0.2;
          this.psize[p] = 5 + Math.random() * 3; this.pcol[p] = crit ? 1 : 3;
        }
      }
    }
  }

  private drawChords(v: View) {
    const g = this.g, L = this.L;
    g.lineCap = 'round';
    for (const ch of v.c.chords) {
      if (ch.t < v.t - 0.02 || ch.t > v.t + v.travel) continue;
      if (ch.members.every((o) => o.result)) continue;
      const d = this.depth(v, ch.t), s = scaleAt(L, d), y = yAt(L, d);
      g.strokeStyle = 'rgba(255,255,255,0.75)';
      g.lineWidth = Math.max(1.5, 3 * s);
      g.beginPath();
      g.moveTo(xAt(L, ch.left, s), y);
      g.lineTo(xAt(L, ch.right, s), y);
      g.stroke();
    }
  }

  private visibleRange(v: View): [number, number] {
    const objs = v.c.objs;
    let lo = 0, hi = objs.length;
    const t0 = v.t - 0.2;
    while (lo < hi) { const m = (lo + hi) >> 1; if (objs[m].t < t0) lo = m + 1; else hi = m; }
    let end = lo;
    const t1 = v.t + v.travel;
    while (end < objs.length && objs[end].t <= t1) end++;
    return [lo, end];
  }

  private drawNotes(v: View) {
    const [lo, hi] = this.visibleRange(v);
    // Far to near, so near notes sit on top.
    for (let i = hi - 1; i >= lo; i--) {
      const o = v.c.objs[i];
      if (o.result) continue;
      const d = this.depth(v, o.t);
      if (d < -0.08) continue;
      // Notes fade in over the last stretch of the highway instead of popping into view.
      this.g.globalAlpha = d > 0.86 ? Math.max(0, (1 - d) / 0.14) : 1;
      switch (o.kind) {
        case 'tap':
          this.bar(o.critical ? 'critical' : 'tap', o.lane, o.width, d, false);
          break;
        case 'flick':
          this.bar(o.critical ? 'critical' : 'flick', o.lane, o.width, d, false);
          this.arrow(o, d);
          break;
        case 'trace':
          this.bar(o.critical ? 'critical' : 'trace', o.lane, o.width, d, true);
          this.node(o, d);
          break;
        case 'holdStart':
          if (o.style === 'trace') { this.bar(o.critical ? 'critical' : 'hold', o.lane, o.width, d, true); this.node(o, d); }
          else this.bar(o.critical ? 'critical' : 'hold', o.lane, o.width, d, false);
          break;
        case 'holdEnd':
          if (o.style === 'flick') { this.bar(o.critical ? 'critical' : 'flick', o.lane, o.width, d, false); this.arrow(o, d); }
          else if (o.style === 'trace') { this.bar(o.critical ? 'critical' : 'hold', o.lane, o.width, d, true); this.node(o, d); }
          else if (o.style === 'timed') this.bar((o.critical ? 'critical' : 'hold') + ':cap', o.lane, o.width, d, false);
          else this.bar(o.critical ? 'critical' : 'hold', o.lane, o.width, d, true);
          break;
        default:
          break;
      }
    }
    this.g.globalAlpha = 1;
  }

  /** A note body: 3-slice sprite across [lane, lane+width] at depth d. */
  private bar(look: string, lane: number, width: number, d: number, thin: boolean) {
    const sl = this.notes.get(thin ? look + ':thin' : look);
    if (!sl) return;
    const L = this.L, g = this.g, k = this.scale;
    const s = scaleAt(L, d);
    const y = yAt(L, d);
    const x0 = xAt(L, lane + 0.06, s), x1 = xAt(L, lane + width - 0.06, s);
    const sp = s / k;
    const img = sl.img;
    const capW = sl.cap * sp;
    const h = img.height * sp;
    const top = y - h / 2;
    const pad = sl.pad * sp;
    const left = x0 - pad, right = x1 + pad;
    const mid = Math.max(0, right - left - capW * 2);
    const srcMid = img.width - sl.cap * 2;
    if (mid <= 0) {
      g.drawImage(img, left, top, right - left, h);
      return;
    }
    g.drawImage(img, 0, 0, sl.cap, img.height, left, top, capW, h);
    g.drawImage(img, sl.cap, 0, srcMid, img.height, left + capW, top, mid, h);
    g.drawImage(img, img.width - sl.cap, 0, sl.cap, img.height, right - capW, top, capW, h);
  }

  private stamp(img: HTMLCanvasElement, x: number, y: number, s: number) {
    const k = this.scale;
    const w = (img.width / k) * s, h = (img.height / k) * s;
    this.g.drawImage(img, x - w / 2, y - h / 2, w, h);
  }

  /** Drawn size (css px, at the line) of a flick's arrow: about half the note's width, within limits. */
  private arrowSize(o: Obj) {
    const L = this.L;
    const noteW = (o.width / SUBLANES) * L.wJ;
    return Math.max(ARROW_MIN * L.noteH, Math.min(ARROW_MAX * L.noteH, noteW * 0.5));
  }

  /**
   * A flick's direction: a chevron on the note, and one big arrow just past the note's edge
   * that keeps gliding the way to flick (straight up, or diagonally up-left or up-right) and
   * fading, like a hint of the gesture. It sits beyond the note and fades as it goes, so the
   * notes behind it stay readable.
   */
  private arrow(o: Obj, d: number) {
    const L = this.L, g = this.g, k = this.scale;
    const s = scaleAt(L, d);
    const dir = o.dir || 'up';
    const side = dir === 'left' ? -1 : dir === 'right' ? 1 : 0;
    const cx = xAt(L, o.lane + o.width / 2, s), y = yAt(L, d);
    const base = g.globalAlpha;
    this.stamp(this.arrows.get('mark:' + dir)!, cx, y, s);
    const img = this.arrows.get((o.critical ? 'critical' : 'flick') + ':' + dir)!;
    // Arrows shrink less with distance than the notes do, so the direction reads early.
    const A = this.arrowSize(o) * Math.pow(s, 0.8);
    const ux = side * Math.sin(FLICK_TILT), uy = side ? -Math.cos(FLICK_TILT) : -1;
    const p = (this.now % ARROW_PERIOD) / ARROW_PERIOD;
    const dist = L.noteH * 0.5 * s + A * 0.36 + p * A * 0.4;
    // Never fully gone, so the direction can be read at any moment of the glide.
    g.globalAlpha = base * (0.5 + 0.5 * Math.min(1, p / 0.12) * (1 - p * p * p));
    // Added light, like the hit bursts: it glows on the dark highway and never darkens a note.
    g.globalCompositeOperation = 'lighter';
    this.stamp(img, cx + ux * dist, y + uy * dist, A / (img.width / k));
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = base;
  }

  private node(o: Obj, d: number) {
    const L = this.L;
    const s = scaleAt(L, d);
    this.stamp(this.diamond.get(o.critical ? 'critical' : o.kind === 'trace' ? 'trace' : 'hold')!, xAt(L, o.lane + o.width / 2, s), yAt(L, d), s);
  }

  private drawFx(dt: number) {
    const g = this.g;
    g.globalCompositeOperation = 'lighter';
    const L = this.L;
    // Flares along the line: a quick bright burst that widens and fades.
    for (let i = 0; i < this.Q; i++) {
      if (this.qlife[i] <= 0) continue;
      this.qlife[i] -= dt * 4.2;
      const life = Math.max(0, this.qlife[i]);
      const e = 1 - life;
      const grow = 1 - e * e * e;
      const cx = (this.qx0[i] + this.qx1[i]) / 2, hw = (this.qx1[i] - this.qx0[i]) / 2 + 14;
      const w = hw * (1 + 0.45 * (1 - life)) * 2, h = L.noteH * (1.4 + 1.8 * grow * this.qint[i]);
      g.globalAlpha = Math.min(1, life * 1.6) * this.qint[i];
      g.drawImage(this.flares[this.qcol[i]], cx - w / 2, L.yJ - h / 2, w, h);
    }
    // Rings: they shoot out fast and slow down (ease-out), like a shockwave.
    const ringCol = ['#7ff8ff', '#ffd23a', '#ff4fb8', '#b07bff', '#5cffc4'];
    for (let i = 0; i < this.R; i++) {
      if (this.rlife[i] <= 0) continue;
      this.rlife[i] -= dt * 3.6;
      const life = Math.max(0, Math.min(1, this.rlife[i]));
      const grow = 1 - life * life * life;
      g.globalAlpha = life;
      g.strokeStyle = ringCol[this.rcol[i]];
      g.lineWidth = 2 + 4 * life;
      g.beginPath();
      g.ellipse(this.rx[i], this.ry[i], this.rw[i] * (0.85 + grow * 0.3), this.L.noteH * (0.5 + grow * 1.3), 0, 0, Math.PI * 2);
      g.stroke();
    }
    // Streaks: the flicked arrow flies off the way it was flicked, leaving two ghosts behind.
    for (let i = 0; i < this.S; i++) {
      if (this.slife[i] <= 0) continue;
      this.slife[i] -= dt * 3.6;
      const life = Math.max(0, this.slife[i]);
      const e = 1 - life;
      const dist = (1 - Math.pow(1 - e, 3)) * L.noteH * 5;
      const dir = this.sdir[i];
      const img = this.arrows.get((this.scrit[i] ? 'critical' : 'flick') + ':' + (dir === 1 ? 'left' : dir === 2 ? 'right' : 'up'))!;
      const dx = dir === 1 ? -Math.sin(FLICK_TILT) : dir === 2 ? Math.sin(FLICK_TILT) : 0;
      const dy = dir === 0 ? -1 : -Math.cos(FLICK_TILT);
      const sc = this.ssize[i] / (img.width / this.scale);
      for (let k = 0; k < 3; k++) {
        const back = k * L.noteH * 0.7 * Math.min(1, e * 3);
        g.globalAlpha = life * (1 - k * 0.32);
        this.stamp(img, this.sx[i] + dx * (dist - back), this.sy[i] + dy * (dist - back), sc * (1 + 0.25 * e));
      }
    }
    // Sparks.
    for (let i = 0; i < this.P; i++) {
      if (this.plife[i] <= 0) continue;
      this.plife[i] -= dt;
      this.pvy[i] += 520 * dt;
      this.px[i] += this.pvx[i] * dt;
      this.py[i] += this.pvy[i] * dt;
      const life = Math.max(0, this.plife[i] / this.pmax[i]);
      g.globalAlpha = life;
      const s = this.psize[i] * (0.5 + life * 0.5);
      const img = this.dots[this.pcol[i]];
      g.drawImage(img, this.px[i] - s, this.py[i] - s, s * 2, s * 2);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
  }

  private drawHud(v: View, now: number) {
    const g = this.g, L = this.L;
    const ins = L.insets;
    const left = ins.l + 14, top = ins.t + 10;
    g.textBaseline = 'alphabetic';

    // Progress across the very top.
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.fillRect(0, 0, L.w, 3);
    g.fillStyle = '#ff4fb8';
    g.fillRect(0, 0, L.w * Math.max(0, Math.min(1, v.progress)), 3);

    // Score and life.
    const s = v.stats;
    g.textAlign = 'left';
    g.font = `700 ${Math.round(L.h * 0.06)}px ${FONT}`;
    g.fillStyle = '#ffffff';
    g.shadowColor = 'rgba(255,79,184,0.8)';
    g.shadowBlur = 8;
    // The score rolls up to its value instead of jumping.
    this.shownScore += (s.score - this.shownScore) * Math.min(1, this.dt * 14 || 1);
    if (Math.abs(s.score - this.shownScore) < 1 || s.score < this.shownScore) this.shownScore = s.score;
    const scoreText = String(Math.round(this.shownScore)).padStart(7, '0');
    g.fillText(scoreText, left, top + L.h * 0.06);
    g.shadowBlur = 0;
    // A live ALL PERFECT / FULL COMBO badge beside the score; when it's lost it drops away.
    if (v.apIndicator) {
      const kind = s.lifeOut ? '' : s.allPerfect ? 'AP' : s.fullCombo ? 'FC' : '';
      if (kind !== this.badge.kind) {
        if (this.badge.kind && (kind === '' || (this.badge.kind === 'AP' && kind === 'FC'))) { this.badge.lost = this.badge.kind; this.badge.lostAt = now; }
        this.badge.kind = kind;
      }
      const bx = left + g.measureText(scoreText).width + 12, by = top + L.h * 0.017, bh = L.h * 0.05;
      const pill = (label: string, alpha: number, dy: number) => {
        g.globalAlpha = alpha;
        g.font = `900 ${Math.round(bh * 0.62)}px ${FONT}`;
        const w = g.measureText(label).width + bh * 0.8;
        g.fillStyle = label === 'AP' ? '#ffd23a' : '#ff4fb8';
        g.shadowColor = g.fillStyle;
        g.shadowBlur = 10;
        roundRect(g, bx, by + dy, w, bh, bh / 2);
        g.fill();
        g.shadowBlur = 0;
        g.fillStyle = label === 'AP' ? '#2a1300' : '#ffffff';
        g.fillText(label, bx + bh * 0.4, by + dy + bh * 0.74);
        g.globalAlpha = 1;
      };
      if (this.badge.kind) pill(this.badge.kind, 1, 0);
      const age = now - this.badge.lostAt;
      if (age < 0.5 && this.badge.lost !== this.badge.kind) pill(this.badge.lost, 1 - age / 0.5, age * age * 120);
    }
    const lifeW = Math.min(190, L.w * 0.22), lifeY = top + L.h * 0.085;
    g.fillStyle = 'rgba(255,255,255,0.12)';
    roundRect(g, left, lifeY, lifeW, 7, 3.5);
    g.fill();
    // Life: a white "damage" segment trails behind a drop, then drains; the bar blinks on a hit.
    if (s.life < this.lastLife) this.lifeHitAt = now;
    if (s.life > this.lifeLag) this.lifeLag = s.life;
    this.lastLife = s.life;
    if (now - this.lifeHitAt > 0.35) this.lifeLag += (s.life - this.lifeLag) * Math.min(1, this.dt * 6);
    const lr = s.life / 1000;
    if (this.lifeLag > s.life + 1) {
      g.fillStyle = 'rgba(255,255,255,0.7)';
      roundRect(g, left, lifeY, Math.max(0, lifeW * Math.min(1, this.lifeLag / 1000)), 7, 3.5);
      g.fill();
    }
    const hitK = Math.max(0, 1 - (now - this.lifeHitAt) / 0.3);
    g.fillStyle = s.lifeOut ? '#5a5a6a' : hitK > 0 && Math.floor(hitK * 6) % 2 ? '#ffffff' : lr > 0.5 ? '#5cffc4' : lr > 0.25 ? '#ffd23a' : '#ff4f6a';
    roundRect(g, left, lifeY, Math.max(0, lifeW * Math.min(1, lr)), 7, 3.5);
    g.fill();
    g.font = `600 ${Math.round(L.h * 0.032)}px ${UI_FONT}`;
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.fillText(s.lifeOut ? 'LIFE OUT · SCORE FROZEN' : `LIFE ${s.life}`, left, lifeY + 7 + L.h * 0.04);

    // Title and difficulty, top centre.
    g.textAlign = 'center';
    g.font = `600 ${Math.round(L.h * 0.035)}px ${UI_FONT}`;
    g.fillStyle = 'rgba(255,255,255,0.6)';
    g.fillText(`${v.title}  ·  ${v.label}`, L.cx, top + L.h * 0.035);

    // Pause button.
    const p = L.pause;
    g.fillStyle = 'rgba(20,8,48,0.7)';
    g.strokeStyle = 'rgba(255,255,255,0.55)';
    g.lineWidth = 1.5;
    g.beginPath();
    g.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    g.fillStyle = '#ffffff';
    g.fillRect(p.x - 6, p.y - 7, 4, 14);
    g.fillRect(p.x + 2, p.y - 7, 4, 14);

    // Combo, mid-highway: it bounces on every hit, flashes on each hundred, and a broken combo
    // falls away instead of vanishing.
    const comboY = L.yF + (L.yJ - L.yF) * 0.42;
    if (s.combo > this.lastCombo) {
      this.comboAt = now;
      if (Math.floor(s.combo / 100) > Math.floor(this.lastCombo / 100)) this.milestoneAt = now;
    } else if (s.combo < this.lastCombo && this.lastCombo >= 10) {
      this.broken.value = this.lastCombo; this.broken.at = now;
    }
    this.lastCombo = s.combo;
    const ap = v.apIndicator && s.allPerfect;
    if (s.combo >= 2) {
      const k = Math.min(1, (now - this.comboAt) / 0.16);
      const pop = (1 - k) * (1 - k);
      const ms = Math.max(0, 1 - (now - this.milestoneAt) / 0.7);
      const size = Math.round(L.h * 0.12 * (1 + pop * 0.16 + ms * 0.2));
      g.font = `900 ${size}px ${FONT}`;
      g.fillStyle = ap ? '#ffe27a' : '#ffffff';
      g.shadowColor = ap ? '#ffb21a' : ms > 0 ? '#ff4fb8' : 'rgba(43,217,255,0.9)';
      g.shadowBlur = (ap ? 18 : 10) + ms * 24;
      g.globalAlpha = 0.92;
      g.fillText(String(s.combo), L.cx, comboY);
      g.shadowBlur = 0;
      g.font = `700 ${Math.round(L.h * 0.034)}px ${FONT}`;
      g.fillStyle = ap ? '#ffd23a' : 'rgba(180,240,255,0.85)';
      g.fillText('COMBO', L.cx, comboY + L.h * 0.05);
      g.globalAlpha = 1;
      if (ms > 0) {
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = ms;
        g.strokeStyle = ap ? '#ffd23a' : '#ff4fb8';
        g.lineWidth = 3 * ms;
        g.beginPath();
        g.ellipse(L.cx, comboY - size * 0.35, size * (0.9 + (1 - ms) * 1.4), size * (0.45 + (1 - ms) * 0.6), 0, 0, Math.PI * 2);
        g.stroke();
        g.globalAlpha = 1;
        g.globalCompositeOperation = 'source-over';
      }
    }
    const bAge = now - this.broken.at;
    if (bAge < 0.5 && s.combo < 2) {
      g.globalAlpha = 1 - bAge / 0.5;
      g.font = `900 ${Math.round(L.h * 0.12 * (1 - bAge * 0.3))}px ${FONT}`;
      g.fillStyle = '#9aa0b8';
      g.fillText(String(this.broken.value), L.cx, comboY + bAge * bAge * 160);
      g.globalAlpha = 1;
    }

    // Judgement pop, just above the line: it snaps in slightly big, settles, then lifts and fades.
    // A MISS is grey and sinks instead.
    const age = now - this.popup.at;
    if (age < 0.5) {
      const k = Math.min(1, age / 0.09);
      const settle = 1 + 0.32 * (1 - k) * (1 - k) - 0.05 * Math.sin(Math.min(1, age / 0.18) * Math.PI);
      const out = age > 0.34 ? (age - 0.34) / 0.16 : 0;
      const y = L.yJ - (L.yJ - L.yF) * 0.2 + (this.popup.miss ? out * 10 : -out * 8);
      g.globalAlpha = 1 - out;
      g.font = `900 ${Math.round(L.h * 0.07 * settle)}px ${FONT}`;
      g.fillStyle = this.popup.color;
      g.shadowColor = this.popup.color;
      g.shadowBlur = this.popup.miss ? 0 : 12 + 10 * (1 - k);
      g.fillText(this.popup.text, L.cx, y);
      g.shadowBlur = 0;
      if (this.popup.sub) {
        const w = g.measureText(this.popup.text).width;
        g.textAlign = 'left';
        g.font = `700 ${Math.round(L.h * 0.034)}px ${FONT}`;
        g.fillStyle = this.popup.subColor;
        g.fillText(this.popup.sub, L.cx + w / 2 + 8, y - L.h * 0.012);
        g.textAlign = 'center';
      }
      g.globalAlpha = 1;
    }

    // Cue banner (tutorials) and countdown.
    if (v.cue) {
      g.font = `700 ${Math.round(L.h * 0.05)}px ${FONT}`;
      g.fillStyle = '#ffffff';
      g.shadowColor = '#ff4fb8';
      g.shadowBlur = 14;
      g.fillText(v.cue, L.cx, L.yF + (L.yJ - L.yF) * 0.18);
      g.shadowBlur = 0;
    }
    if (v.countdown != null) {
      g.font = `900 ${Math.round(L.h * 0.2)}px ${FONT}`;
      g.fillStyle = '#ffffff';
      g.shadowColor = '#2bd9ff';
      g.shadowBlur = 20;
      g.fillText(String(v.countdown), L.cx, L.yF + (L.yJ - L.yF) * 0.55);
      g.shadowBlur = 0;
    }
  }
}
