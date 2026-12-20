/** Boot: layout, renderer, touch tracking, the app, the service worker. */
import { BeatAnalyzer } from './analysis/analyzer.js';
import { compile, holdSpan } from './chart/compile.ts';
import * as Audio from './engine/audio.ts';
import { PointerTracker } from './engine/input.ts';
import type { Insets } from './render/geometry.ts';
import { laneAtX, makeLayout, xAt, yAt } from './render/geometry.ts';
import { Renderer } from './render/renderer.ts';
import { App, VERSION } from './ui/app.ts';
import { chartsFor } from './songs/catalog.ts';
import { SongPack } from './songs/pack.js';

const canvas = document.getElementById('stage') as HTMLCanvasElement;
const probe = document.getElementById('safe-probe') as HTMLElement;
const renderer = new Renderer(canvas);

function insets(): Insets {
  const cs = getComputedStyle(probe);
  return { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
}

let app: App;

function relayout() {
  const w = window.innerWidth, h = window.innerHeight;
  const cap = { high: 2, balanced: 1.5, battery: 1 }[app ? app.settings.quality : 'high'];
  const scale = Math.max(1, Math.min(window.devicePixelRatio || 1, cap));
  renderer.setLayout(makeLayout(w, h, window.devicePixelRatio || 1, insets()), scale);
}

let resizeTimer = 0;
const onResize = () => { clearTimeout(resizeTimer); resizeTimer = window.setTimeout(relayout, 120); };
window.addEventListener('resize', onResize);
window.addEventListener('orientationchange', onResize);
if (window.visualViewport) window.visualViewport.addEventListener('resize', onResize);

// Fingers on the playfield go to the song being played.
const tracker = new PointerTracker({
  down: (tr, t) => app.session?.down(tr, t),
  move: (tr, t, f) => app.session?.move(tr, t, f),
  up: (tr, t, c) => app.session?.up(tr, t, c),
});
tracker.attach(canvas);

// iOS pinch and double-tap zoom ignore the viewport tag: stop the gestures themselves.
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, (e) => e.preventDefault(), { passive: false } as AddEventListenerOptions);
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false } as AddEventListenerOptions);
// The game never scrolls: if anything scrolls the page (a keyboard, a focus, a test's click during
// a screen's slide-in), put it back so the playfield and buttons stay where they're drawn.
const fixed = () => [document.documentElement, document.body, document.getElementById('app')];
const unscroll = () => {
  if (window.scrollX || window.scrollY) window.scrollTo(0, 0);
  for (const el of fixed()) if (el && (el.scrollTop || el.scrollLeft)) { el.scrollTop = 0; el.scrollLeft = 0; }
};
window.addEventListener('scroll', unscroll, { passive: true });
document.addEventListener('scroll', (e) => { if (e.target === document || fixed().includes(e.target as HTMLElement)) unscroll(); }, { passive: true, capture: true } as AddEventListenerOptions);
// The first touch anywhere unlocks audio.
window.addEventListener('pointerdown', () => Audio.unlock(), { once: true, capture: true });

async function boot() {
  try { await Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1500))]); } catch { /* fonts optional */ }
  app = new App(renderer, tracker, relayout);
  relayout();
  tracker.cfg = { minSpeed: 0.5, minDistance: Math.max(14, window.innerHeight * 0.04) };
  app.start();
  app.flushPending();
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* offline play just won't be available */ });
  }
  // For the browser tests (and curious players): a peek inside.
  (window as unknown as Record<string, unknown>).__bf = {
    version: VERSION, app, renderer, tracker, Audio, compile, holdSpan, laneAtX, yAt, xAt, chartsFor, SongPack, BeatAnalyzer,
    get session() { return app.session; },
    get layout() { return renderer.L; },
  };
}

boot();
