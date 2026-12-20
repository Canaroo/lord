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

/** Per note type: [top light, body, glow, shadow]. See docs/STYLE.md. */
export const COLORS = {
  tap: ['#b8fbff', '#19a9ff', '#2bd9ff', '#0b4f9e'],
  critical: ['#fff8c8', '#ffad14', '#ffd23a', '#a65400'],
  // Flicks: hot magenta with a white outline, unlike any other note (taps cyan, holds violet).
  flick: ['#ffd8ee', '#ff0f74', '#ff2a8a', '#8c0040'],
  hold: ['#eadbff', '#8a4dff', '#b07bff', '#3e1a8a'],
  trace: ['#d0fff2', '#18cf95', '#5cffc4', '#07664a'],
} as const;
type Look = keyof typeof COLORS;

/** Flick arrow size limits, in note heights, and how long one glide of it takes (s). */
const ARROW_MIN = 2.0, ARROW_MAX = 2.8, ARROW_PERIOD = 0.6;
const JUDGE_TEXT: Record<Judgement, string> = { perfect: 'PERFECT', great: 'GREAT', good: 'GOOD', bad: 'BAD', miss: 'MISS' };
const JUDGE_COLOR: Record<Judgement, string> = { perfect: '#7ff8ff', great: '#ff8fe0', good: '#7dffb0', bad: '#b08cff', miss: '#9aa0b8' };
const JUDGEMENTS: Judgement[] = ['perfect', 'great', 'good', 'bad', 'miss'];
/** Score share needed for each rank (from gradeFor). */
const RANKS: [string, number][] = [['C', 0.65], ['B', 0.78], ['A', 0.88], ['S', 0.95]];
/** Particle / flare / ring colours: tap, critical, flick, hold, trace, white, muted (GOOD/BAD). */
const FX_COLORS = ['#7ff8ff', '#ffd23a', '#ff4fb8', '#b07bff', '#5cffc4', '#ffffff', '#8f86b8'];
const MUTED = 6;
/** A damped spring from `from` to 1: the pop on judgements and the combo. */
const spring = (age: number, from: number, k = 22, w = 26) => 1 + (from - 1) * Math.exp(-age * k) * Math.cos(age * w);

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
  /** 0–1: how much the stage behind the highway is darkened. */
  bgDim: number;
  /** Show the song-title banner and countdown bar before the first note. */
  intro: boolean;
}

