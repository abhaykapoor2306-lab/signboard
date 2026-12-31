"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "@/ui/icon";
import { FONTS, SECTIONS, THEMES, fieldsOf, newSection, themeFrom, uid, type Field as F, type FontKey, type Item, type Page, type Section, type SectionType, type SiteDoc } from "@/sites/model";
import { renderBody, renderPage, type RenderOptions } from "@/sites/render";
import { siteCss } from "@/sites/styles";
import { ApiError, Dialog, Field, Form, Loading, Tabs, api, useApi, useToast } from "@/ui/kit";
import { useWs } from "@/ui/shell";
import { FRAME_SCRIPT } from "./frame";
import { ImagePicker } from "./images";

type Loaded = { id: string; name: string; doc: SiteDoc; rev: number; live: boolean; url: string; origin: string };
type SaveState = "saved" | "saving" | "dirty" | "conflict" | "error";

export function EditorPage() {
  const { id } = useParams<{ id: string }>(), { api: base } = useWs();
  const { data, error } = useApi<Loaded>(`${base}/sites/${id}`);
  return data ? <Editor key={data.id} site={data} /> : <main className="main"><Loading error={error} what="the editor" /></main>;
}

/** Return a copy of props with the value at "key" or "key.index.sub" replaced. */
const setIn = (props: Section["props"], path: string, value: string): Section["props"] => {
  const [k, i, sub] = path.split(".");
  if (i === undefined) return { ...props, [k]: value };
  return { ...props, [k]: (props[k] as Item[]).map((it, n) => (n === Number(i) ? { ...it, [sub]: value } : it)) };
};
const getIn = (props: Section["props"], path: string) => { const [k, i, sub] = path.split("."); return (i === undefined ? props[k] : (props[k] as Item[])?.[Number(i)]?.[sub]) as string; };
const move = <T,>(list: T[], from: number, to: number) => { const out = [...list], [x] = out.splice(from, 1); out.splice(to > from ? to - 1 : to, 0, x); return out; };

