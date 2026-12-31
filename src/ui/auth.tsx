"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { inkOn } from "@/sites/color";
import { Icon, type IconName } from "./icon";
import { Logo } from "./logo";
import { Field, Form, api, useApi } from "./kit";

const next = () => { const n = new URLSearchParams(location.search).get("next"); return n && /^\/(?![/\\])/.test(n) ? n : "/workspaces"; };
const token = () => new URLSearchParams(location.search).get("token") ?? "";

export function AuthFrame({ title, children }: { title: string; children: ReactNode }) {
  const { data: b } = useApi<{ name: string; color: string | null; logo: string | null }>("/public/brand");
  const color = b?.color ?? "#1b3fa0";
  return <div className="auth" style={{ "--brand": color, "--on-brand": inkOn(color) } as React.CSSProperties}>
    <div className="plate" style={{ "--plate-ink": inkOn(color) } as React.CSSProperties}>{b?.logo ? <img src={b.logo} alt={b.name} style={{ maxHeight: 90, maxWidth: 280 }} /> : b && !b.color ? <Logo name={b.name} height={92} dark /> : <b>{b?.name ?? "\u00a0"}</b>}</div>
    <main><div className="box" style={{ marginBottom: "1.2rem" }}><h1>{title}</h1></div>{children}</main>
  </div>;
}
const Google = () => { const { data } = useApi("/me"); return data?.google ? <a className="btn" href="/api/auth/google">Continue with Google</a> : null; };
/** The link always opens on the address in use, whatever host it was written for. */
const here = (url: string) => { const u = new URL(url, "http://x"); return u.pathname + u.search; };
const DevLink = ({ url }: { url?: string }) => (url ? <p className="note warn">Sandbox: no email provider is set, so here is the link that would have been sent. <a href={here(url)}>Open it</a></p> : null);

const DEMO: [as: string, icon: IconName, title: string, about: string][] = [["owner", "clinic", "Dental clinic", "Leads, WhatsApp, SEO and ads"], ["agency", "clients", "Agency", "Three clients, own branding"], ["admin", "shield", "Platform admin", "Metrics, payments, controls"]];
/** One click into a sample account. Shown only when the server is in demo mode. */
export function DemoDoors() {
  const { data } = useApi("/me"), [error, setError] = useState("");
  if (!data?.demo) return null;
  return <section className="doors" aria-label="Try the demo"><h2>Look around first</h2>{DEMO.map(([as, icon, title, about]) => <button key={as} type="button" onClick={async () => { try { await api("/auth/demo", "POST", { as }); location.href = as === "admin" ? "/admin" : "/workspaces"; } catch (e) { setError((e as Error).message); } }}><Icon name={icon} size={30} /><span><strong>{title}</strong><br /><span className="muted small">{about}</span></span></button>)}{error && <p className="note bad">{error}</p>}</section>;
}

export function Login() {
  const [note, setNote] = useState("");
  useEffect(() => { const e = new URLSearchParams(location.search).get("error"); if (e) setNote(e === "suspended" ? "This account is suspended. Contact support." : "Google sign-in did not finish. Try again."); }, []);
  return <AuthFrame title="Sign in">
    {note && <p className="note bad box">{note}</p>}
    <Form submit="Sign in" onSubmit={async (v) => { await api("/auth/login", "POST", v); location.href = next(); }} extra={<Google />}>
      <Field label="Email"><input name="email" type="email" autoComplete="email" required /></Field>
      <Field label="Password"><input name="password" type="password" autoComplete="current-password" required /></Field>
      <a href="/forgot">Reset your password</a>
    </Form>
    <DemoDoors /><p style={{ marginTop: "1.5rem" }}>New here? <a href="/signup">Create an account</a></p>
  </AuthFrame>;
}
export function Signup() {
  const [done, setDone] = useState<{ devLink?: string } | null>(null);
  if (done) return <AuthFrame title="Confirm your email"><div className="box"><p>We sent you a link. Open it to finish setting up your account.</p><DevLink url={done.devLink} /></div></AuthFrame>;
  return <AuthFrame title="Create your account">
    <Form submit="Create account" onSubmit={async (v) => { const r = await api("/auth/signup", "POST", v); const n = next(); if (r.ready || n.startsWith("/invite")) location.href = n; else setDone(r); }} extra={<Google />}>
      <Field label="Your name"><input name="name" autoComplete="name" required maxLength={80} /></Field>
      <Field label="Email"><input name="email" type="email" autoComplete="email" required /></Field>
      <Field label="Password" hint="At least 10 characters. A short sentence works well."><input name="password" type="password" autoComplete="new-password" minLength={10} required /></Field>
    </Form>
    <p style={{ marginTop: "1.5rem" }}>Already have an account? <a href="/login">Sign in</a></p>
  </AuthFrame>;
}
export function Forgot() {
  const [done, setDone] = useState<{ devLink?: string } | null>(null);
  return <AuthFrame title="Reset your password">{done ? <div className="box"><p>If that address has an account, a reset link is on its way. It works for one hour.</p><DevLink url={done.devLink} /></div>
    : <Form submit="Send reset link" onSubmit={async (v) => setDone(await api("/auth/forgot", "POST", v))}><Field label="Email"><input name="email" type="email" autoComplete="email" required /></Field></Form>}</AuthFrame>;
}
export function Reset() {
  return <AuthFrame title="Choose a new password"><Form submit="Save password" onSubmit={async (v) => { await api("/auth/reset", "POST", { ...v, token: token() }); location.href = "/workspaces"; }}><Field label="New password" hint="At least 10 characters. You will be signed out everywhere else."><input name="password" type="password" autoComplete="new-password" minLength={10} required /></Field></Form></AuthFrame>;
}
function Once({ title, run, fail }: { title: string; run: () => Promise<void>; fail?: ReactNode }) {
  const [error, setError] = useState(""), ran = useRef(false);
  useEffect(() => { if (ran.current) return; ran.current = true; run().catch((e) => setError(e.message)); });
  return <AuthFrame title={title}><div className="box">{error ? <><p className="note bad">{error}</p>{fail}</> : <p role="status">One moment...</p>}</div></AuthFrame>;
}
export const Verify = () => <Once title="Confirming your email" run={async () => { await api("/auth/verify", "POST", { token: token() }); location.href = "/workspaces"; }} fail={<a className="btn" href="/workspaces">Continue</a>} />;
export const Invite = () => <Once title="Joining the workspace" run={async () => {
  const { user } = await api("/me");
  if (!user) { location.href = `/signup?next=${encodeURIComponent(location.pathname + location.search)}`; return; }
  const r = await api("/invites/accept", "POST", { token: token() }); location.href = `/w/${r.workspaceId}`;
}} fail={<a className="btn" href="/workspaces">Go to your workspaces</a>} />;
