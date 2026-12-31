"use client";
import { createContext, useCallback, useContext, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Icon, type IconName } from "./icon";

/* ---------- Data ---------- */

export class ApiError extends Error {
  constructor(public status: number, message: string, public code: string, public field?: string) { super(message); }
}
export async function api<T = any>(path: string, method = "GET", body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { throw new ApiError(0, "You appear to be offline. Check your connection and try again.", "offline"); }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && typeof location !== "undefined" && !/^\/(login|signup|$)/.test(location.pathname)) location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
  if (!res.ok) throw new ApiError(res.status, data.error?.message ?? "Something went wrong. Try again.", data.error?.code ?? "error", data.error?.field);
  return data as T;
}

/** Load from the API, with a reload function. Keeps showing old data while refreshing. */
export function useApi<T = any>(path: string | null, everyMs?: number) {
  const [state, set] = useState<{ data?: T; error?: string }>({});
  const load = useCallback(async () => {
    if (!path) return;
    try { const data = await api<T>(path); set({ data }); } catch (e) { set((s) => ({ ...s, error: (e as Error).message })); }
  }, [path]);
  useEffect(() => { set({}); void load(); }, [load]);
  useEffect(() => { if (!everyMs) return; const t = setInterval(() => document.visibilityState === "visible" && load(), everyMs); return () => clearInterval(t); }, [load, everyMs]);
  return { ...state, reload: load };
}

/* ---------- Toasts ---------- */

const ToastCtx = createContext<(text: string, bad?: boolean) => void>(() => {});
export const useToast = () => useContext(ToastCtx);
export function Toasts({ children }: { children: ReactNode }) {
  const [items, set] = useState<{ id: number; text: string; bad?: boolean }[]>([]);
  const push = useCallback((text: string, bad?: boolean) => {
    const id = Math.random();
    set((x) => [...x.slice(-2), { id, text, bad }]);
    setTimeout(() => set((x) => x.filter((i) => i.id !== id)), bad ? 7000 : 3500);
  }, []);
  return <ToastCtx.Provider value={push}>{children}<div className="toasts" role="status">{items.map((i) => <div key={i.id} className={`toast ${i.bad ? "bad" : ""}`}><Icon name={i.bad ? "alert" : "check"} size={20} /><span>{i.text}</span></div>)}</div></ToastCtx.Provider>;
}

/** Run an action once at a time and report the outcome. */
export function useAction() {
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const run = useCallback(async (name: string, fn: () => Promise<unknown>, done?: string) => {
    setBusy(name);
    try { await fn(); if (done) toast(done); return true; } catch (e) { toast((e as Error).message, true); return false; } finally { setBusy(null); }
  }, [toast]);
  return { busy, run };
}

/* ---------- Forms ---------- */

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}
/** A form that collects its named inputs, shows server errors in place, and blocks double submits. */
export function Form({ onSubmit, submit, children, className = "form", extra }: { onSubmit: (v: Record<string, string>, form: HTMLFormElement) => Promise<unknown>; submit: string; children?: ReactNode; className?: string; extra?: ReactNode }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const go = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true); setError("");
    try { await onSubmit(Object.fromEntries(new FormData(form)) as Record<string, string>, form); } catch (x) { setError((x as Error).message); } finally { setBusy(false); }
  };
  return <form className={className} onSubmit={go}>{children}{error && <p className="note bad" role="alert"><Icon name="alert" /> {error}</p>}<div className="row"><button className="btn primary" disabled={busy}>{busy ? "Working..." : submit}</button>{extra}</div></form>;
}

