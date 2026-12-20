/**
 * Multi-touch: up to 10 fingers tracked by pointerId, each with a ring buffer of its last
 * (x, y, time) samples (coalesced events included) to measure flicks: speed over the last
 * ~60 ms, distance from where the motion began, and angle.
 *
 * A flick fires once per stroke: when the finger moves fast enough over far enough. It re-arms
 * when the finger slows down or turns back, so one finger can flick, rest, and flick again (or
 * slide off the end of a hold into a flick).
 *
 * pointercancel (iOS edge gestures, palm rejection, a thumb brushing the bezel) doesn't end a
 * finger at once: it turns into a "ghost" for a moment, so a hold isn't dropped by a glitch.
 */

export const RING = 12;
export const MAX_POINTERS = 10;
const VELOCITY_WINDOW = 60; // ms
const REARM_SPEED = 0.22; // px/ms: below this the stroke is over
export const GHOST_MS = 150;

export interface FlickConfig { minSpeed: number; minDistance: number }

export interface Track {
  id: number;
  x: number;
  y: number;
  t: number;
  downX: number;
  downY: number;
  downT: number;
  ring: Float64Array; // x, y, t triples
  head: number;
  count: number;
  anchorX: number;
  anchorY: number;
  fired: boolean;
  ghostUntil: number;
  /** Free for the game: e.g. the hold this finger is on. */
  tag: number;
}

export interface Flick { vx: number; vy: number; speed: number; angle: number; t: number }

export function newTrack(id: number, x: number, y: number, t: number): Track {
  const tr: Track = {
    id, x, y, t, downX: x, downY: y, downT: t, ring: new Float64Array(RING * 3), head: 0, count: 0,
    anchorX: x, anchorY: y, fired: false, ghostUntil: 0, tag: -1,
  };
  push(tr, x, y, t);
  return tr;
}

function push(tr: Track, x: number, y: number, t: number) {
  const i = tr.head * 3;
  tr.ring[i] = x; tr.ring[i + 1] = y; tr.ring[i + 2] = t;
  tr.head = (tr.head + 1) % RING;
  tr.count = Math.min(RING, tr.count + 1);
}

/** Velocity (px/ms) over the last VELOCITY_WINDOW ms of samples. */
export function velocity(tr: Track): { vx: number; vy: number; speed: number } {
  if (tr.count < 2) return { vx: 0, vy: 0, speed: 0 };
  const last = (tr.head - 1 + RING) % RING;
  const lx = tr.ring[last * 3], ly = tr.ring[last * 3 + 1], lt = tr.ring[last * 3 + 2];
  let ox = lx, oy = ly, ot = lt;
  for (let k = 1; k < tr.count; k++) {
    const i = (last - k + RING) % RING;
    const t = tr.ring[i * 3 + 2];
    ox = tr.ring[i * 3]; oy = tr.ring[i * 3 + 1]; ot = t;
    if (lt - t >= VELOCITY_WINDOW) break;
  }
  const dt = Math.max(1, lt - ot);
  const vx = (lx - ox) / dt, vy = (ly - oy) / dt;
  return { vx, vy, speed: Math.hypot(vx, vy) };
}

/** Add a move sample; returns a flick when this sample completes one. */
export function addSample(tr: Track, x: number, y: number, t: number, cfg: FlickConfig): Flick | null {
  const pvx = tr.count ? x - tr.x : 0, pvy = tr.count ? y - tr.y : 0;
  tr.x = x; tr.y = y; tr.t = t;
  push(tr, x, y, t);
  const v = velocity(tr);
  if (tr.fired) {
    // Re-arm when the stroke ends: slowed down, or turned back against its direction.
    const back = (tr.x - tr.anchorX) * pvx + (tr.y - tr.anchorY) * pvy < 0;
    if (v.speed < REARM_SPEED || back) { tr.fired = false; tr.anchorX = x; tr.anchorY = y; }
    return null;
  }
  if (v.speed < REARM_SPEED) { tr.anchorX = x; tr.anchorY = y; return null; }
  const dist = Math.hypot(x - tr.anchorX, y - tr.anchorY);
  if (v.speed >= cfg.minSpeed && dist >= cfg.minDistance) {
    tr.fired = true;
    tr.anchorX = x; tr.anchorY = y;
    return { vx: v.vx, vy: v.vy, speed: v.speed, angle: Math.atan2(-v.vy, v.vx), t };
  }
  return null;
}

export interface PointerHandlers {
  down(tr: Track, t: number): void;
  move(tr: Track, t: number, flick: Flick | null): void;
  up(tr: Track, t: number, cancelled: boolean): void;
}

/** Wires pointer events on an element to the handlers. Positions are CSS px in the element. */
export class PointerTracker {
  readonly tracks = new Map<number, Track>();
  private el: HTMLElement | null = null;
  private rect: DOMRect | null = null;
  private readonly h: PointerHandlers;
  cfg: FlickConfig = { minSpeed: 0.55, minDistance: 16 };
  enabled = false;

  constructor(h: PointerHandlers) { this.h = h; }

  attach(el: HTMLElement): void {
    this.el = el;
    const opts = { passive: false } as AddEventListenerOptions;
    el.addEventListener('pointerdown', this.onDown, opts);
    el.addEventListener('pointermove', this.onMove, opts);
    el.addEventListener('pointerup', this.onUp, opts);
    el.addEventListener('pointercancel', this.onCancel, opts);
    el.addEventListener('lostpointercapture', this.onCancel, opts);
    // Stop the browser scrolling, zooming or long-pressing under the fingers.
    for (const type of ['touchstart', 'touchmove', 'touchend']) el.addEventListener(type, (e) => { if (this.enabled) e.preventDefault(); }, opts);
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('resize', () => { this.rect = null; });
  }

  private pos(e: PointerEvent) {
    if (!this.rect) this.rect = this.el!.getBoundingClientRect();
    return { x: e.clientX - this.rect.left, y: e.clientY - this.rect.top };
  }

  private onDown = (e: PointerEvent) => {
    if (!this.enabled) return;
    e.preventDefault();
    if (this.tracks.size >= MAX_POINTERS && !this.tracks.has(e.pointerId)) return;
    try { this.el!.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
    const { x, y } = this.pos(e);
    const tr = newTrack(e.pointerId, x, y, e.timeStamp);
    this.tracks.set(e.pointerId, tr);
    this.h.down(tr, e.timeStamp);
  };

  private onMove = (e: PointerEvent) => {
    const tr = this.tracks.get(e.pointerId);
    if (!tr || !this.enabled) return;
    e.preventDefault();
    const list = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [];
    const events = list.length ? list : [e];
    for (const ev of events) {
      const { x, y } = this.pos(ev);
      const t = ev.timeStamp || e.timeStamp;
      const flick = addSample(tr, x, y, t, this.cfg);
      this.h.move(tr, t, flick);
    }
  };

  private onUp = (e: PointerEvent) => {
    const tr = this.tracks.get(e.pointerId);
    if (!tr) return;
    e.preventDefault();
    this.tracks.delete(e.pointerId);
    this.h.up(tr, e.timeStamp, false);
  };

  private onCancel = (e: PointerEvent) => {
    const tr = this.tracks.get(e.pointerId);
    if (!tr) return;
    this.tracks.delete(e.pointerId);
    tr.ghostUntil = e.timeStamp + GHOST_MS;
    this.h.up(tr, e.timeStamp, true);
  };

  /** Drop every finger (pause, end of song). */
  clear(t: number): void {
    for (const tr of [...this.tracks.values()]) { this.tracks.delete(tr.id); this.h.up(tr, t, false); }
  }
}
