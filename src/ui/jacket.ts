/**
 * Song jackets: a small square cover drawn on the phone for every song, from its theme colours
 * and its title, so each song has its own look with no image files. The same title always gives
 * the same jacket. Five original motifs: a striped sun over a grid, rings, stacked chevrons,
 * prism shards and an equaliser skyline.
 */

const cache = new Map<string, string>();

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

function rng(seed: number) {
  let s = seed || 1;
  return () => { s = (Math.imul(s, 48271) % 2147483647 + 2147483647) % 2147483647; return s / 2147483647; };
}

/** A data URL for the song's jacket (cached). */
export function jacket(key: string, title: string, c1: string, c2: string): string {
  const id = key + '|' + c1 + c2;
  const hit = cache.get(id);
  if (hit) return hit;
  const S = 192;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  if (!g) return '';
  const h = hash(title + key);
  const r = rng(h);
  const motif = h % 5;
  // Ground: the theme's dark colour, lit from one corner by its bright one.
  g.fillStyle = c2;
  g.fillRect(0, 0, S, S);
  const glow = g.createRadialGradient(S * (0.2 + r() * 0.6), S * 0.25, 0, S * 0.5, S * 0.5, S * 0.9);
  glow.addColorStop(0, c1 + 'cc');
  glow.addColorStop(0.5, c1 + '33');
  glow.addColorStop(1, 'rgba(0,0,0,0.55)');
  g.fillStyle = glow;
  g.fillRect(0, 0, S, S);
  g.lineJoin = 'round';
  switch (motif) {
    case 0: { // striped sun over a perspective grid
      const cy = S * 0.58, rad = S * (0.26 + r() * 0.08);
      const sun = g.createLinearGradient(0, cy - rad, 0, cy);
      sun.addColorStop(0, '#fff3b0'); sun.addColorStop(1, c1);
      g.save();
      g.beginPath(); g.arc(S / 2, cy, rad, Math.PI, 0); g.closePath(); g.clip();
      g.fillStyle = sun; g.fillRect(0, cy - rad, S, rad);
      g.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 6; i++) g.fillRect(0, cy - rad * 0.5 + i * rad * 0.1, S, 1 + i * 1.2);
      g.restore();
      g.strokeStyle = 'rgba(255,255,255,0.35)';
      g.lineWidth = 1;
      g.beginPath();
      for (let i = 0; i < 7; i++) { const y = cy + (S - cy) * Math.pow(i / 6, 1.8); g.moveTo(0, y); g.lineTo(S, y); }
      for (let i = -6; i <= 6; i++) { g.moveTo(S / 2 + i * 6, cy); g.lineTo(S / 2 + i * 40, S); }
      g.stroke();
      break;
    }
    case 1: { // rings
      const cx = S * (0.35 + r() * 0.3), cy = S * (0.4 + r() * 0.2);
      for (let i = 7; i >= 1; i--) {
        g.beginPath();
        g.arc(cx, cy, i * S * 0.085, 0, Math.PI * 2);
        g.strokeStyle = i % 2 ? c1 : 'rgba(255,255,255,0.7)';
        g.globalAlpha = 0.25 + (7 - i) * 0.1;
        g.lineWidth = i % 3 === 0 ? 5 : 2;
        g.stroke();
      }
      g.globalAlpha = 1;
      g.fillStyle = '#ffffff';
      g.beginPath(); g.arc(cx, cy, S * 0.045, 0, Math.PI * 2); g.fill();
      break;
    }
    case 2: { // stacked chevrons
      const n = 5;
      for (let i = 0; i < n; i++) {
        const y = S * 0.2 + i * S * 0.13;
        g.beginPath();
        g.moveTo(S * 0.18, y + S * 0.16); g.lineTo(S / 2, y); g.lineTo(S * 0.82, y + S * 0.16);
        g.strokeStyle = i === 0 ? '#ffffff' : c1;
        g.globalAlpha = 1 - i * 0.16;
        g.lineWidth = S * 0.05;
        g.stroke();
      }
      g.globalAlpha = 1;
      break;
    }
    case 3: { // prism shards
      for (let i = 0; i < 9; i++) {
        const x = r() * S, y = r() * S, s = S * (0.12 + r() * 0.3), a = r() * Math.PI;
        g.beginPath();
        for (let k = 0; k < 3; k++) { const t = a + (k * Math.PI * 2) / 3; g.lineTo(x + Math.cos(t) * s, y + Math.sin(t) * s); }
        g.closePath();
        g.fillStyle = i % 3 === 0 ? 'rgba(255,255,255,0.22)' : c1 + (i % 2 ? '55' : '99');
        g.fill();
        g.strokeStyle = 'rgba(255,255,255,0.45)';
        g.lineWidth = 1;
        g.stroke();
      }
      break;
    }
    default: { // equaliser skyline
      const bars = 12, bw = S / bars;
      for (let i = 0; i < bars; i++) {
        const hgt = S * (0.18 + Math.pow(r(), 1.4) * 0.55);
        const grd = g.createLinearGradient(0, S - hgt, 0, S);
        grd.addColorStop(0, '#ffffff'); grd.addColorStop(0.15, c1); grd.addColorStop(1, c1 + '22');
        g.fillStyle = grd;
        g.fillRect(i * bw + 2, S - hgt, bw - 4, hgt);
      }
      g.fillStyle = 'rgba(255,255,255,0.8)';
      g.fillRect(0, S * 0.18, S, 1);
    }
  }
  // A fine scanline sheen and a dark vignette, so the card text on top reads.
  g.fillStyle = 'rgba(0,0,0,0.12)';
  for (let y = 0; y < S; y += 3) g.fillRect(0, y, S, 1);
  const v = g.createLinearGradient(0, 0, 0, S);
  v.addColorStop(0, 'rgba(0,0,0,0)'); v.addColorStop(0.6, 'rgba(0,0,0,0)'); v.addColorStop(1, 'rgba(0,0,0,0.35)');
  g.fillStyle = v;
  g.fillRect(0, 0, S, S);
  const url = c.toDataURL('image/jpeg', 0.86);
  cache.set(id, url);
  return url;
}