export function Dialog({ open, onClose, title, children, wide, drawer }: { open: boolean; onClose: () => void; title: string; children: ReactNode; wide?: boolean; drawer?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  if (!open) return null;
  return <dialog ref={ref} className={`${wide ? "wide" : ""} ${drawer ? "drawer" : ""}`} onClose={onClose} onMouseDown={(e) => e.target === ref.current && onClose()} aria-label={title}>
    <div className="in"><div className="row between"><h2>{title}</h2><button type="button" className="btn quiet icon" onClick={onClose} aria-label="Close"><Icon name="close" size={20} /></button></div>{children}</div>
  </dialog>;
}
/** Ask before something that cannot be undone. */
export function Confirm({ label, title, body, action, onConfirm, className = "btn danger tiny" }: { label: ReactNode; title: string; body: string; action: string; onConfirm: () => Promise<unknown>; className?: string }) {
  const [open, setOpen] = useState(false);
  return <><button type="button" className={className} onClick={() => setOpen(true)}>{label}</button>
    <Dialog open={open} onClose={() => setOpen(false)} title={title}><p>{body}</p><Form submit={action} onSubmit={async () => { await onConfirm(); setOpen(false); }} extra={<button type="button" className="btn" onClick={() => setOpen(false)}>Keep it</button>} /></Dialog></>;
}

const TAB_ICONS: Record<string, IconName> = {
  publish: "publish", domains: "globe", history: "clock", settings: "settings", board: "layers", list: "menu", report: "chart", inbox: "chat", templates: "text", automations: "bolt", chatbots: "bot", consent: "shield",
  audit: "check", search: "graph", keywords: "tag", data: "database", profile: "home", brand: "palette", connections: "plug", api: "key", activity: "clock", account: "person", metrics: "chart", workspaces: "clients", people: "leads", payments: "receipt", system: "monitor", ai: "sparkle", template: "layers", library: "image", make: "sparkle",
};
export function Tabs<K extends string>({ tabs, value, onChange }: { tabs: readonly (readonly [K, string])[]; value: K; onChange: (k: K) => void }) {
  return <div className="tabs" role="tablist">{tabs.map(([k, l]) => <button key={k} type="button" role="tab" aria-selected={value === k} onClick={() => onChange(k)}>{TAB_ICONS[k] && <Icon name={TAB_ICONS[k]} size={17} />}{l}</button>)}</div>;
}
export const Loading = ({ error, what = "this page" }: { error?: string; what?: string }) => error ? <p className="note bad" role="alert"><Icon name="alert" /> {error}</p> : <p className="muted" role="status">Loading {what}...</p>;
export function PageHead({ title, sub, icon, children }: { title: string; icon?: IconName; sub?: string; children?: ReactNode }) {
  return <div className="pagehead"><div><h1>{icon && <Icon name={icon} size={30} />}{title}</h1>{sub && <p>{sub}</p>}</div>{children && <div className="row">{children}</div>}</div>;
}
export const Figures = ({ items }: { items: [label: string, value: ReactNode, note?: ReactNode][] }) => <dl className="figures">{items.map(([l, v, n]) => <div key={l}><dt>{l}</dt><dd>{v}{n && <small>{n}</small>}</dd></div>)}</dl>;

export const Empty = ({ icon, children }: { icon: IconName; children: ReactNode }) => <div className="empty"><span className="badge"><Icon name={icon} size={34} /></span>{children}</div>;

export async function copy(text: string) { await navigator.clipboard.writeText(text); }

/* ---------- Formatting ---------- */

export const money = (minor: number, currency: string, short = false) => new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en", { style: "currency", currency, ...(short || minor % 100 === 0 ? { maximumFractionDigits: 0 } : {}) }).format(minor / 100);
export const count = (n: number) => new Intl.NumberFormat("en-IN").format(n);
export const pct = (n: number, digits = 0) => `${(n * 100).toFixed(digits)}%`;
export const date = (d: string | Date | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");
export const when = (d: string | Date | null) => {
  if (!d) return "";
  const s = (Date.now() - new Date(d).getTime()) / 1000;
  if (s < 0) return new Date(d).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return s < 604800 ? `${Math.floor(s / 86400)} d ago` : date(d);
};
