"use client";
import { useEffect, useState } from "react";
import { Bars, Trend } from "@/ui/charts";
import { Icon } from "@/ui/icon";
import { Empty, Confirm, Dialog, Field, Figures, Form, Loading, PageHead, Tabs, api, count, money, pct, useAction, useApi, when } from "@/ui/kit";
import { useWs } from "@/ui/shell";

type Lead = { id: string; name: string; email: string | null; phone: string | null; message: string | null; source: string; category: string; stage: string; score: number; scoreReasons: string[]; assigneeId: string | null; valueMinor: number; custom: Record<string, string>; createdAt: string };
type Person = { id: string; name: string };

export function usePeople() {
  const { api: base } = useWs(), { data } = useApi<{ members: Person[]; agencyStaff: Person[] }>(`${base}/team`);
  return data ? [...new Map([...data.members, ...data.agencyStaff].map((p) => [p.id, p])).values()] : [];
}
const scoreTag = (n: number) => <span className={`tag ${n >= 60 ? "good" : n >= 35 ? "warn" : ""}`} title="Lead score out of 100">{n}</span>;

export function Leads() {
  const { api: base, can, ws } = useWs(), [q, setQ] = useState(""), [term, setTerm] = useState(""), [view, setView] = useState<"board" | "list" | "report">("board"), [who, setWho] = useState("");
  useEffect(() => { const t = setTimeout(() => setTerm(q), 250); return () => clearTimeout(t); }, [q]);
  const { data, error, reload } = useApi<{ leads: Lead[]; stages: { key: string; label: string }[] }>(`${base}/leads?${new URLSearchParams({ ...(term ? { q: term } : {}), ...(who ? { assignee: who } : {}) })}`, 30_000);
  const [open, setOpen] = useState<string | null>(null), [adding, setAdding] = useState(false), [drag, setDrag] = useState<string | null>(null), [over, setOver] = useState<string | null>(null), { run } = useAction(), people = usePeople();
  useEffect(() => setOpen(new URLSearchParams(location.search).get("lead")), []);
  const nameOf = (id: string | null) => people.find((p) => p.id === id)?.name;
  const [moved, setMoved] = useState<Record<string, string>>({});
  const toStage = (id: string, stage: string) => { setMoved((m) => ({ ...m, [id]: stage })); void run("move", async () => { try { await api(`${base}/leads/${id}`, "PATCH", { stage }); await reload(); } finally { setMoved(({ [id]: _, ...m }) => m); } }); };
  const leads = data?.leads.map((l) => ({ ...l, stage: moved[l.id] ?? l.stage }));
  return <><PageHead icon="leads" title="Leads">{can("lead.export") && <a className="btn" href={`/api${base}/leads/export`}><Icon name="download" />Export CSV</a>}{can("lead.write") && <button className="btn primary" onClick={() => setAdding(true)}><Icon name="plus" />Add lead</button>}</PageHead>
    <Tabs tabs={[["board", "Pipeline"], ["list", "List"], ["report", "Report"]] as const} value={view} onChange={setView} />
    {view === "report" ? <Report /> : <><div className="row" style={{ marginBottom: "1rem" }}><input className="input" type="search" style={{ width: 280 }} placeholder="Search name, phone, email or message" aria-label="Search leads" value={q} onChange={(e) => setQ(e.target.value)} /><select className="input" style={{ width: 200 }} value={who} onChange={(e) => setWho(e.target.value)} aria-label="Assigned to"><option value="">Everyone's leads</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
      {!leads || !data ? <Loading error={error} what="leads" /> : !leads.length && !term && !who ? <Empty icon="leads"><h2>No leads yet</h2><p>Enquiries from your published websites and WhatsApp chatbots land here by themselves. You can also add someone you met or spoke to.</p></Empty>
        : view === "board" ? <div className="board">{data.stages.map((st) => { const lane = leads.filter((l) => l.stage === st.key); return <section key={st.key} className={`lane ${over === st.key ? "over" : ""}`} onDragOver={(e) => { if (drag) { e.preventDefault(); setOver(st.key); } }} onDragLeave={() => setOver(null)} onDrop={() => { if (drag && !lane.some((l) => l.id === drag)) toStage(drag, st.key); setOver(null); setDrag(null); }}>
          <header><span>{st.label}</span><span className="muted">{lane.length}</span></header>
          {lane.map((l) => <button key={l.id} className="lead" draggable={can("lead.write")} onDragStart={() => setDrag(l.id)} onDragEnd={() => { setDrag(null); setOver(null); }} onClick={() => setOpen(l.id)}><div className="row between" style={{ flexWrap: "nowrap" }}><strong>{l.name}</strong>{scoreTag(l.score)}</div>{l.message && <p className="small">{l.message}</p>}<p className="muted small">{l.category}, {when(l.createdAt)}{nameOf(l.assigneeId) && `, ${nameOf(l.assigneeId)}`}</p>{l.valueMinor > 0 && <p className="small"><strong>{money(l.valueMinor, ws.currency)}</strong></p>}</button>)}</section>; })}</div>
          : <div className="panel tablewrap"><table><thead><tr><th>Name</th><th>Contact</th><th>Category</th><th>Stage</th><th>Assigned to</th><th className="num">Score</th><th>Added</th></tr></thead><tbody>{leads.map((l) => <tr key={l.id}><td><button className="linkish" onClick={() => setOpen(l.id)}>{l.name}</button></td><td>{l.phone}{l.phone && l.email && <br />}{l.email}</td><td>{l.category}</td><td>{data.stages.find((s) => s.key === l.stage)?.label}</td><td>{nameOf(l.assigneeId)}</td><td className="num">{scoreTag(l.score)}</td><td>{when(l.createdAt)}</td></tr>)}</tbody></table>{!leads.length && <p className="muted">No leads match.</p>}</div>}</>}
    <Dialog open={adding} onClose={() => setAdding(false)} title="Add lead"><Form submit="Add lead" onSubmit={async (v) => { await api(`${base}/leads`, "POST", { ...v, category: v.category || undefined, valueMinor: v.value ? Math.round(Number(v.value) * 100) : 0, value: undefined }); setAdding(false); await reload(); }}>
      <Field label="Name"><input name="name" required maxLength={100} /></Field><div className="two"><Field label="Phone"><input name="phone" placeholder="+91" /></Field><Field label="Email"><input name="email" type="email" /></Field></div>
      <div className="two"><Field label="Category"><input name="category" maxLength={60} /></Field><Field label={`Deal value (${ws.currency})`}><input name="value" type="number" min={0} step="0.01" /></Field></div><Field label="What do they need?"><textarea name="message" maxLength={3000} /></Field></Form></Dialog>
    <LeadDrawer id={open} onClose={() => { setOpen(null); void reload(); }} people={people} stages={data?.stages ?? []} /></>;
}

