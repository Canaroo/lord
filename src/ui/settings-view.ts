/** Settings controls, shared by the quick drawer and the Options screen. */
import type { Settings } from '../state/save.ts';
import { $$, esc, fmtMs } from './dom.ts';

export type SettingKey = keyof Settings;

const TOGGLES: Partial<Record<SettingKey, [string, string]>> = {
  chordLines: ['Chord lines', 'A bar joins notes you hit together'],
  fastLate: ['FAST / LATE', 'Shows which way a GREAT or worse missed'],
  apIndicator: ['All-perfect glow', 'The combo turns gold while every hit is PERFECT'],
  fever: ['Fever lighting', 'The stage lights up in choruses and on long combos'],
  haptics: ['Vibration', 'A short buzz on hits and menu picks. Android phones (iPhone browsers can’t vibrate)'],
  mirror: ['Mirror', 'Flip every chart left to right'],
  uiSounds: ['Menu sounds', 'Soft clicks on swipes and picks'],
};

function value(key: SettingKey, s: Settings): string {
  switch (key) {
    case 'speed': return s.speed.toFixed(1);
    case 'offsetMs': return fmtMs(s.offsetMs);
    case 'music': case 'sfx': case 'bgDim': return Math.round(s[key] * 100) + '%';
    default: return '';
  }
}

export function settingsHtml(keys: SettingKey[], s: Settings): string {
  return keys.map((key) => {
    if (key === 'speed') {
      return `<div class="row slider-row" data-key="speed"><label>Note speed<small>How fast notes come down the highway</small></label>
        <div class="stepper"><button data-step="-0.1" aria-label="Slower">−</button><span class="val">${value(key, s)}</span><button data-step="0.1" aria-label="Faster">+</button></div>
        <div class="slide"><input type="range" min="10" max="120" step="1" value="${Math.round(s.speed * 10)}" aria-label="Note speed"></div></div>`;
    }
    if (key === 'offsetMs') {
      return `<div class="row slider-row" data-key="offsetMs"><label>Timing offset<small>Hits feel late? Raise it. Early? Lower it.</small></label>
        <div class="stepper"><button data-step="-1" aria-label="Earlier">−</button><span class="val">${value(key, s)}</span><button data-step="1" aria-label="Later">+</button></div>
        <div class="slide"><input type="range" min="-200" max="200" step="1" value="${s.offsetMs}" aria-label="Timing offset"></div></div>`;
    }
    if (key === 'music' || key === 'sfx' || key === 'bgDim') {
      const label = key === 'music' ? 'Music volume' : key === 'sfx' ? 'Hit sounds' : 'Background dim';
      const hint = key === 'sfx' ? '<small>Kept quiet so they don\'t cover the music</small>'
        : key === 'bgDim' ? '<small>Darkens the stage behind the highway so notes stand out</small>' : '';
      return `<div class="row slider-row" data-key="${key}"><label>${label}${hint}</label><span class="val">${value(key, s)}</span>
        <div class="slide"><input type="range" min="0" max="100" step="1" value="${Math.round(s[key] * 100)}" aria-label="${label}"></div></div>`;
    }
    if (key === 'quality') {
      const opt = (q: string, l: string) => `<button data-q="${q}" class="${s.quality === q ? 'on' : ''}">${l}</button>`;
      return `<div class="row" data-key="quality"><label>Graphics<small>Lower it if an older phone stutters</small></label>
        <div class="seg">${opt('high', 'SHARP')}${opt('balanced', 'BALANCED')}${opt('battery', 'LIGHT')}</div></div>`;
    }
    const t = TOGGLES[key];
    if (t) {
      const on = !!s[key];
      return `<div class="row" data-key="${key}"><label>${esc(t[0])}<small>${esc(t[1])}</small></label>
        <button class="toggle ${on ? 'on' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(t[0])}"></button></div>`;
    }
    return '';
  }).join('');
}

