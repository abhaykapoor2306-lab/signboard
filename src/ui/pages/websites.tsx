"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { inkOn } from "@/sites/color";
import type { Theme } from "@/sites/model";
import { Icon, type IconName } from "@/ui/icon";
import { Empty, Confirm, Dialog, Field, Form, Loading, PageHead, Tabs, api, copy, date, useAction, useApi, useToast, when } from "@/ui/kit";
import { useWs } from "@/ui/shell";

type SiteRow = { id: string; name: string; subdomain: string; url: string; visit: string; live: boolean; hasDraftChanges: boolean; updatedAt: string; theme: Theme; pages: number };
type SitesData = { sites: SiteRow[]; templates: { key: string; label: string; theme: string }[]; themes: (Theme & { label: string })[] };

export function Websites() {
  const { api: base, base: href, can } = useWs();
  const { data, error } = useApi<SitesData>(`${base}/sites`);
  const [open, setOpen] = useState(false);
  if (!data) return <Loading error={error} what="websites" />;
  return <><PageHead icon="website" title="Websites">{can("site.write") && <button className="btn primary" onClick={() => setOpen(true)}><Icon name="plus" />New website</button>}</PageHead>
    {data.sites.length ? <div className="signs">{data.sites.map((s) => <article key={s.id}>
      <Link className="plate" href={`${href}/sites/${s.id}${can("site.write") ? "" : "/manage"}`} style={{ "--plate": s.theme.primary, "--plate-ink": inkOn(s.theme.primary) } as React.CSSProperties}><b>{s.name}</b><span>{s.pages} pages</span></Link>
      <div className="meta"><span className={`tag ${s.live ? "good" : ""}`}>{s.live ? (s.hasDraftChanges ? "Live, with unpublished changes" : "Live") : "Draft"}</span><span className="row" style={{ gap: ".9rem" }}>{s.live && <a href={s.visit} target="_blank" rel="noreferrer">Visit</a>}<Link href={`${href}/sites/${s.id}/manage`}>Manage</Link></span></div>
      <p className="muted small">Edited {when(s.updatedAt)}</p></article>)}</div>
      : <Empty icon="website"><h2>Put up your first sign</h2><p>Describe the business in a sentence or two. You get a complete website to edit, usually within a minute or two.</p>{can("site.write") && <button className="btn primary" onClick={() => setOpen(true)}><Icon name="plus" />New website</button>}</Empty>}
    <Dialog open={open} onClose={() => setOpen(false)} title="New website" wide><NewSite data={data} /></Dialog></>;
}

const TRADE_ICONS: Record<string, IconName> = { restaurant: "restaurant", bakery: "bakery", clinic: "clinic", salon: "salon", fitness: "fitness", property: "property", education: "education", professional: "professional", home: "tools", retail: "retail", startup: "startup", agency: "agency", travel: "travel" };

