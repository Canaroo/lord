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
import type { Layout } from './geometry.ts';
import { depthAtY, scaleAt, xAt, yAt } from './geometry.ts';

export const FONT = '"Orbitron", "Rajdhani", system-ui, sans-serif';
export const UI_FONT = '"Rajdhani", system-ui, sans-serif';

export const COLORS = {
  tap: ['#9ff8ff', '#19a9ff', '#2bd9ff'],
  critical: ['#fff6b8', '#ffad14', '#ffd23a'],
  flick: ['#ffb3e8', '#ff2f9a', '#ff4fb8'],
  hold: ['#e2ccff', '#8a4dff', '#b07bff'],
  trace: ['#c8fff0', '#18cf95', '#5cffc4'],
} as const;
type Look = keyof typeof COLORS;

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
  private flife = new Float32Array(this.F); private fcol = new Uint8Array(this.F);
  private fnext = 0;
  private popup = { text: '', color: '', at: -9, sub: '', subColor: '' };
  private comboAt = -9;
  private lastFrame = 0;
  private gridPhase = 0;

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
    const band = g.createLinearGradient(0, yJ - L.noteH * 1.6, 0, yJ + L.noteH * 1.6);
    band.addColorStop(0, 'rgba(120,230,255,0)');
    band.addColorStop(0.5, fever ? 'rgba(255,200,80,0.16)' : 'rgba(120,230,255,0.12)');
    band.addColorStop(1, 'rgba(120,230,255,0)');
    g.fillStyle = band;
    g.fillRect(xAt(L, 0, 1), yJ - L.noteH * 1.6, L.wJ, L.noteH * 3.2);
    return c;
  }

  private buildSprites() {
    const L = this.L, k = this.scale;
    const H = Math.max(8, Math.round(L.noteH * k));
    const pad = Math.round(H * 0.5);
    const slice = (look: Look, thin: boolean): Slice => {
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
      g.strokeStyle = 'rgba(10,0,30,0.65)';
      g.lineWidth = Math.max(1, bodyH * 0.08);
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
    // Flick arrows: chevrons pointing up, up-left, up-right.
    this.arrows.clear();
    for (const look of ['flick', 'critical'] as Look[]) {
      for (const dir of ['up', 'left', 'right']) {
        const S = Math.round(H * 2.2);
        const [c, g] = canvas(S, S);
        g.translate(S / 2, S / 2);
        g.rotate(dir === 'left' ? -0.6 : dir === 'right' ? 0.6 : 0);
        const [c0, c1, glow] = COLORS[look];
        g.shadowColor = glow;
        g.shadowBlur = S * 0.12;
        const grad = g.createLinearGradient(0, -S * 0.35, 0, S * 0.3);
        grad.addColorStop(0, c0);
        grad.addColorStop(1, c1);
        g.fillStyle = grad;
        g.strokeStyle = 'rgba(255,255,255,0.9)';
        g.lineWidth = Math.max(1, S * 0.03);
        for (const off of [0.12, -0.12]) {
          g.beginPath();
          g.moveTo(0, -S * 0.32 + off * S);
          g.lineTo(S * 0.3, -S * 0.04 + off * S);
          g.lineTo(S * 0.18, S * 0.06 + off * S);
          g.lineTo(0, -S * 0.12 + off * S);
          g.lineTo(-S * 0.18, S * 0.06 + off * S);
          g.lineTo(-S * 0.3, -S * 0.04 + off * S);
          g.closePath();
          g.fill();
          g.stroke();
        }
        this.arrows.set(look + ':' + dir, c);
      }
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
    const [lg, lgg] = canvas(64, Math.round(L.noteH * 3 * k));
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

  /** A note was hit: flash its lanes, ring, sparks. */
  hit(o: Obj, result: Judgement, lane: number): void {
    if (result === 'miss') return;
    const L = this.L;
    const small = o.kind === 'holdTick' || o.kind === 'trace';
    const ci = this.colorIndex(o);
    const center = o.kind === 'holdTick' ? lane : o.lane + o.width / 2;
    const x = xAt(L, center, 1), y = L.yJ;
    if (!small) {
      const f = this.fnext++ % this.F;
      this.fl[f] = o.lane; this.fw[f] = o.width; this.flife[f] = 1; this.fcol[f] = ci;
      const r = this.rnext++ % this.R;
      this.rx[r] = x; this.ry[r] = y; this.rw[r] = (o.width / SUBLANES) * L.wJ * 0.5 + 10; this.rlife[r] = 1; this.rcol[r] = ci;
    }
    const n = small ? 3 : result === 'perfect' ? (o.critical ? 22 : 12) : 6;
    const spread = (o.width / SUBLANES) * L.wJ * 0.5;
    for (let i = 0; i < n; i++) {
      const p = this.pnext++ % this.P;
      this.px[p] = x + (Math.random() * 2 - 1) * spread;
      this.py[p] = y;
      const up = o.kind === 'flick' || o.style === 'flick';
      this.pvx[p] = (Math.random() * 2 - 1) * (small ? 60 : 160);
      this.pvy[p] = -(up ? 260 + Math.random() * 380 : 90 + Math.random() * 260);
      this.pmax[p] = this.plife[p] = 0.35 + Math.random() * 0.35;
      this.psize[p] = (small ? 5 : o.critical ? 11 : 8) * (0.6 + Math.random() * 0.6);
      this.pcol[p] = Math.random() < 0.25 ? 5 : ci;
    }
  }

  judgement(result: Judgement, delta: number, wrongDir: boolean, fastLate: boolean, now: number): void {
    this.popup.text = JUDGE_TEXT[result];
    this.popup.color = JUDGE_COLOR[result];
    this.popup.at = now;
    this.popup.sub = '';
    if (wrongDir && fastLate) { this.popup.sub = 'FLICK'; this.popup.subColor = '#ff6ad5'; }
    else if (fastLate && (result === 'great' || result === 'good' || result === 'bad')) {
      this.popup.sub = delta < 0 ? 'FAST' : 'LATE';
      this.popup.subColor = delta < 0 ? '#59c8ff' : '#ff9a4a';
    }
  }

  comboPop(now: number): void { this.comboAt = now; }

  reset(): void {
    this.plife.fill(0); this.rlife.fill(0); this.flife.fill(0);
    this.popup.at = -9; this.comboAt = -9;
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

    // The beat pulses the rails.
    const beatK = 1 - (v.beat - Math.floor(v.beat));
    if (v.beat >= 0) {
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.18 * beatK * beatK * (0.5 + fever);
      g.drawImage(this.lineGlow, xAt(L, 0, 1), L.yJ - L.noteH * 1.5, L.wJ, L.noteH * 3);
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
      this.flife[i] -= dt * 5;
      g.globalAlpha = Math.max(0, this.flife[i]) * 0.7;
      const x0 = xAt(L, this.fl[i], 1), x1 = xAt(L, this.fl[i] + this.fw[i], 1);
      const hh = this.column.height / k;
      g.drawImage(this.column, x0, L.yJ - hh, x1 - x0, hh);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';

    this.drawHolds(v);
    if (v.chordLines) this.drawChords(v);
    this.drawNotes(v);
    this.drawFx(dt);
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
      // While it's held, its head rides the line.
      if (live && v.t > h.t0 && v.t < h.t1) {
        holdSpan(h, v.t, span);
        this.bar(crit ? 'critical' : 'hold', span.lane, span.width, 0, false);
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
          else this.bar(o.critical ? 'critical' : 'hold', o.lane, o.width, d, true);
          break;
        default:
          break;
      }
    }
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

  private arrow(o: Obj, d: number) {
    const L = this.L;
    const s = scaleAt(L, d);
    const look = o.critical ? 'critical' : 'flick';
    const img = this.arrows.get(look + ':' + (o.dir || 'up'))!;
    const size = Math.min(1.6, 0.7 + o.width * 0.12) * s;
    const bob = Math.sin(performance.now() / 120) * 2 * s;
    this.stamp(img, xAt(L, o.lane + o.width / 2, s) + (o.dir === 'left' ? -4 : o.dir === 'right' ? 4 : 0) * s, yAt(L, d) - L.noteH * 1.05 * s - bob, size);
  }

  private node(o: Obj, d: number) {
    const L = this.L;
    const s = scaleAt(L, d);
    this.stamp(this.diamond.get(o.critical ? 'critical' : o.kind === 'trace' ? 'trace' : 'hold')!, xAt(L, o.lane + o.width / 2, s), yAt(L, d), s);
  }

  private drawFx(dt: number) {
    const g = this.g;
    g.globalCompositeOperation = 'lighter';
    // Rings.
    const ringCol = ['#7ff8ff', '#ffd23a', '#ff4fb8', '#b07bff', '#5cffc4'];
    for (let i = 0; i < this.R; i++) {
      if (this.rlife[i] <= 0) continue;
      this.rlife[i] -= dt * 3.2;
      const life = Math.max(0, this.rlife[i]);
      const grow = 1 - life;
      g.globalAlpha = life;
      g.strokeStyle = ringCol[this.rcol[i]];
      g.lineWidth = 2 + 4 * life;
      g.beginPath();
      g.ellipse(this.rx[i], this.ry[i], this.rw[i] * (0.8 + grow * 0.6), this.L.noteH * (0.5 + grow * 1.6), 0, 0, Math.PI * 2);
      g.stroke();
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
    g.fillText(String(s.score).padStart(7, '0'), left, top + L.h * 0.06);
    g.shadowBlur = 0;
    const lifeW = Math.min(190, L.w * 0.22), lifeY = top + L.h * 0.085;
    g.fillStyle = 'rgba(255,255,255,0.12)';
    roundRect(g, left, lifeY, lifeW, 7, 3.5);
    g.fill();
    const lr = s.life / 1000;
    g.fillStyle = s.lifeOut ? '#5a5a6a' : lr > 0.5 ? '#5cffc4' : lr > 0.25 ? '#ffd23a' : '#ff4f6a';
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

    // Combo, mid-highway.
    const comboY = L.yF + (L.yJ - L.yF) * 0.42;
    if (s.combo >= 2) {
      const pop = Math.max(0, 1 - (now - this.comboAt) / 0.12);
      const size = Math.round(L.h * 0.12 * (1 + pop * 0.12));
      const ap = v.apIndicator && s.allPerfect;
      g.font = `900 ${size}px ${FONT}`;
      g.fillStyle = ap ? '#ffe27a' : '#ffffff';
      g.shadowColor = ap ? '#ffb21a' : 'rgba(43,217,255,0.9)';
      g.shadowBlur = ap ? 18 : 10;
      g.globalAlpha = 0.92;
      g.fillText(String(s.combo), L.cx, comboY);
      g.shadowBlur = 0;
      g.font = `700 ${Math.round(L.h * 0.034)}px ${FONT}`;
      g.fillStyle = ap ? '#ffd23a' : 'rgba(180,240,255,0.85)';
      g.fillText(ap ? 'ALL PERFECT' : 'COMBO', L.cx, comboY + L.h * 0.05);
      g.globalAlpha = 1;
    }

    // Judgement pop, just above the line.
    const age = now - this.popup.at;
    if (age < 0.5) {
      const k = Math.min(1, age / 0.08);
      const y = L.yJ - (L.yJ - L.yF) * 0.2 - k * 4;
      g.globalAlpha = age > 0.35 ? (0.5 - age) / 0.15 : 1;
      g.font = `900 ${Math.round(L.h * 0.07 * (1.25 - k * 0.25))}px ${FONT}`;
      g.fillStyle = this.popup.color;
      g.shadowColor = this.popup.color;
      g.shadowBlur = 12;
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
