/** Small DOM helpers for the menus. */

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
export const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll(sel)] as T[];

export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/**
 * Put a screen into #ui, replacing whatever was there with the same role. A new screen animates
 * in; one that replaces itself (a tab switch, a re-render) appears at once.
 */
export function mount(role: string, html: string, cls = 'screen'): HTMLElement {
  const ui = $('#ui');
  const old = $$(`[data-role="${role}"]`, ui);
  for (const o of old) o.remove();
  const el = document.createElement('section');
  el.className = cls + (old.length ? '' : ' entering');
  el.dataset.role = role;
  el.innerHTML = html;
  ui.appendChild(el);
  if (!old.length) {
    const done = (e: Event) => { if (e.target === el) { el.classList.remove('entering'); el.removeEventListener('animationend', done); } };
    el.addEventListener('animationend', done);
  }
  return el;
}

/** Take a screen away: it stops counting as that screen at once, and fades out. */
export function unmount(role: string): void {
  for (const old of $$(`[data-role="${role}"]`)) {
    old.dataset.leaving = old.dataset.role;
    delete old.dataset.role;
    old.classList.remove('entering');
    old.classList.add('leaving');
    const gone = () => old.remove();
    old.addEventListener('animationend', (e) => { if (e.target === old) gone(); });
    setTimeout(gone, 260);
  }
}

/** Clicks on [data-act] inside `root` call handlers[act](el, event). */
export function actions(root: HTMLElement, handlers: Record<string, (el: HTMLElement, e: Event) => void>): void {
  root.addEventListener('click', (e) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-act]');
    if (!el || !root.contains(el)) return;
    const fn = handlers[el.dataset.act!];
    if (fn) { e.preventDefault(); fn(el, e); }
  });
}

let toastTimer = 0;
export function toast(text: string, ms = 2600): void {
  const el = $('#toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), ms);
}

export const fmtScore = (n: number) => n.toLocaleString('en-US');
export const fmtMs = (ms: number) => (ms > 0 ? '+' : '') + Math.round(ms) + ' ms';
