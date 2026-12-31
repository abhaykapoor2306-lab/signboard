"use client";
import { useEffect, useState } from "react";
import { Bars, Trend } from "@/ui/charts";
import { Icon } from "@/ui/icon";
import { Dialog, Field, Figures, Form, Loading, PageHead, Tabs, api, count, date, money, pct, useApi, useToast, when } from "@/ui/kit";

const usd = (n: number | null) => (n === null ? "None yet" : money(Math.round(n * 100), "USD"));

export default function Admin() {
  const me = useApi("/me"), [tab, setTab] = useState<"metrics" | "workspaces" | "people" | "payments" | "system">("metrics"), role = me.data?.user?.platformRole;
  if (!me.data) return <main className="main"><Loading error={me.error} /></main>;
  if (!role) return <main className="main"><PageHead title="Page not found" /><a href="/workspaces">Go to your workspaces</a></main>;
  const sup = role === "super_admin";
  return <main className="main" style={{ margin: "0 auto" }}><PageHead icon="shield" title="Platform admin" sub={sup ? "Super administrator" : "Operations administrator"}><a className="btn" href="/workspaces"><Icon name="clients" />Your workspaces</a></PageHead>
    <Tabs tabs={[["metrics", "Metrics"], ["workspaces", "Workspaces"], ["people", "People"], ["payments", "Payments"], ["system", "System"]] as const} value={tab} onChange={setTab} />
    {tab === "metrics" && <Metrics />}{tab === "workspaces" && <Workspaces sup={sup} />}{tab === "people" && <People sup={sup} />}{tab === "payments" && <Payments sup={sup} />}{tab === "system" && <System sup={sup} />}</main>;
}

function Metrics() {
  const [days, setDays] = useState(30), { data: m, error } = useApi(`/admin/metrics?days=${days}`);
  if (!m) return <Loading error={error} what="metrics" />;
  const rate = (x: { ok: number; total: number }) => (x.total ? pct(x.ok / x.total, 1) : "None yet"), secs = (v: number | null) => (v === null ? "None yet" : `${(v / 1000).toFixed(1)} s`);
  return <><div className="row" style={{ marginBottom: "1.2rem" }}><select className="input" style={{ width: 170 }} aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></select></div>
    <div className="stack"><section className="panel"><h2>Revenue</h2><Figures items={[["Monthly revenue", usd(m.monthlyRevenueUsd), "net credit sales, per 30 days"], ["Paying workspaces", count(m.payingWorkspaces)], ["Revenue per paying workspace", usd(m.revenuePerWorkspaceUsd)], ["Gross margin", m.grossMargin === null ? "None yet" : pct(m.grossMargin), `${usd(m.providerCostUsd)} AI and data costs`], ["Customers kept", m.retention.earlier ? pct(m.retention.kept / m.retention.earlier) : "Needs two periods", m.retention.earlier ? `${m.retention.kept} of ${m.retention.earlier} from the period before` : undefined]]} /><p className="muted small">Credits are prepaid, so monthly revenue is what customers bought, not a contracted subscription. Other currencies are converted at fixed reporting rates.</p></section>
      <section className="panel"><h2>Product</h2><Figures items={[["Websites generated", rate(m.generation), `${m.generation.ok} of ${m.generation.total} succeeded`], ["Time to generate", secs(m.generation.p50), `95% within ${secs(m.generation.p95)}`], ["Publishing", rate(m.publishing), `${m.publishing.ok} of ${m.publishing.total} succeeded`], ["Leads captured", count(m.leads)], ["Credits used", count(m.credits)]]} /></section>
      <section className="panel"><h2>Customers</h2><Figures items={[["People", count(m.users)], ["Workspaces", count(m.workspaces)], ["Live websites", count(m.liveSites)], ["Agencies", count(m.agencies)], ["Agency clients", count(m.agencyClients), `${m.newAgencyClients} new in this period`]]} /></section>
      <div className="grid2"><section className="panel"><h2>Credits used each day</h2><Trend label="Credits used" data={m.creditsByDay.map((d: any) => ({ x: d.day, y: d.n }))} /></section><section className="panel"><h2>Credits by feature</h2><Bars data={m.byFeature.map((f: any) => ({ label: f.label ?? f.feature, value: f.credits }))} /></section></div></div></>;
}

