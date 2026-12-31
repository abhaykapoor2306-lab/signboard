"use client";
import { useEffect, useState } from "react";
import { Icon } from "@/ui/icon";
import { Dialog, Field, Form, Loading, PageHead, api, useApi } from "@/ui/kit";

type Ws = { id: string; name: string; type: string; parentId: string | null; roleLabel: string; status: string };

export default function Workspaces() {
  const me = useApi("/me"), { data, error, reload } = useApi<{ workspaces: Ws[] }>("/workspaces");
  const [open, setOpen] = useState(false), [link, setLink] = useState<string | null>(null), [type, setType] = useState("business");
  useEffect(() => { if (data?.workspaces.length === 0 && me.data?.user && !me.data.user.platformRole) setOpen(true); }, [data, me.data]);
  if (!data || !me.data) return <main className="main"><Loading error={error} what="your workspaces" /></main>;
  const unverified = me.data.user && !me.data.user.emailVerifiedAt;
  const own = data.workspaces.filter((w) => !w.parentId || !data.workspaces.some((p) => p.id === w.parentId));
  const Plate = ({ w }: { w: Ws }) => <a className="plate" href={`/w/${w.id}`} style={w.parentId ? ({ "--plate": "#28435c" } as React.CSSProperties) : undefined}><b>{w.name}</b><span>{w.status === "active" ? w.roleLabel : w.status === "suspended" ? "Suspended" : "Scheduled for deletion"}</span></a>;
  return <main className="main" style={{ margin: "0 auto" }}>
    <PageHead title={`Hello, ${me.data.user?.name.split(" ")[0]}`} sub="Each business has its own workspace, with its own websites, leads and credits.">
      {me.data.user?.platformRole && <a className="btn" href="/admin"><Icon name="shield" />Platform admin</a>}
      <button className="btn" onClick={async () => { await api("/auth/logout", "POST"); location.href = "/login"; }}><Icon name="signout" />Sign out</button>
      <button className="btn primary" onClick={() => setOpen(true)} disabled={unverified}><Icon name="plus" />New workspace</button>
    </PageHead>
    {unverified && <p className="note warn">Confirm your email to create a workspace. {link ? <a href={link}>Sandbox: open the link</a> : <button className="linkish" onClick={async () => { const r = await api("/auth/verify/resend", "POST"); if (r.devLink) { const u = new URL(r.devLink); setLink(u.pathname + u.search); }; }}>Send the link again</button>}</p>}
    {own.map((w) => { const kids = data.workspaces.filter((k) => k.parentId === w.id); return <section key={w.id} style={{ marginTop: "1.5rem" }}><div className="signs"><Plate w={w} />{kids.map((k) => <Plate key={k.id} w={k} />)}</div></section>; })}
    <Dialog open={open && !unverified} onClose={() => setOpen(false)} title="Create a workspace">
      <Form submit="Create workspace" onSubmit={async (v) => { const r = await api("/workspaces", "POST", { ...v, country: v.country || undefined }); void reload(); location.href = `/w/${r.id}`; }}>
        <Field label="What is it for?"><select name="type" value={type} onChange={(e) => setType(e.target.value)}><option value="business">My own business</option><option value="agency">An agency that serves clients</option></select></Field>
        <Field label={type === "agency" ? "Agency name" : "Business name"}><input name="name" required maxLength={80} /></Field>
        <div className="two"><Field label="City"><input name="city" maxLength={80} /></Field><Field label="Country"><select name="country" defaultValue="IN"><option value="IN">India</option><option value="US">United States</option><option value="GB">United Kingdom</option><option value="AE">United Arab Emirates</option><option value="SG">Singapore</option><option value="AU">Australia</option><option value="CA">Canada</option><option value="DE">Germany</option><option value="FR">France</option><option value="">Another country</option></select></Field></div>
        <Field label="Currency for credits"><select name="currency" defaultValue="INR">{["INR", "USD", "EUR", "GBP", "AED"].map((x) => <option key={x}>{x}</option>)}</select></Field>
      </Form>
    </Dialog>
  </main>;
}
