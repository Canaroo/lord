/** Small DOM helpers for the menus. */

export const $ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector(sel) as T;
export const $$ = <T extends HTMLElement = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll(sel)] as T[];

export function esc(s: unknown): string {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

/** Put a screen into #ui, replacing whatever was there with the same role. */
export function mount(role: string, html: string, cls = 'screen'): HTMLElement {
  const ui = $('#ui');
  for (const old of $$(`[data-role="${role}"]`, ui)) old.remove();
  const el = document.createElement('section');
  el.className = cls;
  el.dataset.role = role;
  el.innerHTML = html;
  ui.appendChild(el);
  return el;
}

export function unmount(role: string): void {
  for (const old of $$(`[data-role="${role}"]`)) old.remove();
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