function Editor({ site }: { site: Loaded }) {
  const { api: base, base: href, can, ws } = useWs(), toast = useToast();
  const [doc, setDoc] = useState(site.doc);
  const [pageId, setPageId] = useState(site.doc.pages[0].id), [sel, setSel] = useState<string | null>(null);
  const [tab, setTab] = useState<"page" | "add" | "design" | "business">("page"), [device, setDevice] = useState("100%"), [left, setLeft] = useState(false);
  const [image, setImage] = useState<{ section: string; path: string } | "logo" | null>(null), [dragging, setDragging] = useState<SectionType | null>(null);
  const [save, setSave] = useState<SaveState>("saved"), [saveError, setSaveError] = useState(""), [live, setLive] = useState(site.live), [publishing, setPublishing] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null), rev = useRef(site.rev), latest = useRef(doc), saved = useRef(doc), inFlight = useRef<Promise<void> | null>(null);
  const past = useRef<SiteDoc[]>([]), future = useRef<SiteDoc[]>([]), stamp = useRef({ key: "", at: 0 }), [, bump] = useState(0);
  const page = doc.pages.find((p) => p.id === pageId) ?? doc.pages[0], section = page.sections.find((s) => s.id === sel) ?? null;

  const options: RenderOptions = useMemo(() => ({ siteId: site.id, mode: "edit", asset: (id) => `/api/public/assets/${id}`, fontBase: "/fonts/", api: "" }), [site.id]);
  const post = useCallback((m: object) => frame.current?.contentWindow?.postMessage(m, "*"), []);
  const fonts = (d: SiteDoc) => [...new Set([d.theme.head, d.theme.body])].map((k) => `@font-face{font-family:"${FONTS[k].family}";src:url("/fonts/${FONTS[k].file}") format("woff2");font-weight:100 900}`).join("");
  const paint = useCallback((d: SiteDoc, pid: string, top = false) => { const p = d.pages.find((x) => x.id === pid) ?? d.pages[0]; post({ t: "body", html: renderBody(d, p, options), css: fonts(d) + siteCss(d.theme), top }); }, [options, post]);

  /** Every change goes through here: history, repaint and autosave. Fast edits to one field share an undo step. */
  const change = useCallback((next: SiteDoc | ((d: SiteDoc) => SiteDoc), key = "", repaint = true, pid?: string) => {
    const prev = latest.current, value = typeof next === "function" ? next(prev) : next, now = Date.now();
    if (value === prev) return;
    if (!key || key !== stamp.current.key || now - stamp.current.at > 900) { past.current = [...past.current.slice(-79), prev]; future.current = []; }
    stamp.current = { key, at: now }; latest.current = value; setDoc(value); setSave((x) => (x === "conflict" ? x : "dirty"));
    if (repaint) paint(value, pid ?? pageRef.current);
  }, [paint]);
  const pageRef = useRef(pageId); pageRef.current = page.id;

  const step = useCallback((from: typeof past, to: typeof past) => {
    const d = from.current.at(-1); if (!d) return;
    from.current = from.current.slice(0, -1); to.current = [...to.current, latest.current]; stamp.current.key = "";
    latest.current = d; setDoc(d); setSave("dirty"); paint(d, pageRef.current); bump((n) => n + 1);
  }, [paint]);
  const undo = useCallback(() => step(past, future), [step]), redo = useCallback(() => step(future, past), [step]);

  const flush = useCallback(async () => {
    if (inFlight.current) await inFlight.current;
    if (latest.current === saved.current) return;
    const sending = latest.current; setSave("saving");
    inFlight.current = (async () => {
      try {
        const r = await api<{ rev: number }>(`${base}/sites/${site.id}/doc`, "PUT", { doc: sending, rev: rev.current });
        rev.current = r.rev; saved.current = sending; setSave(latest.current === sending ? "saved" : "dirty"); setSaveError("");
      } catch (e) { setSaveError((e as Error).message); setSave((e as ApiError).code === "conflict" ? "conflict" : "error"); throw e; } finally { inFlight.current = null; }
    })();
    await inFlight.current;
  }, [base, site.id]);
  useEffect(() => { if (save !== "dirty") return; const t = setTimeout(() => void flush().catch(() => {}), 800); return () => clearTimeout(t); }, [doc, save, flush]);
  useEffect(() => { const h = (e: BeforeUnloadEvent) => { if (latest.current !== saved.current) e.preventDefault(); }; addEventListener("beforeunload", h); return () => removeEventListener("beforeunload", h); }, []);

  const onPage = useCallback((fn: (p: Page) => Page, key?: string, repaint?: boolean) => change((d) => ({ ...d, pages: d.pages.map((p) => (p.id === pageRef.current ? fn(p) : p)) }), key, repaint), [change]);
  const onSection = useCallback((id: string, fn: (s: Section) => Section, key?: string, repaint?: boolean) => onPage((p) => ({ ...p, sections: p.sections.map((s) => (s.id === id ? fn(s) : s)) }), key, repaint), [onPage]);
  const select = useCallback((id: string | null, scroll = false) => { setSel(id); post({ t: "select", id, scroll }); }, [post]);
  const add = useCallback((type: SectionType, index: number) => { const s = newSection(type); onPage((p) => ({ ...p, sections: [...p.sections.slice(0, index), s, ...p.sections.slice(index)] })); select(s.id, true); }, [onPage, select]);
  const act = useCallback((name: string, id: string) => {
    const list = latest.current.pages.find((p) => p.id === pageRef.current)!.sections, i = list.findIndex((s) => s.id === id);
    if (i < 0) return;
    if (name === "up" && i > 0) onPage((p) => ({ ...p, sections: move(p.sections, i, i - 1) }));
    if (name === "down" && i < list.length - 1) onPage((p) => ({ ...p, sections: move(p.sections, i, i + 2) }));
    if (name === "del") { onPage((p) => ({ ...p, sections: p.sections.filter((s) => s.id !== id) })); select(null); toast("Section deleted. Undo brings it back."); }
    if (name === "copy") { const c = structuredClone(list[i]); c.id = uid(); onPage((p) => ({ ...p, sections: [...p.sections.slice(0, i + 1), c, ...p.sections.slice(i + 1)] })); select(c.id, true); }
  }, [onPage, select, toast]);

  useEffect(() => {
    const h = (e: MessageEvent) => {
      if (e.source !== frame.current?.contentWindow) return;
      const m = e.data;
      if (m.t === "ready") paint(latest.current, pageRef.current);
      if (m.t === "select") setSel(m.id);
      if (m.t === "text") { const s = latest.current.pages.find((p) => p.id === pageRef.current)?.sections.find((x) => x.id === m.id); if (s && getIn(s.props, m.path) !== m.value) onSection(m.id, (x) => ({ ...x, props: setIn(x.props, m.path, String(m.value).slice(0, 6000)) }), `page:${m.id}.${m.path}`, false); }
      if (m.t === "image") setImage({ section: m.id, path: m.path });
      if (m.t === "act") act(m.act, m.id);
      if (m.t === "move") onPage((p) => ({ ...p, sections: move(p.sections, p.sections.findIndex((s) => s.id === m.id), m.index) }));
      if (m.t === "add" && m.type in SECTIONS) add(m.type, m.index);
      if (m.t === "undo") undo(); if (m.t === "redo") redo();
    };
    addEventListener("message", h); return () => removeEventListener("message", h);
  }, [act, add, onPage, onSection, paint, redo, undo]);
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z" || /INPUT|TEXTAREA/.test((e.target as HTMLElement).tagName)) return; e.preventDefault(); (e.shiftKey ? redo : undo)(); };
    addEventListener("keydown", h); return () => removeEventListener("keydown", h);
  }, [undo, redo]);

  // Built once: later changes are sent as messages, so the frame never reloads or flickers.
  const srcDoc = useMemo(() => renderPage(site.doc, site.doc.pages[0], options).replace("</body>", `<script>${FRAME_SCRIPT}</script></body>`), [site.doc, options]);
  const go = (id: string) => { setPageId(id); pageRef.current = id; setSel(null); paint(latest.current, id, true); post({ t: "select", id: null }); };

  const publish = async () => {
    setPublishing(true);
    try { await flush(); await api(`${base}/sites/${site.id}/publish`, "POST", {}); setLive(true); toast("Published. Your changes are live."); } catch (e) { toast((e as Error).message, true); } finally { setPublishing(false); }
  };
  const addPage = async (v: Record<string, string>) => {
    const slug = v.title.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || `page-${uid()}`;
    if (latest.current.pages.some((p) => p.slug === slug)) throw new Error("A page with that name already exists.");
    const p: Page = { id: uid(), slug, title: v.title, nav: true, seo: { title: `${v.title} | ${doc.business.name}`, description: "" }, sections: [{ ...newSection("text"), props: { heading: v.title, text: "" } }, newSection("callout")] };
    change((d) => ({ ...d, pages: [...d.pages, p] }), "", false); go(p.id); setNewPage(false);
  };
  const [newPage, setNewPage] = useState(false), [dragIdx, setDragIdx] = useState<number | null>(null), [overIdx, setOverIdx] = useState<number | null>(null);

  return <div className="editor">
    <header className="edtop">
      <Link className="btn quiet icon" href={`${href}/sites`} aria-label="Back to websites" onClick={() => void flush().catch(() => {})}><Icon name="left" size={20} /></Link>
      <button className="btn quiet icon onlymobile" onClick={() => setLeft(!left)} aria-label="Pages and sections"><Icon name="panel" size={20} /></button>
      <strong>{site.name}</strong>
      <span className={`small ${save === "error" || save === "conflict" ? "" : "muted"}`} role="status">{{ saved: "Saved", saving: "Saving...", dirty: "Saving...", conflict: "Not saved", error: "Not saved" }[save]}</span>
      <span className="grow" />
      <div className="row" role="group" aria-label="Preview size">{([["100%", "monitor", "Desktop"], ["820px", "tablet", "Tablet"], ["390px", "mobile", "Phone"]] as const).map(([w, icon, l]) => <button key={w} className="btn icon tiny" aria-pressed={device === w} aria-label={l} title={l} onClick={() => setDevice(w)}><Icon name={icon} size={18} /></button>)}</div>
      <button className="btn quiet icon tiny" onClick={undo} disabled={!past.current.length} aria-label="Undo" title="Undo"><Icon name="undo" size={18} /></button>
      <button className="btn quiet icon tiny" onClick={redo} disabled={!future.current.length} aria-label="Redo" title="Redo"><Icon name="redo" size={18} /></button>
      <button className="btn" onClick={async () => { const w = open("about:blank"); await flush().catch(() => {}); if (w) w.location.href = `/api${base}/sites/${site.id}/preview?page=${page.slug}`; }}><Icon name="eye" size={17} /> Preview</button>
      <Link className="btn" href={`${href}/sites/${site.id}/manage`}><Icon name="settings" /> Manage</Link>
      {can("site.publish") && <button className="btn primary" onClick={publish} disabled={publishing}><Icon name="publish" />{publishing ? "Publishing..." : live ? "Publish changes" : "Publish"}</button>}
    </header>
    <div className="edbody">
      <aside className={`edpane left ${left ? "open" : ""}`}>
        <Tabs tabs={[["page", "Pages"], ["add", "Add"], ["design", "Design"], ["business", "Details"]] as const} value={tab} onChange={setTab} />
        {tab === "page" && <div className="stack">
          <ul className="outline">{doc.pages.map((p) => <li key={p.id} className={p.id === page.id ? "on" : ""}><button onClick={() => go(p.id)}>{p.title}</button></li>)}</ul>
          <button className="btn tiny" onClick={() => setNewPage(true)}><Icon name="plus" size={16} /> Add a page</button>
          <h3>Sections on {page.title}</h3>
          <ul className="outline">{page.sections.map((s, i) => <li key={s.id} draggable className={`${s.id === sel ? "on" : ""} ${overIdx === i && dragIdx !== null ? "drop" : ""}`}
            onDragStart={(e) => { setDragIdx(i); e.dataTransfer.effectAllowed = "move"; }} onDragOver={(e) => { e.preventDefault(); setOverIdx(i); }} onDragEnd={() => { setDragIdx(null); setOverIdx(null); }}
            onDrop={(e) => { e.preventDefault(); if (dragIdx !== null) onPage((p) => ({ ...p, sections: move(p.sections, dragIdx, i) })); setDragIdx(null); setOverIdx(null); }}>
            <span className="grip"><Icon name="grip" size={16} /></span><button onClick={() => select(s.id, true)}><Icon name={s.type} size={17} /> {(typeof s.props.heading === "string" && s.props.heading) || SECTIONS[s.type].label}</button>
            {s.id === sel && <><button className="btn quiet icon tiny" onClick={() => act("up", s.id)} aria-label="Move up"><Icon name="up" size={15} /></button><button className="btn quiet icon tiny" onClick={() => act("down", s.id)} aria-label="Move down"><Icon name="down" size={15} /></button></>}
          </li>)}</ul>
          {!page.sections.length && <p className="muted">This page is empty. Add a section to begin.</p>}
        </div>}
        {tab === "add" && <div className="palette"><p className="muted small">Drag a section onto the page, or select it to add it {sel ? "below the current one" : "at the end"}.</p>
          {(Object.keys(SECTIONS) as SectionType[]).map((k) => <button key={k} draggable onDragStart={(e) => { e.dataTransfer.setData("text/plain", k); e.dataTransfer.effectAllowed = "copy"; setTimeout(() => setDragging(k)); }} onDragEnd={() => { setDragging(null); post({ t: "leave" }); }}
            onClick={() => add(k, sel ? page.sections.findIndex((s) => s.id === sel) + 1 : page.sections.length)}><Icon name={k} size={30} /><span><strong>{SECTIONS[k].label}</strong><br /><span className="muted small">{SECTIONS[k].about}</span></span></button>)}</div>}
        {tab === "design" && <Design doc={doc} change={change} />}
        {tab === "business" && <div className="form">
          {(["name", "tagline", "phone", "whatsapp", "email", "address", "hours"] as const).map((k) => <Field key={k} label={{ name: "Business name", tagline: "One-line description", phone: "Phone", whatsapp: "WhatsApp number", email: "Email", address: "Address", hours: "Opening hours" }[k]}><input value={doc.business[k]} maxLength={300} onChange={(e) => change((d) => ({ ...d, business: { ...d.business, [k]: e.target.value } }), `b.${k}`)} /></Field>)}
          <div><span className="label">Logo</span><div className="row" style={{ marginTop: ".3rem" }}>{doc.logo && <img src={`/api/public/assets/${doc.logo}`} alt="Logo" height={40} />}<button className="btn tiny" onClick={() => setImage("logo")}>{doc.logo ? "Change logo" : "Add a logo"}</button></div></div>
        </div>}
      </aside>
      <div className="stage">
        {(save === "conflict" || save === "error") && <p className="note bad" style={{ position: "absolute", top: 20, zIndex: 5, maxWidth: 480 }} role="alert">{saveError} {save === "conflict" ? <button className="linkish" onClick={() => { saved.current = latest.current; location.reload(); }}>Reload</button> : <button className="linkish" onClick={() => void flush().catch(() => {})}>Try again</button>}</p>}
        <iframe ref={frame} title="Page being edited" sandbox="allow-scripts" srcDoc={srcDoc} style={{ maxWidth: device }} />
        {dragging && <div className="catch" onDragOver={(e) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; post({ t: "over", y: e.clientY - frame.current!.getBoundingClientRect().top }); }} onDragLeave={() => post({ t: "leave" })} onDrop={(e) => { e.preventDefault(); post({ t: "drop", type: dragging }); setDragging(null); }} />}
      </div>
      {(section || page) && <aside className="edpane right" key={sel ?? page.id} hidden={!section && typeof innerWidth !== "undefined" && innerWidth < 1080}>
        {section ? <Inspector section={section} change={(fn, key) => onSection(section.id, fn, key)} pickImage={(path) => setImage({ section: section.id, path })} remove={() => act("del", section.id)} close={() => select(null)} base={base} context={`${doc.business.name}, ${page.title} page, ${SECTIONS[section.type].label} section`} pages={doc.pages} />
          : <PageSettings page={page} only={doc.pages.length === 1} change={(fn, key) => onPage(fn, key)} remove={() => { const rest = doc.pages.filter((p) => p.id !== page.id); change((d) => ({ ...d, pages: d.pages.filter((p) => p.id !== page.id) }), "", false); go(rest[0].id); }} />}
      </aside>}
    </div>
    <Dialog open={newPage} onClose={() => setNewPage(false)} title="Add a page"><Form submit="Add page" onSubmit={addPage}><Field label="Page name"><input name="title" required maxLength={60} /></Field></Form></Dialog>
    <ImagePicker base={base} open={!!image} onClose={() => setImage(null)} current={image === "logo" ? doc.logo : image ? "x" : undefined} hint={`A photograph for ${doc.business.name}, ${ws.profile.industry || doc.business.tagline}`}
      onPick={(id) => { if (image === "logo") change((d) => ({ ...d, logo: id })); else if (image) onSection(image.section, (s) => ({ ...s, props: setIn(s.props, image.path, id) })); }} />
  </div>;
}