function useSearch(path: string, key: string) {
  const [q, setQ] = useState(""), [t, setT] = useState(""); useEffect(() => { const x = setTimeout(() => setT(q), 250); return () => clearTimeout(x); }, [q]);
  const r = useApi(`${path}?q=${encodeURIComponent(t)}`);
  return { list: r.data?.[key] as any[] | undefined, error: r.error, reload: r.reload, box: <input className="input" type="search" style={{ width: 280, marginBottom: "1rem" }} placeholder="Search" aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} /> };
}
const Status = ({ s }: { s: string }) => <span className={`tag ${s === "active" ? "good" : s === "deleted" ? "" : "bad"}`}>{s[0].toUpperCase() + s.slice(1)}</span>;

function Suspend({ item, path, reload }: { item: any; path: string; reload: () => Promise<void> }) {
  const [open, setOpen] = useState(false), next = item.status === "active" ? "suspended" : "active", verb = next === "active" ? "Reactivate" : "Suspend";
  if (!["active", "suspended"].includes(item.status)) return null;
  return <><button className={`btn tiny ${next === "suspended" ? "danger" : ""}`} onClick={() => setOpen(true)}>{verb}</button><Dialog open={open} onClose={() => setOpen(false)} title={`${verb} ${item.name}?`}><Form submit={verb} onSubmit={async (v) => { await api(path, "PATCH", { status: next, reason: v.reason }); setOpen(false); await reload(); }}><p>{next === "active" ? "Access returns straight away." : "Access stops straight away. For a workspace, its published websites go offline."}</p><Field label="Reason" hint="Kept in the activity log"><input name="reason" required maxLength={300} /></Field></Form></Dialog></>;
}
function Workspaces({ sup }: { sup: boolean }) {
  const { list, error, reload, box } = useSearch("/admin/workspaces", "workspaces"), [credit, setCredit] = useState<any | null>(null), toast = useToast();
  return <>{box}{!list ? <Loading error={error} what="workspaces" /> : <section className="panel tablewrap"><table><thead><tr><th>Name</th><th>Owner</th><th>Type</th><th className="num">Websites</th><th className="num">Credits</th><th>Status</th><th>Created</th><th /></tr></thead><tbody>{list.map((w) => <tr key={w.id}><td>{w.name}</td><td>{w.owner ?? (w.parent && `Client of ${w.parent}`)}</td><td>{w.type === "agency" ? "Agency" : w.parent ? "Client" : "Business"}</td><td className="num">{w.sites}</td><td className="num">{count(w.balance)}</td><td><Status s={w.status} /></td><td>{date(w.createdAt)}</td><td><div className="row" style={{ flexWrap: "nowrap" }}>{sup && <button className="btn tiny" onClick={() => setCredit(w)}>Adjust credits</button>}<Suspend item={w} path={`/admin/workspaces/${w.id}`} reload={reload} /></div></td></tr>)}</tbody></table></section>}
    <Dialog open={!!credit} onClose={() => setCredit(null)} title={`Adjust credits for ${credit?.name}`}><Form submit="Adjust credits" onSubmit={async (v) => { await api(`/admin/workspaces/${credit.id}/credits`, "POST", { credits: Number(v.credits), note: v.note }); setCredit(null); await reload(); toast("Balance adjusted"); }}><Field label="Credits to add" hint="Use a minus sign to take credits away"><input name="credits" type="number" required /></Field><Field label="Reason" hint="The customer sees this in their history"><input name="note" required maxLength={300} /></Field></Form></Dialog></>;
}
function People({ sup }: { sup: boolean }) {
  const { list, error, reload, box } = useSearch("/admin/users", "users"), toast = useToast();
  return <>{box}{!list ? <Loading error={error} what="people" /> : <section className="panel tablewrap"><table><thead><tr><th>Name</th><th>Email</th><th>Platform role</th><th>Status</th><th>Joined</th><th /></tr></thead><tbody>{list.map((u) => <tr key={u.id}><td>{u.name}</td><td>{u.email} {!u.verified && <span className="tag warn">Not confirmed</span>}</td><td>{{ super_admin: "Super administrator", ops_admin: "Operations" }[u.platformRole as string]}</td><td><Status s={u.status} /></td><td>{date(u.createdAt)}</td><td><Suspend item={u} path={`/admin/users/${u.id}`} reload={reload} /></td></tr>)}</tbody></table></section>}
    {sup && <section className="panel" style={{ marginTop: "1.25rem", maxWidth: 560 }}><h2>Platform staff</h2><Form submit="Change role" onSubmit={async (v) => { await api("/admin/staff", "PUT", { email: v.email, role: v.role || null }); await reload(); toast("Role changed"); }}><div className="two"><Field label="Email"><input name="email" type="email" required /></Field><Field label="Role"><select name="role"><option value="ops_admin">Operations administrator</option><option value="super_admin">Super administrator</option><option value="">No platform role</option></select></Field></div></Form></section>}</>;
}
function Payments({ sup }: { sup: boolean }) {
  const { data, error, reload } = useApi("/admin/payments"), [r, setR] = useState<any | null>(null), toast = useToast();
  if (!data) return <Loading error={error} what="payments" />;
  return <><section className="panel tablewrap"><table><thead><tr><th>When</th><th>Workspace</th><th>Pack</th><th>Provider</th><th>Status</th><th className="num">Total</th><th className="num">Refunded</th><th /></tr></thead><tbody>{data.payments.map((p: any) => <tr key={p.id}><td>{when(p.createdAt)}</td><td>{p.workspace}</td><td>{p.pack}</td><td>{p.provider}</td><td><span className={`tag ${p.status === "paid" ? "good" : ""}`}>{{ paid: "Paid", created: "Not completed", refunded: "Refunded" }[p.status as string]}</span></td><td className="num">{money(p.netMinor + p.taxMinor, p.currency)}</td><td className="num">{p.refundedMinor ? money(p.refundedMinor, p.currency) : ""}</td><td>{sup && p.status === "paid" && <button className="btn tiny" onClick={() => setR(p)}>Refund</button>}</td></tr>)}</tbody></table>{!data.payments.length && <p className="muted">No payments yet.</p>}</section>
    <Dialog open={!!r} onClose={() => setR(null)} title={`Refund ${r?.workspace}`}><Form submit="Refund" onSubmit={async (v) => { await api(`/admin/payments/${r.id}/refund`, "POST", { credits: Number(v.credits), note: v.note }); setR(null); await reload(); toast("Refunded"); }}><p>Money goes back to the original payment method, the credits leave the wallet, and a credit note is issued.</p><Field label="Credits to refund"><input name="credits" type="number" min={1} max={r?.credits} defaultValue={r?.credits} required /></Field><Field label="Reason"><input name="note" required maxLength={300} /></Field></Form></Dialog></>;
}
function System({ sup }: { sup: boolean }) {
  const { data, error, reload } = useApi("/admin/system"), toast = useToast();
  if (!data) return <Loading error={error} what="system status" />;
  return <div className="stack"><section className="panel"><h2>Errors</h2>{data.errors.length ? <ul className="list">{data.errors.map((e: any) => <li key={e.id}><strong>{e.message}</strong><p className="muted small">{e.source}, {when(e.createdAt)}, reference {e.id.slice(0, 8)}</p><details><summary className="small">Stack</summary><pre className="small" style={{ overflowX: "auto" }}>{e.stack}</pre></details></li>)}</ul> : <p className="muted">No errors recorded.</p>}</section>
    <div className="grid2"><section className="panel"><h2>Background jobs, 7 days</h2><table><tbody>{data.jobs.map((j: any) => <tr key={j.type + j.status}><td>{j.type}</td><td>{j.status}</td><td className="num">{count(j.n)}</td></tr>)}</tbody></table>{!data.jobs.length && <p className="muted">No jobs yet.</p>}{data.failedJobs.map((j: any) => <p key={j.id} className="note bad">{j.type}: {j.lastError}</p>)}</section>
      <section className="panel"><h2>Email</h2><table><tbody>{data.emails.slice(0, 12).map((e: any) => <tr key={e.id}><td>{e.subject}<p className="muted small">{e.to}</p></td><td><span className={`tag ${e.status === "sent" ? "good" : e.status === "failed" ? "bad" : "warn"}`}>{{ sent: "Sent", failed: "Failed", held: "No provider" }[e.status as string]}</span></td></tr>)}</tbody></table></section>
      <section className="panel"><h2>Credit prices</h2><table><tbody>{data.prices.map((p: any) => <tr key={p.feature}><td>{p.label}</td><td>{sup ? <input className="input" style={{ width: 90 }} type="number" min={0} aria-label={`Credits for ${p.label}`} defaultValue={p.credits} onBlur={async (e) => { if (Number(e.target.value) === p.credits) return; try { await api(`/admin/prices/${p.feature}`, "PUT", { credits: Number(e.target.value) }); await reload(); toast("Price changed"); } catch (x) { toast((x as Error).message, true); } }} /> : p.credits}</td></tr>)}</tbody></table></section>
      <section className="panel"><h2>Staff activity</h2><ul className="list">{data.activity.map((a: any) => <li key={a.id}>{a.actorLabel}: {a.action.replace("admin.", "").replace(/_/g, " ")} {a.target}<p className="muted small">{when(a.createdAt)}{a.meta.reason && `, ${a.meta.reason}`}{a.meta.note && `, ${a.meta.note}`}</p></li>)}</ul>{!data.activity.length && <p className="muted">Nothing yet.</p>}</section></div></div>;
}
