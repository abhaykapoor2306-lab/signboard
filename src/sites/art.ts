import type { Theme } from "./model";
import { mix } from "./color";

/** Placeholder artwork drawn from the theme, so a new site looks finished before any photo is added. */
export function art(t: Theme, seed: string): string {
  let h = 2166136261;
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  const r = (n: number) => { h = Math.imul(h ^ (h >>> 13), 1540483477); h ^= h >>> 15; return Math.abs(h) % n; };
  const p = t.primary, a = t.accent, soft = mix(p, t.bg, 0.82), mid = mix(p, t.bg, 0.45), pale = mix(a, t.bg, 0.55);
  const pick = () => [p, a, mid, pale][r(4)];
  let g = "";
  if (t.art === "arches") {
    for (let i = 0; i < 4; i++) { const x = i * 200, top = 120 + r(4) * 60; g += `<path d="M${x + 14} 620V${top + 86}a86 86 0 0 1 172 0V620z" fill="${i % 2 ? pick() : p}"/><path d="M${x + 50} 620V${top + 100}a50 50 0 0 1 100 0V620z" fill="${i % 2 ? soft : a}"/>`; }
  } else if (t.art === "waves") {
    g += `<circle cx="${180 + r(440)}" cy="${150 + r(70)}" r="${70 + r(40)}" fill="${a}"/>`;
    [mid, mix(p, t.bg, 0.25), p].forEach((c, i) => { const y = 300 + i * 90, d = 40 + r(50); g += `<path d="M0 ${y}C160 ${y - d} 260 ${y + d} 420 ${y}S680 ${y - d} 800 ${y + 10}V600H0z" fill="${c}"/>`; });
  } else if (t.art === "blocks") {
    const cols = [0, 200, 400, 600], rows = [0, 200, 400];
    for (const x of cols) for (const y of rows) { const k = r(5); if (k === 0) continue; const c = pick(); g += k === 1 ? `<path d="M${x} ${y + 200}A200 200 0 0 1 ${x + 200} ${y}V${y + 200}z" fill="${c}"/>` : k === 2 ? `<circle cx="${x + 100}" cy="${y + 100}" r="100" fill="${c}"/>` : k === 3 ? `<path d="M${x} ${y}h200v200z" fill="${c}"/>` : `<path d="M${x} ${y}h200v200h-200z" fill="${c}"/>`; }
  } else if (t.art === "rings") {
    const cx = 250 + r(300), cy = 220 + r(160);
    [420, 330, 245, 165, 90].forEach((R, i) => (g += `<circle cx="${cx}" cy="${cy}" r="${R}" fill="${[mix(p, t.bg, 0.68), mix(p, t.bg, 0.5), mid, p, a][i]}"/>`));
  } else {
    for (let i = 0; i < 9; i++) { const x = 60 + (i % 5) * 170 + r(40), y = i < 5 ? 330 : 610, s = 0.8 + r(5) / 10; g += `<g transform="translate(${x} ${y}) rotate(${r(50) - 25}) scale(${s})"><path d="M0 0C-90 -90 -70 -210 0 -290C70 -210 90 -90 0 0z" fill="${pick()}"/><path d="M0 0V-250" stroke="${soft}" stroke-width="4"/></g>`; }
  }
  return `<svg viewBox="0 0 800 600" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="800" height="600" fill="${soft}"/>${g}</svg>`;
}