/* ---------- Panels ---------- */

type SectionChange = (fn: (s: Section) => Section, key?: string) => void;

function Inspector({ section: s, change, pickImage, remove, close, base, context, pages }: { section: Section; change: SectionChange; pickImage: (path: string) => void; remove: () => void; close: () => void; base: string; context: string; pages: Page[] }) {
  const def = SECTIONS[s.type], variants = Object.entries(def.variants) as [string, string][];
  const set = (path: string, v: string) => change((x) => ({ ...x, props: setIn(x.props, path, v) }), `${s.id}.${path}`);
  const input = (f: Exclude<F, { type: "list" }>, path: string) => <Control key={path} f={f} value={getIn(s.props, path) ?? ""} set={(v) => set(path, v)} pick={() => pickImage(path)} base={base} context={context} pages={pages} />;
  const items = (key: string, fn: (l: Item[]) => Item[]) => change((x) => ({ ...x, props: { ...x.props, [key]: fn(x.props[key] as Item[]) } }));
  return <div className="form">
    <div className="row between"><h2><Icon name={s.type} size={24} /> {def.label}</h2><button className="btn quiet tiny" onClick={close}>Page settings</button></div>
    <div className="two">{variants.length > 1 && <Field label="Layout"><select value={s.variant} onChange={(e) => change((x) => ({ ...x, variant: e.target.value }))}>{variants.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
      <Field label="Background"><select value={s.tone} onChange={(e) => change((x) => ({ ...x, tone: e.target.value as Section["tone"] }))}><option value="plain">Plain</option><option value="tint">Tinted</option><option value="dark">Solid colour</option></select></Field></div>
    {fieldsOf(s.type).map((f) => f.type !== "list" ? input(f, f.key) : <div key={f.key} className="stack" style={{ gap: ".6rem" }}><span className="label">{f.label}</span>
      {((s.props[f.key] as Item[]) ?? []).map((it, i, all) => <details key={it.id} className="itembox"><summary>{it.title || `${f.item} ${i + 1}`}</summary><div className="form">{f.fields.map((x) => input(x, `${f.key}.${i}.${x.key}`))}
        <div className="row"><button className="btn icon tiny" disabled={i === 0} aria-label="Move up" onClick={() => items(f.key, (l) => move(l, i, i - 1))}><Icon name="up" size={15} /></button><button className="btn icon tiny" disabled={i === all.length - 1} aria-label="Move down" onClick={() => items(f.key, (l) => move(l, i, i + 2))}><Icon name="down" size={15} /></button><button className="btn danger tiny" onClick={() => items(f.key, (l) => l.filter((x) => x.id !== it.id))}>Remove</button></div></div></details>)}
      <button className="btn tiny" onClick={() => items(f.key, (l) => [...(l ?? []), { id: uid(), ...Object.fromEntries(f.fields.map((x) => [x.key, x.key === "title" ? `New ${f.item}` : ""])) } as Item])}><Icon name="plus" size={16} /> Add {/^[aeiou]/.test(f.item) ? "an" : "a"} {f.item}</button></div>)}
    <button className="btn danger" onClick={remove}><Icon name="trash" size={16} /> Delete section</button>
  </div>;
}

function Control({ f, value, set, pick, base, context, pages }: { f: Exclude<F, { type: "list" }>; value: string; set: (v: string) => void; pick: () => void; base: string; context: string; pages: Page[] }) {
  const [ai, setAi] = useState(false);
  if (f.type === "image") return <div><span className="label">{f.label}</span><div className="row" style={{ marginTop: ".3rem" }}>{value && <img src={`/api/public/assets/${value}`} alt="" width={64} height={48} style={{ objectFit: "cover", borderRadius: 4 }} />}<button className="btn tiny" onClick={pick}>{value ? "Change image" : "Choose an image"}</button></div></div>;
  if (f.type === "link") { const known = value === "" || value === "#contact" || value.startsWith("page:"); return <div className="stack" style={{ gap: ".4rem" }}><Field label={f.label}><select value={known ? value : "url"} onChange={(e) => set(e.target.value === "url" ? "https://" : e.target.value)}><option value="">No link</option><option value="#contact">Enquiry form</option>{pages.map((p) => <option key={p.id} value={`page:${p.slug}`}>{p.title} page</option>)}<option value="url">Web address, phone or email</option></select></Field>{!known && <input className="input" aria-label={`${f.label} address`} value={value} onChange={(e) => set(e.target.value)} placeholder="https://, tel: or mailto:" />}</div>; }
  return <div><Field label={f.label} hint={f.hint}>{f.type === "long" ? <textarea value={value} onChange={(e) => set(e.target.value)} maxLength={6000} rows={4} /> : <input value={value} onChange={(e) => set(e.target.value)} maxLength={400} />}</Field>
    {f.type === "long" && value && <button className="btn quiet tiny" onClick={() => setAi(true)}><Icon name="sparkle" size={15} /> Rewrite with AI</button>}
    <Dialog open={ai} onClose={() => setAi(false)} title="Rewrite with AI"><p className="muted">{value.slice(0, 300)}</p><Form submit="Rewrite" onSubmit={async (v) => { const r = await api(`${base}/ai/rewrite`, "POST", { text: value, instruction: v.instruction, context }); set(r.text); setAi(false); }}><Field label="What should change?" hint="Uses 2 credits. Undo brings the old text back."><input name="instruction" list="rewrites" required maxLength={300} defaultValue="Make it shorter" /></Field><datalist id="rewrites">{["Make it shorter", "Make it warmer", "Make it more formal", "Fix grammar and spelling", "Translate to Hindi"].map((x) => <option key={x} value={x} />)}</datalist></Form></Dialog></div>;
}

function PageSettings({ page, only, change, remove }: { page: Page; only: boolean; change: (fn: (p: Page) => Page, key?: string) => void; remove: () => void }) {
  const [slug, setSlug] = useState(page.slug), home = page.slug === "";
  const seo = (k: "title" | "description", v: string) => change((p) => ({ ...p, seo: { ...p.seo, [k]: v } }), `seo.${k}`);
  return <div className="form"><h2>{page.title} page</h2>
    <Field label="Page name"><input value={page.title} maxLength={80} onChange={(e) => e.target.value && change((p) => ({ ...p, title: e.target.value }), "p.title")} /></Field>
    {!home && <Field label="Address" hint={`/${slug}/`}><input value={slug} maxLength={60} onChange={(e) => { const v = e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-"); setSlug(v); if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(v)) change((p) => ({ ...p, slug: v }), "p.slug"); }} /></Field>}
    {!home && <label className="check"><input type="checkbox" checked={page.nav} onChange={(e) => change((p) => ({ ...p, nav: e.target.checked }))} /> Show in the menu</label>}
    <h3>How it looks in search results</h3>
    <Field label="Title" hint={`${page.seo.title.length} of 60 characters`}><input value={page.seo.title} maxLength={200} onChange={(e) => seo("title", e.target.value)} /></Field>
    <Field label="Description" hint={`${page.seo.description.length} of 160 characters`}><textarea value={page.seo.description} maxLength={400} onChange={(e) => seo("description", e.target.value)} /></Field>
    <p className="muted small">Select anything on the page to edit it.</p>
    {!home && !only && <button className="btn danger" onClick={remove}><Icon name="trash" size={16} /> Delete page</button>}
  </div>;
}

function Design({ doc, change }: { doc: SiteDoc; change: (fn: (d: SiteDoc) => SiteDoc, key?: string) => void }) {
  const t = doc.theme, set = (v: Partial<SiteDoc["theme"]>, key = "") => change((d) => ({ ...d, theme: { ...d.theme, ...v } }), key);
  return <div className="form">
    <div className="swatches">{Object.entries(THEMES).map(([k, x]) => <button key={k} aria-pressed={t.preset === k} style={{ background: x.bg, color: x.text }} onClick={() => set(themeFrom(k))}><i style={{ background: `linear-gradient(90deg, ${x.primary} 70%, ${x.accent} 70%)` }} />{x.label}</button>)}</div>
    <div className="two">{(["primary", "accent", "bg", "text"] as const).map((k) => <Field key={k} label={{ primary: "Main", accent: "Accent", bg: "Background", text: "Text" }[k]}><input type="color" value={t[k]} onChange={(e) => set({ [k]: e.target.value }, `t.${k}`)} /></Field>)}</div>
    {(["head", "body"] as const).map((k) => <Field key={k} label={k === "head" ? "Heading font" : "Text font"}><select value={t[k]} onChange={(e) => set({ [k]: e.target.value as FontKey })}>{Object.entries(FONTS).map(([f, x]) => <option key={f} value={f}>{x.label}</option>)}</select></Field>)}
    <Field label="Rounded corners"><input type="range" min={0} max={32} value={t.radius} onChange={(e) => set({ radius: Number(e.target.value) }, "t.radius")} /></Field>
    <Field label="Placeholder artwork"><select value={t.art} onChange={(e) => set({ art: e.target.value as SiteDoc["theme"]["art"] })}>{["arches", "waves", "blocks", "rings", "leaves"].map((a) => <option key={a} value={a}>{a[0].toUpperCase() + a.slice(1)}</option>)}</select></Field>
    <p className="muted small">Button and link text is adjusted automatically so it stays readable on any colour.</p>
  </div>;
}
