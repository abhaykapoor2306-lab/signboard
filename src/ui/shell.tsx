"use client";
import Link from "next/link";
import { usePathname, useParams } from "next/navigation";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { Icon, type IconName } from "./icon";
import { Logo } from "./logo";
import { inkOn } from "@/sites/color";
import type { Permission } from "@/lib/permissions";
import { Dialog, Loading, api, count, useApi, when } from "./kit";

export type WsInfo = {
  id: string; name: string; type: "business" | "agency"; parentId: string | null; status: string; profile: Record<string, string>; currency: string; timezone: string; monthlyCreditLimit: number | null; lowBalanceAt: number; deleteAfter: string | null;
  ownBrand: Record<string, string>; billingMode: string; role: string; roleLabel: string; permissions: Permission[]; brand: { name: string; color: string | null; logo: string | null; supportEmail: string | null }; balance: number; user: { id: string; name: string; email: string; platformRole: string | null }; sandbox: boolean; demo: boolean;
};
const Ctx = createContext<{ ws: WsInfo; can: (p: Permission) => boolean; reload: () => Promise<void>; base: string; api: string } | null>(null);
export const useWs = () => useContext(Ctx)!;

const NAV: [path: string, label: string, icon: IconName, perm: Permission | null][] = [
  ["", "Overview", "home", null], ["/sites", "Websites", "website", "site.read"], ["/leads", "Leads", "leads", "lead.read"], ["/whatsapp", "WhatsApp", "chat", "wa.read"],
  ["/seo", "SEO", "search", "seo.read"], ["/ads", "Advertising", "megaphone", "ads.read"], ["/studio", "Marketing studio", "pen", "studio.use"], ["/clients", "Clients", "clients", "clients.manage"],
  ["/billing", "Credits and billing", "coins", "billing.read"], ["/team", "Team", "team", "team.manage"], ["/settings", "Settings", "settings", null],
];

export function Shell({ children }: { children: ReactNode }) {
  const { ws: id } = useParams<{ ws: string }>(), path = usePathname();
  const { data: ws, error, reload } = useApi<WsInfo>(`/w/${id}`);
  const inbox = useApi<{ items: { id: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string }[] }>(ws ? `/w/${id}/notifications` : null, 20_000);
  const [menu, setMenu] = useState(false), [bell, setBell] = useState(false);
  useEffect(() => setMenu(false), [path]);
  // Spending happens on most screens, so the balance refreshes on every navigation.
  useEffect(() => { if (ws) void reload(); /* eslint-disable-next-line */ }, [path]);
  if (!ws) return <main className="main"><Loading error={error} what="the workspace" /></main>;

  const base = `/w/${id}`, can = (p: Permission) => ws.permissions.includes(p), color = ws.brand.color ?? "#1b3fa0", unread = inbox.data?.items.filter((i) => !i.readAt).length ?? 0;
  const theme = { "--brand": color, "--on-brand": inkOn(color) } as React.CSSProperties;
  const value = { ws, can, reload, base, api: `/w/${id}` };
  if (/\/sites\/[0-9a-f-]{36}$/.test(path)) return <Ctx.Provider value={value}><div style={theme}>{children}</div></Ctx.Provider>;

  const Alerts = () => <button className="btn quiet icon" style={{ position: "relative" }} onClick={() => setBell(true)} aria-label={`Notifications, ${unread} unread`}><Icon name="bell" size={20} />{unread > 0 && <span className="tag warn" style={{ position: "absolute", top: 0, right: 0, padding: "0 .3rem", fontSize: ".75rem", background: "var(--marigold)", color: "#13203a" }}>{unread}</span>}</button>;
  return <Ctx.Provider value={value}><div className="shell" style={theme}>
    <aside className={`side ${menu ? "open" : ""}`}>
      <Link href="/workspaces" className="plate" title="Switch workspace">{ws.brand.logo ? <img src={ws.brand.logo} alt={ws.brand.name} /> : null}<b>{ws.name}</b></Link>
      <nav aria-label="Workspace">{NAV.filter(([, , , p]) => !p || can(p)).map(([to, label, icon]) => <Link key={to} href={base + to} aria-current={(to === "" ? path === base : path.startsWith(base + to)) ? "page" : undefined}><Icon name={icon} size={19} />{label}</Link>)}</nav>
      <div style={{ marginTop: "auto" }} className="stack small">
        {can("billing.read") && !(ws.billingMode === "agency" && ws.parentId) && <Link className="row" style={{ gap: ".45rem" }} href={`${base}/billing`}><Icon name="coins" />{count(ws.balance)} credits left</Link>}
        <div className="row between"><span>{ws.user.name}<br /><span className="muted">{ws.roleLabel}</span></span><Alerts /></div>
        <button className="linkish row" style={{ gap: ".45rem" }} onClick={async () => { await api("/auth/logout", "POST"); location.href = "/login"; }}><Icon name="signout" />Sign out</button>
        {ws.brand.color ? <span className="muted">{ws.brand.name}</span> : <Logo name={ws.brand.name} height={26} />}
      </div>
    </aside>
    <div style={{ minWidth: 0 }} onClick={() => menu && setMenu(false)}>
      <div className="mobilebar"><button className="btn quiet icon" onClick={(e) => { e.stopPropagation(); setMenu(true); }} aria-label="Open menu"><Icon name="menu" size={22} /></button><strong>{ws.name}</strong><Alerts /></div>
      <main className="main">
        {ws.demo && <p className="note demo"><Icon name="info" /> <span>Shared demo with sample data. Your changes work, but they are cleared when the server restarts.</span></p>}
        {ws.status !== "active" && <p className="note bad" style={{ marginBottom: "1.25rem" }}>{ws.status === "suspended" ? "This workspace is suspended. Published websites are offline. Contact support." : <>This workspace will be deleted on {new Date(ws.deleteAfter!).toLocaleDateString("en-GB", { dateStyle: "long" })}. {can("workspace.delete") && <button className="linkish" onClick={async () => { await api(`${base}/restore`, "POST"); await reload(); }}>Keep this workspace</button>}</>}</p>}
        {children}
      </main>
    </div>
    <Dialog open={bell} onClose={() => { setBell(false); if (unread) void api(`${base}/notifications/read`, "POST").then(inbox.reload); }} title="Notifications" drawer>
      {inbox.data?.items.length ? <ul className="list">{inbox.data.items.map((n) => <li key={n.id}><strong><Icon name={/lead|enquir/i.test(n.title) ? "leads" : /whatsapp|automation|chatbot|message/i.test(n.title) ? "chat" : /campaign/i.test(n.title) ? "megaphone" : /credit/i.test(n.title) ? "coins" : /follow/i.test(n.title) ? "calendar" : /domain/i.test(n.title) ? "globe" : "bell"} /> {n.link ? <a href={n.link}>{n.title}</a> : n.title}</strong> {!n.readAt && <span className="tag warn">New</span>}<p>{n.body}</p><p className="muted small">{when(n.createdAt)}</p></li>)}</ul> : <p className="muted">New leads, replies and approvals appear here.</p>}
    </Dialog>
  </div></Ctx.Provider>;
}