/**
 * Sliders move only on a deliberate sideways drag, so scrolling a settings list with a thumb
 * never changes one by accident. The native input doesn't take touches at all: a touch on a
 * slider that goes up or down first is left to the scroll; one that goes sideways first (8 px,
 * clearly more across than up) grabs the slider and moves it from where it was, by how far the
 * finger travels, without jumping to the finger. A tap does nothing (the − / + buttons step).
 */
function bindSlides(root: HTMLElement): void {
  root.addEventListener('pointerdown', (e) => {
    const box = (e.target as HTMLElement).closest<HTMLElement>('.slide');
    if (!box || !root.contains(box)) return;
    const input = box.querySelector<HTMLInputElement>('input[type=range]');
    if (!input) return;
    const x0 = e.clientX, y0 = e.clientY;
    const min = Number(input.min), max = Number(input.max), step = Number(input.step) || 1;
    const v0 = Number(input.value);
    const width = Math.max(40, box.getBoundingClientRect().width - 24);
    let state: 'wait' | 'drag' | 'off' = 'wait';
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== e.pointerId || state === 'off') return;
      const dx = ev.clientX - x0, dy = ev.clientY - y0;
      if (state === 'wait') {
        if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) { state = 'off'; done(); return; }
        if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        state = 'drag';
        box.classList.add('active');
        try { box.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
      }
      ev.preventDefault();
      const raw = v0 + (dx / width) * (max - min);
      const v = Math.max(min, Math.min(max, Math.round(raw / step) * step));
      if (String(v) !== input.value) {
        input.value = String(v);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    };
    const done = () => {
      box.classList.remove('active');
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    const end = (ev: PointerEvent) => { if (ev.pointerId === e.pointerId) { state = 'off'; done(); } };
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  });
}

/** Wire the controls in `root`: every change calls onChange with the patch. */
export function bindSettings(root: HTMLElement, get: () => Settings, onChange: (patch: Partial<Settings>) => void): void {
  bindSlides(root);
  const refresh = () => {
    const s = get();
    for (const row of $$('[data-key]', root)) {
      const key = row.dataset.key as SettingKey;
      const v = row.querySelector('.val');
      if (v) v.textContent = value(key, s);
      const range = row.querySelector<HTMLInputElement>('input[type=range]');
      if (range && document.activeElement !== range) {
        range.value = String(key === 'speed' ? Math.round(s.speed * 10) : key === 'offsetMs' ? s.offsetMs : Math.round((s[key] as number) * 100));
      }
      const tog = row.querySelector('.toggle');
      if (tog) { tog.classList.toggle('on', !!s[key]); tog.setAttribute('aria-checked', String(!!s[key])); }
      for (const b of $$('[data-q]', row)) b.classList.toggle('on', b.dataset.q === s.quality);
    }
  };
  const set = (patch: Partial<Settings>) => { onChange(patch); refresh(); };
  root.addEventListener('input', (e) => {
    const input = e.target as HTMLInputElement;
    const row = input.closest<HTMLElement>('[data-key]');
    if (!row || input.type !== 'range') return;
    const key = row.dataset.key as SettingKey;
    const n = Number(input.value);
    if (key === 'speed') set({ speed: n / 10 });
    else if (key === 'offsetMs') set({ offsetMs: n });
    else if (key === 'music' || key === 'sfx' || key === 'bgDim') set({ [key]: n / 100 });
  });
  root.addEventListener('click', (e) => {
    const t = e.target as HTMLElement;
    const row = t.closest<HTMLElement>('[data-key]');
    if (!row) return;
    const key = row.dataset.key as SettingKey;
    const step = t.closest<HTMLElement>('[data-step]');
    const s = get();
    if (step) {
      const d = Number(step.dataset.step);
      if (key === 'speed') set({ speed: Math.round((s.speed + d) * 10) / 10 });
      if (key === 'offsetMs') set({ offsetMs: s.offsetMs + d });
      return;
    }
    const q = t.closest<HTMLElement>('[data-q]');
    if (q) { set({ quality: q.dataset.q as Settings['quality'] }); return; }
    if (t.closest('.toggle')) set({ [key]: !s[key] });
  });
}