/** A text sprite: drawn once with its glow, stamped every frame. */
interface Sprite { img: HTMLCanvasElement; w: number; h: number }
/** Tabular digits: every digit the same advance, so numbers never jitter. */
interface Digits { d: HTMLCanvasElement[]; adv: number; h: number }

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
  private pgrav = new Float32Array(this.P);
  private pnext = 0;
  // Pops: a crisp white line that snaps out along the judgement line on a PERFECT.
  private readonly O = 16;
  private ox = new Float32Array(this.O); private ow = new Float32Array(this.O); private olife = new Float32Array(this.O);
  private onext = 0;
  /** Lane press beams: 1 while a finger is on the sublane, fading after it lifts. */
  private press = new Float32Array(SUBLANES);
  private judgeSprites = new Map<string, Sprite>();
  private tagSprites = new Map<string, Sprite>();
  private badgeSprites = new Map<string, Sprite>();
  private comboLabel!: Sprite;
  private comboLabelAP!: Sprite;
  private digitsCombo!: Digits;
  private digitsComboAP!: Digits;
  private digitsScore!: Digits;
  private digitsBig!: Digits;
  private edgeGlow!: HTMLCanvasElement;
  private edgeGlowFever!: HTMLCanvasElement;
  private stageShade!: HTMLCanvasElement;
  private banner: { key: string; img: HTMLCanvasElement | null } = { key: '', img: null };
  private introTotal = 0;
  private holdFill: Record<string, CanvasGradient> = {};
  private comboPos = { x: 0, y: 0, size: 0 };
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
  private popup = { text: '', at: -9, sub: '', miss: false };
  private comboAt = -9;
  private lastCombo = 0;
  private broken = { value: 0, at: -9 };
  private milestoneAt = -9;
  private shownScore = 0;
  private lifeLag = 1000;
  private lifeHitAt = -9;
  private lifeUpAt = -9;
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
    this.buildHud();
    this.banner.key = '';
  }

  // ---- text sprites (glow baked in once, so no shadowBlur runs during a song) ----

  private textSprite(text: string, font: string, fill: string | CanvasGradient | ((g: CanvasRenderingContext2D, w: number, h: number) => string | CanvasGradient), glow: string, blur: number, rim = 0): Sprite {
    const k = this.scale;
    const [, m] = canvas(4, 4);
    m.font = font;
    const tw = Math.ceil(m.measureText(text).width);
    const size = parseFloat(/(\d+(\.\d+)?)px/.exec(font)![1]);
    const pad = Math.ceil(blur * 1.6 + rim + 3);
    const w = tw + pad * 2, h = Math.ceil(size * 1.25) + pad * 2;
    const [c, g] = canvas(w * k, h * k);
    g.scale(k, k);
    g.font = font;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    const fs = typeof fill === 'function' ? fill(g, w, h) : fill;
    if (rim) {
      g.lineJoin = 'round';
      g.strokeStyle = 'rgba(8,2,24,0.85)';
      g.lineWidth = rim * 2;
      g.strokeText(text, w / 2, h / 2 + size * 0.04);
    }
    if (blur > 0) {
      g.shadowColor = glow;
      g.shadowBlur = blur * k;
      g.fillStyle = fs;
      g.fillText(text, w / 2, h / 2 + size * 0.04);
      g.shadowBlur = 0;
    }
    g.fillStyle = fs;
    g.fillText(text, w / 2, h / 2 + size * 0.04);
    return { img: c, w, h };
  }

  private digits(font: string, fill: string, glow: string, blur: number, rim = 0): Digits {
    const [, m] = canvas(4, 4);
    m.font = font;
    let adv = 0;
    for (let i = 0; i < 10; i++) adv = Math.max(adv, m.measureText(String(i)).width);
    const d: HTMLCanvasElement[] = [];
    let h = 0;
    for (let i = 0; i < 10; i++) {
      const sp = this.textSprite(String(i), font, fill, glow, blur, rim);
      d.push(sp.img);
      h = sp.h;
    }
    return { d, adv: Math.ceil(adv), h };
  }

  /**
   * Draw a number with tabular digits, centred on y. align: 0 left, 0.5 centre, 1 right.
   * `pad` left-pads with zeros drawn faintly (the score's unused places).
   */
  private number(D: Digits, n: number, x: number, y: number, align: number, scale = 1, pad = 0): number {
    const g = this.g, k = this.scale;
    const str = String(Math.max(0, Math.floor(n)));
    const lead = Math.max(0, pad - str.length);
    const count = lead + str.length;
    const adv = D.adv * scale;
    const total = adv * count;
    let cx = x - total * align + adv / 2;
    const base = g.globalAlpha;
    for (let i = 0; i < count; i++) {
      const img = D.d[i < lead ? 0 : str.charCodeAt(i - lead) - 48];
      const w = (img.width / k) * scale, h = (img.height / k) * scale;
      g.globalAlpha = base * (i < lead ? 0.28 : 1);
      g.drawImage(img, cx - w / 2, y - h / 2, w, h);
      cx += adv;
    }
    g.globalAlpha = base;
    return total;
  }

  private sprite(sp: Sprite, x: number, y: number, scale = 1) {
    const w = sp.w * scale, h = sp.h * scale;
    this.g.drawImage(sp.img, x - w / 2, y - h / 2, w, h);
  }

  private buildHud() {
    const L = this.L, h = L.h;
    // Judgements: bright with a glow for the good ones, flat and grey for a MISS.
    const jSize = Math.round(h * 0.068);
    for (const j of JUDGEMENTS) {
      const col = JUDGE_COLOR[j];
      const font = `900 ${jSize}px ${FONT}`;
      const fill = j === 'perfect'
        ? (g: CanvasRenderingContext2D, _w: number, hh: number) => { const gr = g.createLinearGradient(0, hh * 0.3, 0, hh * 0.7); gr.addColorStop(0, '#ffffff'); gr.addColorStop(0.5, '#bff9ff'); gr.addColorStop(1, col); return gr; }
        : col;
      this.judgeSprites.set(j, this.textSprite(JUDGE_TEXT[j], font, fill, col, j === 'miss' ? 0 : j === 'perfect' ? 14 : 9, Math.max(1.5, jSize * 0.06)));
    }
    const tSize = Math.round(h * 0.032);
    for (const [t, col] of [['FAST', '#59c8ff'], ['LATE', '#ff9a4a'], ['FLICK', '#ff6ad5']] as const) {
      this.tagSprites.set(t, this.textSprite(t, `800 ${tSize}px ${FONT}`, col, col, 5, 1.5));
    }
    // Combo: the right side of the upper highway, clear of the notes.
    const y = L.yF + (L.yJ - L.yF) * 0.4;
    const s = scaleAt(L, depthAtY(L, y));
    const edge = xAt(L, SUBLANES, s) + 18;
    const right = L.w - L.insets.r - 14;
    const gap = right - edge;
    let size = Math.round(Math.min(h * 0.13, gap / 2.9));
    if (size < h * 0.075) { this.comboPos = { x: L.cx, y, size: Math.round(h * 0.11) }; size = this.comboPos.size; }
    else this.comboPos = { x: edge + gap / 2, y, size };
    const cf = `900 ${size}px ${FONT}`;
    this.digitsCombo = this.digits(cf, '#ffffff', 'rgba(43,217,255,0.95)', size * 0.16, Math.max(1.5, size * 0.04));
    this.digitsComboAP = this.digits(cf, '#ffe27a', '#ffb21a', size * 0.2, Math.max(1.5, size * 0.04));
    const lf = `800 ${Math.round(size * 0.3)}px ${FONT}`;
    this.comboLabel = this.textSprite('COMBO', lf, 'rgba(190,240,255,0.92)', 'rgba(43,217,255,0.8)', 4, 1);
    this.comboLabelAP = this.textSprite('COMBO', lf, '#ffd23a', '#ffb21a', 5, 1);
    // Score: tabular digits in the body face (Orbitron's slashed zeros read as blobs at this size).
    this.digitsScore = this.digits(`700 ${Math.round(h * 0.066)}px ${UI_FONT}`, '#ffffff', 'rgba(255,79,184,0.7)', 4, 1);
    this.digitsBig = this.digits(`900 ${Math.round(h * 0.2)}px ${FONT}`, '#ffffff', '#2bd9ff', 16, 2);
    // Live FULL COMBO / ALL PERFECT pills.
    const bh = Math.round(h * 0.034);
    this.badgeSprites.set('AP', this.textSprite('ALL PERFECT', `900 ${bh}px ${FONT}`, '#ffe27a', '#ffb21a', 6, 1));
    this.badgeSprites.set('FC', this.textSprite('FULL COMBO', `900 ${bh}px ${FONT}`, '#ff9fe0', '#ff4fb8', 6, 1));
    // Fever rim light: a soft glow down each side of the screen.
    const rim = (c1: string) => {
      const k = this.scale;
      const W = Math.max(24, Math.round(L.w * 0.14));
      const [c, g] = canvas(W * k, L.h * k);
      g.scale(k, k);
      const gr = g.createLinearGradient(0, 0, W, 0);
      gr.addColorStop(0, c1);
      gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr;
      g.fillRect(0, 0, W, L.h);
      const v = g.createLinearGradient(0, 0, 0, L.h);
      v.addColorStop(0, 'rgba(0,0,0,0.9)'); v.addColorStop(0.35, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.3)');
      g.globalCompositeOperation = 'destination-out';
      g.fillStyle = v;
      g.fillRect(0, 0, W, L.h);
      return c;
    };
    this.edgeGlow = rim('rgba(255,79,184,0.55)');
    this.edgeGlowFever = rim('rgba(255,200,80,0.6)');
    // Stage shade: darkens the sky behind the far end of the highway most, where notes appear.
    {
      const k = this.scale;
      const [c, g] = canvas(L.w * k, L.h * k);
      g.scale(k, k);
      g.fillStyle = 'rgba(4,2,14,0.86)';
      g.fillRect(0, 0, L.w, L.h);
      const r = g.createRadialGradient(L.cx, L.yF + (L.yJ - L.yF) * 0.2, 0, L.cx, L.yF + (L.yJ - L.yF) * 0.2, L.w * 0.45);
      r.addColorStop(0, 'rgba(2,1,8,0.55)');
      r.addColorStop(1, 'rgba(2,1,8,0)');
      g.fillStyle = r;
      g.fillRect(0, 0, L.w, L.h);
      this.stageShade = c;
    }
    // Hold ribbons: brighter toward the line, fading into the distance.
    const ribbon = (rgb: string, far: number, near: number) => {
      const gr = this.g.createLinearGradient(0, L.yF, 0, L.yJ);
      gr.addColorStop(0, `rgba(${rgb},${far})`);
      gr.addColorStop(0.7, `rgba(${rgb},${(far + near) / 2})`);
      gr.addColorStop(1, `rgba(${rgb},${near})`);
      return gr;
    };
    this.holdFill = {
      hold: ribbon('140,90,255', 0.22, 0.42), holdLive: ribbon('180,120,255', 0.4, 0.7), holdDim: ribbon('90,70,130', 0.16, 0.26),
      crit: ribbon('255,200,60', 0.22, 0.42), critLive: ribbon('255,215,90', 0.4, 0.7), critDim: ribbon('150,120,50', 0.16, 0.26),
    };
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
    // Glassy lanes: every other pair of sublanes catches a little more light.
    const strip = (l0: number, l1: number) => {
      g.beginPath();
      g.moveTo(...corner(l0, sT, top)); g.lineTo(...corner(l1, sT, top));
      g.lineTo(...corner(l1, sB, bot)); g.lineTo(...corner(l0, sB, bot));
      g.closePath();
    };
    const sheen = g.createLinearGradient(0, top, 0, bot);
    sheen.addColorStop(0, 'rgba(150,130,255,0)');
    sheen.addColorStop(0.75, fever ? 'rgba(255,190,140,0.06)' : 'rgba(150,130,255,0.05)');
    sheen.addColorStop(1, 'rgba(150,130,255,0.02)');
    g.fillStyle = sheen;
    for (let lane = 0; lane < SUBLANES; lane += 4) { strip(lane, lane + 2); g.fill(); }
    // Sublane dividers: brushed, a dark groove beside a light edge; every 2 brighter, the centre brightest.
    for (let lane = 1; lane < SUBLANES; lane++) {
      const major = lane % 2 === 0;
      if (major) {
        g.strokeStyle = 'rgba(0,0,0,0.35)';
        g.lineWidth = 2.4;
        g.beginPath(); g.moveTo(...corner(lane, sT, top)); g.lineTo(...corner(lane, sB, bot)); g.stroke();
      }
      g.strokeStyle = lane === 6 ? (fever ? 'rgba(255,200,120,0.42)' : 'rgba(120,220,255,0.34)') : major ? 'rgba(170,150,255,0.24)' : 'rgba(160,140,255,0.07)';
      g.lineWidth = major ? 1 : 0.7;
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
    // Small notches on the line at every lane pair, so where a thumb lands is easy to judge.
    g.fillStyle = fever ? 'rgba(255,240,190,0.75)' : 'rgba(220,250,255,0.6)';
    for (let lane = 0; lane <= SUBLANES; lane += 2) {
      const x = xAt(L, lane, 1);
      g.fillRect(x - 1, yJ - 5, 2, 10);
    }
    // The highway fades into the horizon instead of ending on a hard edge.
    const fade = g.createLinearGradient(0, top, 0, top + (L.yJ - top) * 0.22);
    fade.addColorStop(0, 'rgba(0,0,0,1)');
    fade.addColorStop(1, 'rgba(0,0,0,0)');
    g.globalCompositeOperation = 'destination-out';
    g.fillStyle = fade;
    g.fillRect(0, top - 4, L.w, (L.yJ - top) * 0.22 + 4);
    g.globalCompositeOperation = 'source-over';
    return c;
  }

  private buildSprites() {
    const L = this.L, k = this.scale;
    const H = Math.max(8, Math.round(L.noteH * k));
    const pad = Math.round(H * 0.5);
    /**
     * A note body, layered like a glossy key: a soft glow, a dark rim (reads on bright Fever
     * flashes), a bevelled body (light top, deep bottom), a gloss across the top half, a bright
     * sheen line and a mark in each end cap that tells the type apart by shape as well as colour:
     * taps plain, holds a dot, criticals a four-point star; flicks and timed ends a white outline.
     */
    const slice = (look: Look, thin: boolean, outlined = look === 'flick' && !thin): Slice => {
      const [c0, c1, glow, c3] = COLORS[look];
      const bodyH = thin ? Math.round(H * 0.42) : H;
      const cap = Math.round(bodyH * 0.9);
      const W = cap * 2 + 8;
      const [c, g] = canvas(W + pad * 2, bodyH + pad * 2);
      const r = bodyH * 0.38;
      const rim = Math.max(1.2, bodyH * 0.08);
      // Glow and dark rim.
      g.save();
      g.shadowColor = glow;
      g.shadowBlur = pad * 0.8;
      roundRect(g, pad, pad, W, bodyH, r);
      g.fillStyle = 'rgba(10,0,30,0.9)';
      g.fill();
      g.restore();
      // Bevelled body.
      const bx = pad + rim, by = pad + rim, bw = W - rim * 2, bh = bodyH - rim * 2;
      const grad = g.createLinearGradient(0, by, 0, by + bh);
      grad.addColorStop(0, c0);
      grad.addColorStop(0.42, c1);
      grad.addColorStop(1, c3);
      roundRect(g, bx, by, bw, bh, Math.max(1, r - rim));
      g.fillStyle = grad;
      g.fill();
      // Gloss over the top half.
      g.save();
      roundRect(g, bx, by, bw, bh, Math.max(1, r - rim));
      g.clip();
      const gloss = g.createLinearGradient(0, by, 0, by + bh * 0.5);
      gloss.addColorStop(0, 'rgba(255,255,255,0.55)');
      gloss.addColorStop(1, 'rgba(255,255,255,0.04)');
      g.fillStyle = gloss;
      g.fillRect(bx, by, bw, bh * 0.5);
      // A thin dark line along the bottom inside edge: depth.
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.fillRect(bx, by + bh - Math.max(1, bh * 0.12), bw, Math.max(1, bh * 0.12));
      g.restore();
      if (outlined) {
        // A bright white outline: a flick reads as a flick before its arrow does, and a timed
        // hold end (let go on it) as a solid cap, unlike the thin end of a let-go-whenever hold.
        roundRect(g, pad + 0.5, pad + 0.5, W - 1, bodyH - 1, r);
        g.strokeStyle = '#ffffff';
        g.lineWidth = Math.max(1.5, bodyH * 0.13);
        g.stroke();
      } else {
        // A crisp light edge on top of the rim.
        roundRect(g, bx + 0.5, by + 0.5, bw - 1, bh - 1, Math.max(1, r - rim));
        g.strokeStyle = look === 'critical' ? 'rgba(255,255,240,0.85)' : 'rgba(255,255,255,0.35)';
        g.lineWidth = 1;
        g.stroke();
      }
      // Sheen line.
      g.fillStyle = 'rgba(255,255,255,0.9)';
      roundRect(g, pad + cap * 0.35, pad + bodyH * 0.34, W - cap * 0.7, Math.max(1, bodyH * 0.12), bodyH * 0.06);
      g.fill();
      // Cap marks.
      if (!thin) {
        const my = pad + bodyH / 2, mr = bodyH * 0.2;
        for (const mx of [pad + cap * 0.55, pad + W - cap * 0.55]) {
          if (look === 'critical') {
            g.fillStyle = '#ffffff';
            g.beginPath();
            g.moveTo(mx, my - mr * 1.25); g.quadraticCurveTo(mx, my, mx + mr * 1.25, my);
            g.quadraticCurveTo(mx, my, mx, my + mr * 1.25); g.quadraticCurveTo(mx, my, mx - mr * 1.25, my);
            g.quadraticCurveTo(mx, my, mx, my - mr * 1.25);
            g.fill();
          } else if (look === 'hold') {
            g.fillStyle = 'rgba(255,255,255,0.92)';
            g.beginPath(); g.arc(mx, my, mr * 0.7, 0, Math.PI * 2); g.fill();
            g.strokeStyle = 'rgba(40,10,90,0.6)'; g.lineWidth = 1; g.stroke();
          }
        }
      }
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
    const dotColors = FX_COLORS;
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

  /**
   * A note was hit. PERFECT: a bright flare, a crisp white pop along the line, a ring and a spray
   * of sparks (two rings on a critical). GREAT: a softer flare, a ring and a few sparks. GOOD and
   * BAD: a muted, compact ripple, so a mistake is felt without clutter. Flicks shoot their arrow.
   */
  hit(o: Obj, result: Judgement, lane: number): void {
    if (result === 'miss') return;
    const L = this.L;
    const small = o.kind === 'holdTick' || o.kind === 'trace';
    const good = result === 'perfect' || result === 'great';
    const ci = good ? this.colorIndex(o) : MUTED;
    const center = o.kind === 'holdTick' ? lane : o.lane + o.width / 2;
    const x = xAt(L, center, 1), y = L.yJ;
    const power = result === 'perfect' ? 1 : result === 'great' ? 0.68 : result === 'good' ? 0.4 : 0.25;
    const halfW = (o.width / SUBLANES) * L.wJ * 0.5;
    if (!small) {
      const f = this.fnext++ % this.F;
      this.fl[f] = o.lane; this.fw[f] = o.width; this.flife[f] = 1; this.fcol[f] = good ? ci : 5; this.fint[f] = good ? power : power * 0.5;
      const q = this.qnext++ % this.Q;
      const qw = good ? halfW : Math.min(halfW, L.laneW * 1.5);
      this.qx0[q] = x - qw; this.qx1[q] = x + qw; this.qlife[q] = good ? 1 : 0.6; this.qcol[q] = ci; this.qint[q] = power;
      const r = this.rnext++ % this.R;
      this.rx[r] = x; this.ry[r] = y; this.rlife[r] = good ? 1 : 0.55; this.rcol[r] = ci;
      this.rw[r] = good ? halfW + 10 : Math.min(halfW, L.laneW * 1.5) * 0.8;
      if (result === 'perfect') {
        const p = this.onext++ % this.O;
        this.ox[p] = x; this.ow[p] = halfW; this.olife[p] = 1;
        if (o.critical) {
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
    const n = small ? 3 : result === 'perfect' ? (o.critical ? 24 : 14) : result === 'great' ? 7 : 2;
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
      this.pcol[p] = good && Math.random() < 0.25 ? 5 : ci;
      this.pgrav[p] = 520;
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
    this.popup.text = result;
    this.popup.at = now;
    this.popup.miss = result === 'miss';
    this.popup.sub = '';
    if (wrongDir && fastLate) this.popup.sub = 'FLICK';
    else if (fastLate && (result === 'great' || result === 'good' || result === 'bad')) this.popup.sub = delta < 0 ? 'FAST' : 'LATE';
  }

  comboPop(now: number): void { this.comboAt = now; }

  reset(): void {
    this.plife.fill(0); this.rlife.fill(0); this.flife.fill(0); this.qlife.fill(0); this.slife.fill(0); this.olife.fill(0); this.press.fill(0);
    this.introTotal = 0;
    this.popup.at = -9; this.comboAt = -9; this.milestoneAt = -9; this.broken.at = -9;
    this.lastCombo = 0; this.shownScore = 0; this.lifeLag = 1000; this.lastLife = 1000; this.lifeHitAt = -9; this.lifeUpAt = -9;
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

    // Sky, floor, then the stage dimmed behind the highway (the Background Dim setting).
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.drawImage(this.sky, 0, 0);
    g.setTransform(k, 0, 0, k, 0, 0);
    this.gridPhase = v.beat * 0.5;
    this.floorGrid(this.gridPhase, fever);
    g.setTransform(1, 0, 0, 1, 0, 0);
    if (v.bgDim > 0.005) { g.globalAlpha = Math.min(1, v.bgDim); g.drawImage(this.stageShade, 0, 0); g.globalAlpha = 1; }
    g.drawImage(this.road, 0, 0);
    if (fever > 0.01) { g.globalAlpha = fever; g.drawImage(this.roadFever, 0, 0); g.globalAlpha = 1; }
    g.setTransform(k, 0, 0, k, 0, 0);

    // Fever: rim light down both sides of the screen, breathing with the beat, and embers rising
    // in the space beside the highway. All additive, and outside the note path.
    if (fever > 0.02) {
      const ph = v.beat >= 0 ? v.beat - Math.floor(v.beat) : 0;
      const breathe = 0.75 + 0.25 * Math.pow(1 - ph, 2);
      g.globalCompositeOperation = 'lighter';
      const ew = this.edgeGlow.width / k;
      const img = fever > 0.5 ? this.edgeGlowFever : this.edgeGlow;
      g.globalAlpha = fever * breathe * 0.85;
      g.drawImage(img, 0, 0, ew, L.h);
      g.save();
      g.translate(L.w, 0);
      g.scale(-1, 1);
      g.drawImage(img, 0, 0, ew, L.h);
      g.restore();
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      if (!v.paused && Math.random() < this.dt * 26 * fever) {
        const p = this.pnext++ % this.P;
        const leftSide = Math.random() < 0.5;
        const edge = xAt(L, 0, 1);
        this.px[p] = leftSide ? Math.random() * Math.max(20, edge) : L.w - Math.random() * Math.max(20, edge);
        this.py[p] = L.h * (0.55 + Math.random() * 0.45);
        this.pvx[p] = (Math.random() * 2 - 1) * 12; this.pvy[p] = -(50 + Math.random() * 70);
        this.pmax[p] = this.plife[p] = 1.2 + Math.random() * 1.2;
        this.psize[p] = 4 + Math.random() * 5; this.pcol[p] = fever > 0.5 ? 1 : 2; this.pgrav[p] = -10;
      }
    }

    // Beat lines run down the highway with the music (brighter on each bar), fading in the distance.
    if (v.beat > -64) {
      const tempo = v.c.tempo;
      let b = Math.ceil(v.beat);
      g.lineWidth = 1;
      for (let n = 0; n < 48; n++, b++) {
        const d = (tempo.time(b) - v.t) / v.travel;
        if (d > 0.97) break;
        if (d < 0) continue;
        const sc = scaleAt(L, d), y = yAt(L, d);
        const bar = ((b % 4) + 4) % 4 === 0;
        g.strokeStyle = fever > 0.5 ? (bar ? 'rgba(255,220,150,0.5)' : 'rgba(255,220,150,0.18)') : bar ? 'rgba(170,150,255,0.42)' : 'rgba(170,150,255,0.14)';
        g.globalAlpha = Math.min(1, (1 - d) * 1.6) * (0.6 + 0.4 * sc);
        g.beginPath();
        g.moveTo(xAt(L, 0, sc), y);
        g.lineTo(xAt(L, SUBLANES, sc), y);
        g.stroke();
      }
      g.globalAlpha = 1;
    }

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

    // Lane press beams: a column of light rises from the line the frame a lane is touched, stays
    // while the finger is down and fades out over about 150 ms after it lifts.
    const press = this.press;
    for (let i = 0; i < SUBLANES; i++) press[i] = Math.max(0, press[i] - this.dt * 6.5);
    for (const f of v.fingers) {
      if (f.lane < -1 || f.lane > SUBLANES + 1) continue;
      const c = Math.max(0, Math.min(SUBLANES - 1, Math.floor(f.lane)));
      press[c] = 1;
      const nb = f.lane - c < 0.5 ? c - 1 : c + 1;
      if (nb >= 0 && nb < SUBLANES) press[nb] = Math.max(press[nb], 0.85);
    }
    g.globalCompositeOperation = 'lighter';
    const colH = this.column.height / k;
    for (let i = 0; i < SUBLANES; i++) {
      const pv = press[i];
      if (pv <= 0.01) continue;
      const x0 = xAt(L, i, 1), x1 = xAt(L, i + 1, 1);
      g.globalAlpha = pv * pv * 0.42;
      g.drawImage(this.column, x0, L.yJ - colH * 0.75, x1 - x0, colH * 0.75 + L.noteH * 0.5);
      g.globalAlpha = pv * 0.5;
      g.drawImage(this.flares[5], x0 - 4, L.yJ - L.noteH * 0.45, x1 - x0 + 8, L.noteH * 0.9);
    }
    g.globalAlpha = 1;

    // Lane flashes.
    for (let i = 0; i < this.F; i++) {
      if (this.flife[i] <= 0) continue;
      this.flife[i] -= this.dt * 4.5;
      const fl = Math.max(0, this.flife[i]);
      g.globalAlpha = fl * fl * 0.85 * this.fint[i];
      const x0 = xAt(L, this.fl[i], 1), x1 = xAt(L, this.fl[i] + this.fw[i], 1);
      g.drawImage(this.column, x0, L.yJ - colH, x1 - x0, colH);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';

    // The judgement sits beneath every note, so it never hides what's coming.
    this.drawJudgement(now);
    this.drawIntro(v);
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
      const hf = this.holdFill;
      g.fillStyle = crit ? (live ? hf.critLive : dim ? hf.critDim : hf.crit) : (live ? hf.holdLive : dim ? hf.holdDim : hf.hold);
      g.fill();
      // Bright edges; while held, pulses of light run along them toward the line.
      g.strokeStyle = crit ? 'rgba(255,240,170,0.9)' : 'rgba(220,190,255,0.85)';
      g.lineWidth = live ? 2.4 : 1.6;
      g.beginPath();
      g.moveTo(buf[0], buf[2]);
      for (let i = 1; i <= steps; i++) g.lineTo(buf[i * 4], buf[i * 4 + 2]);
      g.moveTo(buf[1], buf[2]);
      for (let i = 1; i <= steps; i++) g.lineTo(buf[i * 4 + 1], buf[i * 4 + 2]);
      g.stroke();
      if (live && !dim) {
        g.globalCompositeOperation = 'lighter';
        g.strokeStyle = crit ? 'rgba(255,250,210,0.95)' : 'rgba(240,225,255,0.95)';
        g.lineWidth = 3;
        g.setLineDash([L.noteH * 0.5, L.noteH * 1.5]);
        g.lineDashOffset = this.now * L.noteH * 6;
        g.stroke();
        g.setLineDash([]);
        g.globalCompositeOperation = 'source-over';
      }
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
          this.psize[p] = 5 + Math.random() * 3; this.pcol[p] = crit ? 1 : 3; this.pgrav[p] = 300;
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
    // Pops: a crisp white line snapping out along the judgement line (PERFECT only).
    g.fillStyle = '#ffffff';
    for (let i = 0; i < this.O; i++) {
      if (this.olife[i] <= 0) continue;
      this.olife[i] -= dt * 7;
      const life = Math.max(0, this.olife[i]);
      const e = 1 - life;
      const hw = this.ow[i] * (1 + 0.5 * (1 - (1 - e) * (1 - e))) + 8;
      const th = 1 + 3 * life;
      g.globalAlpha = life * life;
      g.fillRect(this.ox[i] - hw, L.yJ - th / 2, hw * 2, th);
    }
    // Rings: they shoot out fast and slow down (ease-out), like a shockwave.
    const ringCol = FX_COLORS;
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
      // The slash: a bright cut along the flick's path, thinning as it fades.
      g.globalAlpha = life * 0.9;
      g.strokeStyle = this.scrit[i] ? '#fff2b0' : '#ffd0ee';
      g.lineWidth = 1 + 4 * life;
      g.lineCap = 'round';
      g.beginPath();
      g.moveTo(this.sx[i] - dx * L.noteH * 0.6, this.sy[i] - dy * L.noteH * 0.6 + L.noteH * 0.8);
      g.lineTo(this.sx[i] + dx * dist, this.sy[i] + dy * dist);
      g.stroke();
      g.lineCap = 'butt';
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
      this.pvy[i] += this.pgrav[i] * dt;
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

  /** Judgement pop, centred low on the highway beneath the notes: springs in, then lifts and fades. A MISS sinks. */
  private drawJudgement(now: number) {
    const age = now - this.popup.at;
    if (age >= 0.5 || !this.popup.text) return;
    const L = this.L, g = this.g;
    const sp = this.judgeSprites.get(this.popup.text);
    if (!sp) return;
    const sc = this.popup.miss ? 1 : spring(age, 1.38, 20, 24);
    const out = age > 0.32 ? (age - 0.32) / 0.18 : 0;
    const y = L.yJ - (L.yJ - L.yF) * 0.15 + (this.popup.miss ? out * 10 : -out * 8);
    g.globalAlpha = (1 - out) * (this.popup.miss ? 0.85 : 0.95);
    this.sprite(sp, L.cx, y, sc);
    if (this.popup.sub) {
      const tag = this.tagSprites.get(this.popup.sub)!;
      this.sprite(tag, L.cx + (sp.w * 0.5 - 6) * sc + tag.w * 0.5 - 4, y - sp.h * 0.26, 1);
    }
    g.globalAlpha = 1;
  }

  /** The song-title banner that slides in before the first note, with a bar counting down to it. */
  private drawIntro(v: View) {
    const first = v.c.objs[0];
    if (!v.intro || !first) return;
    const remain = first.t - v.t;
    if (this.introTotal === 0) { if (remain > 0.6) this.introTotal = remain; else return; }
    if (remain < -0.1) return;
    const L = this.L, g = this.g, k = this.scale;
    const key = v.title + '|' + v.label;
    if (this.banner.key !== key) { this.banner.key = key; this.banner.img = this.buildBanner(v.title, v.label); }
    const img = this.banner.img!;
    const bw = img.width / k, bh = img.height / k;
    const inK = Math.min(1, (this.introTotal - remain) / 0.4);
    const inE = 1 - Math.pow(1 - inK, 3);
    // Gone before the first note reaches the horizon (and drawn beneath the notes regardless).
    const outAt = v.travel + 0.4;
    const outK = Math.max(0, Math.min(1, (outAt - remain) / 0.35));
    const outE = outK * outK;
    const x = L.cx - bw / 2 + (1 - inE) * -L.w * 0.6 + outE * L.w * 0.6;
    const y = L.yF + (L.yJ - L.yF) * 0.2;
    g.globalAlpha = inE * (1 - outE);
    if (g.globalAlpha > 0.01) g.drawImage(img, x, y, bw, bh);
    // Countdown bar: empties as the first note comes down to the line; it stays (faint, at the
    // line's edge) after the banner leaves.
    const frac = Math.max(0, Math.min(1, remain / this.introTotal));
    const barW = bw * 0.78, bx = L.cx - barW / 2 + (1 - inE) * -L.w * 0.6, by = y + bh + 6;
    g.globalAlpha = inE * (outE > 0 ? 0.6 : 1);
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.fillRect(bx, by, barW, 3);
    g.fillStyle = '#7ff8ff';
    g.fillRect(bx, by, barW * frac, 3);
    g.globalAlpha = 1;
  }

  private buildBanner(title: string, label: string): HTMLCanvasElement {
    const L = this.L, k = this.scale;
    const h = Math.round(L.h * 0.15);
    const tSize = Math.round(L.h * 0.056), lSize = Math.round(L.h * 0.034);
    const [, m] = canvas(4, 4);
    m.font = `800 ${tSize}px ${FONT}`;
    const tw = m.measureText(title).width;
    const w = Math.round(Math.min(L.w * 0.7, Math.max(L.h * 0.9, tw + h * 1.2)));
    const [c, g] = canvas(w * k, h * k);
    g.scale(k, k);
    const sk = h * 0.28;
    const word = label.split(' ')[0];
    const accent = ({ EASY: '#5cffc4', NORMAL: '#2bd9ff', HARD: '#ffd23a', EXPERT: '#ff4f6a', MASTER: '#c77dff', OVERDRIVE: '#ff7a2e' } as Record<string, string>)[word] || '#ff4fb8';
    g.beginPath();
    g.moveTo(sk, 0); g.lineTo(w, 0); g.lineTo(w - sk, h); g.lineTo(0, h); g.closePath();
    const bg = g.createLinearGradient(0, 0, w, 0);
    bg.addColorStop(0, 'rgba(14,6,40,0.94)'); bg.addColorStop(1, 'rgba(30,10,70,0.9)');
    g.fillStyle = bg;
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    g.lineWidth = 1;
    g.stroke();
    // Accent stripe in the difficulty's colour.
    g.beginPath();
    g.moveTo(sk, 0); g.lineTo(sk + h * 0.1, 0); g.lineTo(h * 0.1, h); g.lineTo(0, h); g.closePath();
    g.fillStyle = accent;
    g.fill();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = `800 ${tSize}px ${FONT}`;
    g.fillStyle = '#ffffff';
    const fit = Math.min(1, (w - h * 1.0) / Math.max(1, tw));
    g.save();
    g.translate(w / 2, h * 0.4);
    g.scale(fit, 1);
    g.fillText(title, 0, 0);
    g.restore();
    g.font = `700 ${lSize}px ${UI_FONT}`;
    g.fillStyle = accent;
    g.fillText(label.split('').join('\u200a'), w / 2, h * 0.76);
    return c;
  }

  private drawHud(v: View, now: number) {
    const g = this.g, L = this.L;
    const ins = L.insets;
    const left = ins.l + 16, top = ins.t + 12;
    const s = v.stats;
    g.textBaseline = 'middle';

    // ---- top left: life (segmented) and the song's progress ----
    const lifeW = Math.min(200, L.w * 0.22), barH = Math.max(7, Math.round(L.h * 0.022));
    const numSize = Math.round(L.h * 0.042);
    const lifeY = top + numSize * 0.5 - barH / 2;
    g.fillStyle = 'rgba(8,3,24,0.55)';
    roundRect(g, left - 8, top - 7, lifeW + numSize * 2.9 + 18, numSize + barH + 10, 8);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.1)';
    g.fillRect(left, lifeY, lifeW, barH);
    // A white "damage" segment trails behind a drop, then drains; the bar blinks on a hit and
    // glows mint as it heals.
    if (s.life < this.lastLife) this.lifeHitAt = now;
    if (s.life > this.lastLife) this.lifeUpAt = now;
    if (s.life > this.lifeLag) this.lifeLag = s.life;
    this.lastLife = s.life;
    if (now - this.lifeHitAt > 0.35) this.lifeLag += (s.life - this.lifeLag) * Math.min(1, this.dt * 6);
    const lr = s.life / 1000;
    if (this.lifeLag > s.life + 1) {
      g.fillStyle = 'rgba(255,255,255,0.75)';
      g.fillRect(left, lifeY, Math.max(0, lifeW * Math.min(1, this.lifeLag / 1000)), barH);
    }
    const hitK = Math.max(0, 1 - (now - this.lifeHitAt) / 0.3);
    const col = s.lifeOut ? '#5a5a6a' : hitK > 0 && Math.floor(hitK * 6) % 2 ? '#ffffff' : lr > 0.5 ? '#5cffc4' : lr > 0.25 ? '#ffd23a' : '#ff4f6a';
    g.fillStyle = col;
    g.fillRect(left, lifeY, Math.max(0, lifeW * Math.min(1, lr)), barH);
    g.fillStyle = 'rgba(255,255,255,0.35)';
    g.fillRect(left, lifeY, Math.max(0, lifeW * Math.min(1, lr)), Math.max(1, barH * 0.3));
    const upK = Math.max(0, 1 - (now - this.lifeUpAt) / 0.4);
    if (upK > 0) {
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = upK * 0.6;
      g.drawImage(this.flares[4], left - 10, lifeY - barH, lifeW * lr + 20, barH * 3);
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
    }
    // Segment gaps.
    g.fillStyle = 'rgba(8,3,24,0.9)';
    for (let i = 1; i < 20; i++) g.fillRect(left + (lifeW * i) / 20 - 0.75, lifeY, 1.5, barH);
    g.textAlign = 'left';
    g.font = `700 ${numSize}px ${UI_FONT}`;
    g.fillStyle = s.lifeOut ? '#9aa0b8' : '#ffffff';
    g.fillText(String(s.life), left + lifeW + 8, lifeY + barH / 2 + 1);
    // Progress hairline.
    const py = lifeY + barH + 6;
    g.fillStyle = 'rgba(255,255,255,0.14)';
    g.fillRect(left, py, lifeW, 2);
    g.fillStyle = '#ff4fb8';
    g.fillRect(left, py, lifeW * Math.max(0, Math.min(1, v.progress)), 2);
    if (s.lifeOut) {
      g.font = `600 ${Math.round(L.h * 0.03)}px ${UI_FONT}`;
      g.fillStyle = 'rgba(255,255,255,0.75)';
      g.fillText('LIFE OUT · SCORE FROZEN', left, py + L.h * 0.035);
    }

    // ---- top right: a small recessed pause key, the score and the rank gauge ----
    const p = L.pause;
    const pr = p.r * 0.72;
    g.fillStyle = 'rgba(8,3,24,0.7)';
    roundRect(g, p.x - pr, p.y - pr, pr * 2, pr * 2, pr * 0.42);
    g.fill();
    g.strokeStyle = 'rgba(255,255,255,0.22)';
    g.lineWidth = 1;
    g.stroke();
    g.fillStyle = 'rgba(0,0,0,0.4)';
    g.fillRect(p.x - pr + 3, p.y - pr + 1, pr * 2 - 6, 1.5);
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.fillRect(p.x - pr * 0.38, p.y - pr * 0.4, pr * 0.24, pr * 0.8);
    g.fillRect(p.x + pr * 0.14, p.y - pr * 0.4, pr * 0.24, pr * 0.8);

    // The score rolls up to its value instead of jumping.
    this.shownScore += (s.score - this.shownScore) * Math.min(1, this.dt * 14 || 1);
    if (Math.abs(s.score - this.shownScore) < 1 || s.score < this.shownScore) this.shownScore = s.score;
    const sRight = p.x - p.r - 14;
    const sY = p.y - L.h * 0.012;
    const sW = this.digitsScore.adv * 7;
    g.fillStyle = 'rgba(8,3,24,0.55)';
    roundRect(g, sRight - sW - 10, top - 7, sW + 18, L.h * 0.115, 8);
    g.fill();
    this.number(this.digitsScore, Math.round(this.shownScore), sRight, sY, 1, 1, 7);
    // Rank gauge: fills with the score's share of the best possible, ticks at C, B, A and S.
    const gy = sY + L.h * 0.042, gx = sRight - sW, gw = sW;
    const ratio = v.maxScore > 0 ? Math.min(1, s.score / v.maxScore) : 0;
    let rank = 'D';
    for (const [r, at] of RANKS) if (ratio >= at) rank = r;
    const rankCol: Record<string, string> = { S: '#ffd23a', A: '#ff4fb8', B: '#2bd9ff', C: '#5cffc4', D: '#9aa0b8' };
    // The gauge shows 50–100%, where the ranks are.
    const at = (r: number) => Math.max(0, Math.min(1, (r - 0.5) / 0.5));
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.fillRect(gx, gy, gw, 4);
    g.fillStyle = rankCol[rank];
    g.fillRect(gx, gy, gw * at(ratio), 4);
    g.font = `700 ${Math.round(L.h * 0.026)}px ${UI_FONT}`;
    g.textAlign = 'center';
    for (const [r, need] of RANKS) {
      const tx = gx + gw * at(need);
      g.fillStyle = ratio >= need ? rankCol[r] : 'rgba(255,255,255,0.4)';
      g.fillRect(tx - 0.75, gy - 2, 1.5, 8);
      g.fillText(r, tx, gy + L.h * 0.03);
    }
    // A live ALL PERFECT / FULL COMBO tag beside the score; when it's lost it drops away.
    if (v.apIndicator) {
      const kind = s.lifeOut ? '' : s.allPerfect ? 'AP' : s.fullCombo ? 'FC' : '';
      if (kind !== this.badge.kind) {
        if (this.badge.kind && (kind === '' || (this.badge.kind === 'AP' && kind === 'FC'))) { this.badge.lost = this.badge.kind; this.badge.lostAt = now; }
        this.badge.kind = kind;
      }
      const bx = gx - 16;
      const pill = (label: string, alpha: number, dy: number) => {
        const sp = this.badgeSprites.get(label)!;
        g.globalAlpha = alpha;
        this.sprite(sp, bx - sp.w / 2, sY + dy, 1);
        g.globalAlpha = 1;
      };
      if (this.badge.kind) pill(this.badge.kind, 1, 0);
      const age = now - this.badge.lostAt;
      if (age < 0.5 && this.badge.lost !== this.badge.kind) pill(this.badge.lost, 1 - age / 0.5, age * age * 120);
    }

    // ---- combo: beside the upper highway, clear of the notes ----
    if (s.combo > this.lastCombo) {
      this.comboAt = now;
      if (Math.floor(s.combo / 100) > Math.floor(this.lastCombo / 100)) this.milestoneAt = now;
    } else if (s.combo < this.lastCombo && this.lastCombo >= 10) {
      this.broken.value = this.lastCombo; this.broken.at = now;
    }
    this.lastCombo = s.combo;
    const ap = v.apIndicator && s.allPerfect;
    const cp = this.comboPos;
    if (s.combo >= 2) {
      const ms = Math.max(0, 1 - (now - this.milestoneAt) / 0.7);
      const sc = spring(now - this.comboAt, 1.14, 24, 30) * (1 + ms * 0.15);
      g.globalAlpha = 0.95;
      this.number(ap ? this.digitsComboAP : this.digitsCombo, s.combo, cp.x, cp.y, 0.5, sc);
      this.sprite(ap ? this.comboLabelAP : this.comboLabel, cp.x, cp.y + cp.size * 0.66, 1);
      g.globalAlpha = 1;
      if (ms > 0) {
        g.globalCompositeOperation = 'lighter';
        g.globalAlpha = ms;
        g.strokeStyle = ap ? '#ffd23a' : '#ff4fb8';
        g.lineWidth = 3 * ms;
        g.beginPath();
        g.ellipse(cp.x, cp.y, cp.size * (0.9 + (1 - ms) * 1.2), cp.size * (0.45 + (1 - ms) * 0.5), 0, 0, Math.PI * 2);
        g.stroke();
        g.globalAlpha = 1;
        g.globalCompositeOperation = 'source-over';
      }
    }
    const bAge = now - this.broken.at;
    if (bAge < 0.5 && s.combo < 2) {
      g.globalAlpha = 0.6 * (1 - bAge / 0.5);
      this.number(this.digitsCombo, this.broken.value, cp.x, cp.y + bAge * bAge * 160, 0.5, 1 - bAge * 0.3);
      g.globalAlpha = 1;
    }

    // ---- tutorial cues, the intro banner and the resume countdown ----
    g.textAlign = 'center';
    if (v.cue) {
      g.font = `700 ${Math.round(L.h * 0.05)}px ${FONT}`;
      const tw = g.measureText(v.cue).width;
      const cy = L.yF + (L.yJ - L.yF) * 0.18;
      g.fillStyle = 'rgba(8,3,24,0.72)';
      roundRect(g, L.cx - tw / 2 - 16, cy - L.h * 0.04, tw + 32, L.h * 0.08, 10);
      g.fill();
      g.fillStyle = '#ffffff';
      g.fillText(v.cue, L.cx, cy + 1);
    }
    if (v.countdown != null) {
      const cy = L.yF + (L.yJ - L.yF) * 0.5;
      const ph = 1 - (now % 0.5) / 0.5;
      g.globalCompositeOperation = 'lighter';
      g.globalAlpha = 0.5 * ph;
      g.strokeStyle = '#2bd9ff';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(L.cx, cy, L.h * (0.12 + 0.05 * (1 - ph)), 0, Math.PI * 2);
      g.stroke();
      g.globalAlpha = 1;
      g.globalCompositeOperation = 'source-over';
      this.number(this.digitsBig, v.countdown, L.cx, cy, 0.5);
    }
    g.textBaseline = 'alphabetic';
  }
}
