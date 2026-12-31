"use client";
import { useLayoutEffect, useRef, useState } from "react";
import { count } from "./kit";

type Point = { x: string; y: number };
const nice = (max: number) => { if (max <= 0) return 1; const p = 10 ** Math.floor(Math.log10(max)), m = max / p; return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p; };
const dayLabel = (d: string) => new Date(d + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" });

/** One series over time: a line, a crosshair with the value, and the same numbers as a table for screen readers. */
export function Trend({ data, label, format = count, invert, height = 190 }: { data: Point[]; label: string; format?: (n: number) => string; invert?: boolean; height?: number }) {
  const [at, setAt] = useState<number | null>(null);
  const ref = useRef<SVGSVGElement>(null), box = useRef<HTMLDivElement>(null), [W, setW] = useState(640);
  // Drawn at the panel's real width, so type and lines stay the same size everywhere.
  useLayoutEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(() => setW(Math.max(260, Math.round(el.clientWidth)))); o.observe(el); return () => o.disconnect(); }, [data.length === 0]);
  if (!data.length) return <p className="muted">No data for this period yet.</p>;
  const H = height, L = 46, R = 8, T = 10, B = 24;
  const top = nice(Math.max(...data.map((d) => d.y)));
  const x = (i: number) => L + (data.length === 1 ? 0.5 : i / (data.length - 1)) * (W - L - R);
  const y = (v: number) => (invert ? T + (v / top) * (H - T - B) : H - B - (v / top) * (H - T - B));
  const path = data.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(d.y).toFixed(1)}`).join("");
  const move = (clientX: number) => { const r = ref.current!.getBoundingClientRect(); const px = ((clientX - r.left) / r.width) * W; setAt(Math.max(0, Math.min(data.length - 1, Math.round(((px - L) / (W - L - R)) * (data.length - 1))))); };
  const ticks = [0, 0.5, 1].map((t) => t * top).filter((t) => top > 1 || Number.isInteger(t));
  const marks = [...new Set([0, Math.floor((data.length - 1) / 2), data.length - 1])];
  return <div className="chart" ref={box}>
    <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${label}, ${dayLabel(data[0].x)} to ${dayLabel(data.at(-1)!.x)}`} tabIndex={0}
      onPointerMove={(e) => move(e.clientX)} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}
      onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { e.preventDefault(); setAt((v) => Math.max(0, Math.min(data.length - 1, (v ?? data.length - 1) + (e.key === "ArrowRight" ? 1 : -1)))); } }}>
      {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--line)" /><text x={L - 8} y={y(t) + 4} textAnchor="end">{format(t)}</text></g>)}
      {marks.map((i) => <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === data.length - 1 ? "end" : "middle"}>{dayLabel(data[i].x)}</text>)}
      <path d={path} fill="none" stroke="var(--brand)" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" />
      {data.length === 1 && <circle cx={x(0)} cy={y(data[0].y)} r={5} fill="var(--brand)" />}
      {at !== null && <><line x1={x(at)} x2={x(at)} y1={T} y2={H - B} stroke="var(--muted)" /><circle cx={x(at)} cy={y(data[at].y)} r={5} fill="var(--brand)" stroke="var(--surface)" strokeWidth={2} /></>}
    </svg>
    {at !== null && <div className="tip" style={{ left: `clamp(60px, ${(x(at) / W) * 100}%, calc(100% - 60px))` }}>{dayLabel(data[at].x)}: <strong>{format(data[at].y)}</strong></div>}
    <table className="sr"><caption>{label}</caption><tbody>{data.map((d) => <tr key={d.x}><th>{d.x}</th><td>{format(d.y)}</td></tr>)}</tbody></table>
  </div>;
}

/** Ranked amounts. Every bar carries its own value, so no axis is needed. */
export function Bars({ data, format = count }: { data: { label: string; value: number; note?: string }[]; format?: (n: number) => string }) {
  if (!data.length) return <p className="muted">Nothing to show for this period yet.</p>;
  const max = Math.max(...data.map((d) => d.value), 1);
  return <ul className="bars">{data.map((d) => <li key={d.label} title={d.note}><span>{d.label}</span><span><i style={{ width: `${(d.value / max) * 100}%` }} /></span><span>{format(d.value)}{d.note && <span className="muted small"> {d.note}</span>}</span></li>)}</ul>;
}