export function NewSite({ data }: { data?: SitesData }) {
  const { api: base, base: href, ws } = useWs(), router = useRouter();
  const [mode, setMode] = useState<"ai" | "template">("ai"), [prompt, setPrompt] = useState("");
  useEffect(() => { try { const p = sessionStorage.getItem("prompt"); if (p) { setPrompt(p); sessionStorage.removeItem("prompt"); } } catch { /* private mode */ } }, []);
  const go = async (v: Record<string, string>) => {
    const body = Object.fromEntries(Object.entries(v).filter(([, x]) => x));
    const r = await api(mode === "ai" ? `${base}/sites/generate` : `${base}/sites`, "POST", body);
    router.push(`${href}/sites/${r.id}`);
  };
  return <><Tabs tabs={[["ai", "Describe it"], ["template", "Start from a template"]] as const} value={mode} onChange={setMode} />
    <Form key={mode} submit={mode === "ai" ? "Build website" : "Create website"} onSubmit={go}>
      {mode === "template" && data && <fieldset className="trades"><legend className="label">Trade</legend>{data.templates.map((t) => <label key={t.key}><input type="radio" name="industry" value={t.key} required /><Icon name={TRADE_ICONS[t.key] ?? "home"} size={28} /><span>{t.label}</span></label>)}</fieldset>}
      {mode === "ai" && <Field label="What is the business, and what should the website do?" hint="Mention services, style, pages you want, and anything a customer should know. Uses 50 credits."><textarea name="prompt" required minLength={10} maxLength={4000} rows={5} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="A family dental clinic called Bright Smile in Pune. Calm and modern. We do implants, braces and children's dentistry, and most patients book on WhatsApp." /></Field>}
      <div className="two"><Field label="Business name"><input name="name" defaultValue={mode === "template" ? ws.name : ""} required={mode === "template"} maxLength={80} placeholder={mode === "ai" ? "If it is not in the description" : ""} /></Field><Field label="City"><input name="city" defaultValue={mode === "template" ? ws.profile.city : ""} maxLength={80} /></Field></div>
      <div className="two"><Field label="Phone"><input name="phone" defaultValue={ws.profile.phone} maxLength={30} placeholder="+91" /></Field><Field label="Email"><input name="email" type="email" defaultValue={ws.profile.email} maxLength={200} /></Field></div>
      <div className="two">{data && <>{mode === "ai" && <Field label="Trade"><select name="industry" defaultValue=""><option value="">Work it out from the description</option>{data.templates.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select></Field>}
        <Field label="Look"><select name="theme" defaultValue=""><option value="">Choose for me</option>{data.themes.map((t) => <option key={t.preset} value={t.preset}>{t.label}</option>)}</select></Field></>}</div>
    </Form></>;
}

/* ---------- Manage one website ---------- */

type Full = SiteRow & { origin: string; settings: { index?: boolean; robotsExtra?: string; notifyEmail?: string } };

export function ManageSite() {
  const { id } = useParams<{ id: string }>(), { api: base, base: href, can } = useWs(), router = useRouter();
  const path = `${base}/sites/${id}`;
  const { data: s, error, reload } = useApi<Full>(path);
  const [tab, setTab] = useState<"publish" | "domains" | "history" | "settings">("publish"), { busy, run } = useAction();
  if (!s) return <Loading error={error} what="the website" />;
  return <><PageHead title={s.name} sub={s.live ? `Live at ${s.origin}` : "Not published yet"}>
    {s.live && <a className="btn" href={s.visit} target="_blank" rel="noreferrer"><Icon name="open" />Visit</a>}{can("site.write") && <Link className="btn" href={`${href}/sites/${id}`}><Icon name="edit" />Open editor</Link>}
    {can("site.publish") && <button className="btn primary" disabled={!!busy} onClick={() => run("publish", async () => { await api(`${path}/publish`, "POST", {}); await reload(); }, "Published. Your changes are live.")}><Icon name="publish" />{busy === "publish" ? "Publishing..." : s.live ? "Publish changes" : "Publish"}</button>}</PageHead>
    <Tabs tabs={[["publish", "Hosting"], ["domains", "Domains"], ["history", "Versions"], ["settings", "Settings"]] as const} value={tab} onChange={setTab} />
    {tab === "publish" && <Hosting path={path} site={s} reload={reload} />}{tab === "domains" && <Domains path={path} />}{tab === "history" && <History path={path} />}
    {tab === "settings" && <div className="grid2"><section className="panel"><h2>Website settings</h2><Form submit="Save settings" onSubmit={async (v) => { await api(path, "PATCH", { name: v.name, ...(v.subdomain !== s.subdomain ? { subdomain: v.subdomain } : {}), settings: { index: v.index === "on", notifyEmail: v.notifyEmail, robotsExtra: v.robotsExtra } }); await reload(); }}>
      <Field label="Name"><input name="name" defaultValue={s.name} required maxLength={80} /></Field><Field label="Platform address" hint={s.url}><input name="subdomain" defaultValue={s.subdomain} required /></Field>
      <Field label="Email new enquiries to"><input name="notifyEmail" type="email" defaultValue={s.settings.notifyEmail} /></Field><label className="check"><input type="checkbox" name="index" defaultChecked={s.settings.index !== false} /> Let search engines list this website</label>
      <Field label="Extra robots.txt rules" hint="One per line, for example Disallow: /private/"><textarea name="robotsExtra" defaultValue={s.settings.robotsExtra} /></Field></Form></section>
      {can("site.publish") && <section className="panel"><h2>Delete this website</h2><p style={{ marginBottom: "1rem" }}>Removes the website, its versions and its domains. Leads are kept.</p><Confirm label="Delete website" title={`Delete ${s.name}?`} body="The website goes offline at once and cannot be recovered. Export a copy first if you may need it." action="Delete website" onConfirm={async () => { await api(path, "DELETE"); router.push(`${href}/sites`); }} /></section>}</div>}
  </>;
}

function Hosting({ path, site, reload }: { path: string; site: Full; reload: () => Promise<void> }) {
  const { api: base, can, base: href } = useWs(), hist = useApi(`${path}/history`), links = useApi(`${base}/integrations`), { busy, run } = useAction();
  const TARGET: Record<string, string> = { platform: "Here", vercel: "Vercel", netlify: "Netlify" };
  return <div className="stack"><div className="grid2">
    <section className="panel"><h2>Publish elsewhere</h2><p>Send a copy to your own hosting account. Its enquiry form still files leads here.</p><div className="row" style={{ marginTop: "1rem" }}>{["vercel", "netlify"].map((t) => { const on = links.data?.providers.find((p: any) => p.key === t)?.connection; return on ? <button key={t} className="btn" disabled={!!busy || !can("site.publish")} onClick={() => run(t, async () => { await api(`${path}/publish`, "POST", { target: t }); await hist.reload(); }, `Published to ${TARGET[t]}`)}>{busy === t ? "Publishing..." : `Publish to ${TARGET[t]}`}</button> : <Link key={t} className="btn" href={`${href}/settings?tab=connections`}>Connect {TARGET[t]}</Link>; })}</div></section>
    <section className="panel"><h2>Take a copy</h2><p>A zip with every page, image and font. It runs on any web host.</p><div className="row" style={{ marginTop: "1rem" }}>{can("site.publish") && <a className="btn" href={`/api${path}/export`}><Icon name="download" />Download website</a>}{site.live && can("site.publish") && <Confirm className="btn danger" label="Take offline" title="Take this website offline?" body="Visitors will see a short message instead. You can publish again at any time." action="Take offline" onConfirm={async () => { await api(`${path}/unpublish`, "POST"); await reload(); }} />}</div></section></div>
    <section className="panel"><h2>Deployments</h2>{hist.data?.deployments.length ? <div className="tablewrap"><table><thead><tr><th>When</th><th>Where</th><th>Status</th><th>Address</th><th className="num">Time taken</th></tr></thead><tbody>{hist.data.deployments.map((d: any) => <tr key={d.id}><td>{when(d.createdAt)}</td><td>{TARGET[d.target]}</td><td><span className={`tag ${d.status === "live" ? "good" : d.status === "failed" ? "bad" : ""}`}>{{ live: "Live", failed: "Failed", building: "Building", superseded: "Replaced" }[d.status as string]}</span>{d.error && <p className="small">{d.error}</p>}</td><td>{d.url && <a href={d.url} target="_blank" rel="noreferrer">{d.url}</a>}</td><td className="num">{d.durationMs ? `${(d.durationMs / 1000).toFixed(1)} s` : ""}</td></tr>)}</tbody></table></div> : <p className="muted">Nothing published yet.</p>}</section></div>;
}

function Domains({ path }: { path: string }) {
  const { data, reload, error } = useApi(`${path}/domains`), { can } = useWs(), { busy, run } = useAction(), toast = useToast();
  if (!data) return <Loading error={error} what="domains" />;
  return <div className="stack">{can("domain.manage") && <section className="panel" style={{ maxWidth: 640 }}><h2>Connect your own domain</h2><Form submit="Add domain" onSubmit={async (v, f) => { await api(`${path}/domains`, "POST", v); f.reset(); await reload(); }}><Field label="Domain"><input name="host" required placeholder="www.yourbusiness.com" /></Field></Form></section>}
    {data.domains.map((d: any) => <section key={d.id} className="panel"><div className="row between"><h2 style={{ margin: 0 }}>{d.host}</h2><span className={`tag ${d.status === "verified" ? "good" : "warn"}`}>{d.status === "verified" ? "Connected" : "Waiting for DNS"}</span></div>
      <p style={{ margin: ".6rem 0" }}>{d.note ?? "Add these records where you bought the domain, then check again."}</p>
      <div className="tablewrap"><table><thead><tr><th>Type</th><th>Name</th><th>Value</th><th /></tr></thead><tbody>{d.records.map((r: any) => <tr key={r.type}><td>{r.type}</td><td>{r.name}</td><td style={{ wordBreak: "break-all" }}>{r.value}<p className="muted small">{r.why}</p></td><td><button className="btn tiny" onClick={async () => { await copy(r.value); toast("Copied"); }}><Icon name="copy" />Copy value</button></td></tr>)}</tbody></table></div>
      {can("domain.manage") && <div className="row" style={{ marginTop: ".9rem" }}>{d.status !== "verified" && <button className="btn primary" disabled={!!busy} onClick={() => run(d.id, async () => { await api(`${path}/domains/${d.id}/verify`, "POST"); await reload(); })}>{busy === d.id ? "Checking..." : "Check DNS"}</button>}<Confirm label="Remove" title={`Remove ${d.host}?`} body="Visitors to this domain will stop seeing the website." action="Remove domain" onConfirm={async () => { await api(`${path}/domains/${d.id}`, "DELETE"); await reload(); }} /></div>}</section>)}</div>;
}

function History({ path }: { path: string }) {
  const { data, error, reload } = useApi(`${path}/history`), { can } = useWs();
  if (!data) return <Loading error={error} what="versions" />;
  return <section className="panel"><h2>Versions</h2><p className="muted" style={{ marginBottom: ".6rem" }}>One is kept each time you publish, plus a nightly backup when something changed.</p>
    {can("site.write") && <Form className="row" submit="Save a version now" onSubmit={async (v, f) => { await api(`${path}/versions`, "POST", v); f.reset(); await reload(); }}><input className="input" style={{ width: 260 }} name="label" required maxLength={80} aria-label="Version name" placeholder="Name this version" /></Form>}
    <ul className="list" style={{ marginTop: ".6rem" }}>{data.versions.map((v: any) => <li key={v.id} className="row between"><div><strong>{v.label}</strong><p className="muted small">{date(v.createdAt)}, {new Date(v.createdAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}{v.by && ` by ${v.by}`}</p></div>{can("site.publish") && <Confirm className="btn tiny" label="Restore" title="Restore this version?" body="It becomes your draft. The current draft is saved first, and the live website does not change until you publish." action="Restore version" onConfirm={async () => { await api(`${path}/versions/${v.id}/restore`, "POST"); await reload(); }} />}</li>)}</ul></section>;
}