function LeadDrawer({ id, onClose, people, stages }: { id: string | null; onClose: () => void; people: Person[]; stages: { key: string; label: string }[] }) {
  const { api: base, base: href, can, ws } = useWs(), path = `${base}/leads/${id}`, { data, error, reload } = useApi(id ? path : null), { run } = useAction();
  const l: Lead | undefined = data?.lead, write = can("lead.write"), patch = (v: object) => run("save", async () => { await api(path, "PATCH", v); await reload(); }, "Saved");
  return <Dialog open={!!id} onClose={onClose} title={l?.name ?? "Lead"} drawer>{!l ? <Loading error={error} what="the lead" /> : <>
    <div>{l.phone && <p><a href={`tel:${l.phone}`}>{l.phone}</a></p>}{l.email && <p><a href={`mailto:${l.email}`}>{l.email}</a></p>}<p className="muted">{l.source}, {when(l.createdAt)}</p></div>
    {l.message && <p className="note" style={{ whiteSpace: "pre-wrap" }}>{l.message}</p>}
    <div className="two"><Field label="Stage"><select value={l.stage} disabled={!write} onChange={(e) => patch({ stage: e.target.value })}>{stages.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}</select></Field>
      <Field label="Assigned to"><select value={l.assigneeId ?? ""} disabled={!write} onChange={(e) => patch({ assigneeId: e.target.value || null })}><option value="">Nobody</option>{people.filter((p) => can("lead.assign") || p.id === ws.user.id || p.id === l.assigneeId).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>
      <Field label="Category"><input key={l.category} defaultValue={l.category} disabled={!write} maxLength={60} onBlur={(e) => e.target.value !== l.category && e.target.value && patch({ category: e.target.value })} /></Field>
      <Field label={`Deal value (${ws.currency})`}><input key={l.valueMinor} type="number" min={0} defaultValue={l.valueMinor / 100} disabled={!write} onBlur={(e) => Math.round(Number(e.target.value) * 100) !== l.valueMinor && patch({ valueMinor: Math.round(Number(e.target.value) * 100) })} /></Field></div>
    <details><summary>Score {l.score} of 100</summary><ul className="small">{l.scoreReasons.map((r) => <li key={r}>{r}</li>)}</ul></details>
    <p>{data.contact?.optIn === "in" ? <a href={`${href}/whatsapp?contact=${data.contact.id}`}>Open WhatsApp conversation</a> : <span className="muted">{data.contact?.optIn === "out" ? "Asked not to be messaged on WhatsApp." : "Has not agreed to WhatsApp messages."}</span>}</p>
    <section><h3>Follow-ups</h3><ul className="list">{data.reminders.map((r: any) => <li key={r.id} className="row between"><span>{r.doneAt ? <s>{r.note}</s> : r.note}<br /><span className="muted small">{new Date(r.dueAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span></span>{!r.doneAt && write && <button className="btn tiny" onClick={() => run("done", async () => { await api(`${base}/reminders/${r.id}/done`, "POST"); await reload(); })}>Mark done</button>}</li>)}</ul>
      {write && <Form submit="Set follow-up" onSubmit={async (v, f) => { await api(`${path}/reminders`, "POST", { note: v.note, dueAt: new Date(v.dueAt).toISOString() }); f.reset(); await reload(); }}><div className="two"><Field label="What to do"><input name="note" required maxLength={300} /></Field><Field label="When"><input name="dueAt" type="datetime-local" required /></Field></div></Form>}</section>
    <section><h3>History</h3>{write && <Form submit="Add note" onSubmit={async (v, f) => { await api(`${path}/notes`, "POST", v); f.reset(); await reload(); }}><textarea className="input" name="body" required maxLength={3000} rows={2} aria-label="Note" placeholder="What happened?" /></Form>}
      <ul className="list">{data.events.map((e: any) => <li key={e.id}><p style={{ whiteSpace: "pre-wrap" }}>{e.body}</p><p className="muted small">{when(e.createdAt)}{e.by && ` by ${e.by}`}</p></li>)}</ul></section>
    {can("lead.assign") && <Confirm label="Erase this person" title={`Erase ${l.name}?`} body="Deletes the lead, its history, and any WhatsApp conversation and consent record. Use this when someone asks you to delete their data. It cannot be undone." action="Erase" onConfirm={async () => { await api(path, "DELETE"); onClose(); }} />}
  </>}</Dialog>;
}

function Report() {
  const { api: base, ws } = useWs(), [days, setDays] = useState(30), { data, error } = useApi(`${base}/leads/report?days=${days}`);
  if (!data) return <Loading error={error} what="the report" />;
  const total = data.bySource.reduce((a: number, x: any) => a + x.n, 0), won = data.bySource.reduce((a: number, x: any) => a + x.won, 0);
  const label: Record<string, string> = { new: "New", contacted: "Contacted", qualified: "Qualified", proposal: "Proposal", won: "Won", lost: "Lost" };
  return <><div className="row" style={{ marginBottom: "1.2rem" }}><select className="input" style={{ width: 170 }} aria-label="Period" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option><option value={365}>Last year</option></select></div>
    <Figures items={[["New leads", count(total)], ["Won", count(won), total ? `${pct(won / total)} of new leads` : undefined], ["Open pipeline", money(data.byStage.filter((s: any) => !["won", "lost"].includes(s.key)).reduce((a: number, s: any) => a + s.value, 0), ws.currency, true)], ["Typical first response", data.response === null ? "None yet" : `${data.response} h`, "median"]]} />
    <div className="grid2"><section className="panel" style={{ gridColumn: "1 / -1" }}><h2>New leads each day</h2><Trend label="New leads" data={data.perDay.map((d: any) => ({ x: d.day, y: d.n }))} /></section>
      <section className="panel"><h2>Pipeline now</h2><Bars data={Object.keys(label).map((k) => ({ label: label[k], value: data.byStage.find((s: any) => s.key === k)?.n ?? 0 }))} /></section>
      <section className="panel"><h2>Where they come from</h2><Bars data={data.bySource.map((s: any) => ({ label: s.key, value: s.n }))} /></section>
      <section className="panel"><h2>What they ask about</h2><Bars data={data.byCategory.map((s: any) => ({ label: s.key, value: s.n }))} /></section>
      <section className="panel"><h2>Who is handling them</h2><Bars data={data.byPerson.map((s: any) => ({ label: s.key ?? "Nobody yet", value: s.n, note: `(${s.won} won)` }))} /></section></div></>;
}
