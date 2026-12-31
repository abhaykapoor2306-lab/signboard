const rgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));

/** Blend a toward b. amount 0 is all a, 1 is all b. */
export const mix = (a: string, b: string, amount: number) => {
  const x = rgb(a), y = rgb(b);
  return "#" + x.map((v, i) => Math.round(v + (y[i] - v) * amount).toString(16).padStart(2, "0")).join("");
};
const lum = (h: string) => { const [r, g, b] = rgb(h).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
export const contrast = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); };
/** Whichever of the two reads better on the background. */
export const inkOn = (bg: string, dark = "#101418") => (contrast(bg, "#ffffff") >= contrast(bg, dark) ? "#ffffff" : dark);
/** Darken or lighten a colour until it passes 4.5:1 on the background. */
export const readable = (c: string, bg: string) => { const goal = lum(bg) > 0.4 ? "#000000" : "#ffffff"; let out = c; for (let i = 1; i <= 10 && contrast(out, bg) < 4.5; i++) out = mix(c, goal, i / 10); return out; };
