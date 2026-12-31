import { and, eq, sql } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { Provider } from "@/db/schema";
import { sign, unsign } from "@/lib/crypto";
import { env } from "@/lib/env";
import { callProvider } from "@/lib/errors";
import { AppError, badRequest, getWorkspace, notFound, resolveRole, route, writeAudit, z, zText } from "@/lib/http";
import { ROLE_PERMISSIONS } from "@/lib/permissions";
import { GOOGLE_SCOPES, googleAdsAccounts, searchConsoleSites } from "@/integrations/google";
import { checkWhatsApp, metaAdAccounts, subscribeWaba } from "@/integrations/meta";
import { removeIntegration, saveIntegration, saveMeta } from "@/integrations/store";
import { loadSandboxAds } from "@/ads/service";
import { loadSandboxSearch } from "@/seo/service";

const PROVIDERS: { key: Provider; name: string; about: string; via: "keys" | "google" | "meta"; ready: () => boolean }[] = [
  { key: "whatsapp", name: "WhatsApp Business Platform", about: "Send approved templates, reply to customers and run chatbots.", via: "keys", ready: () => true },
  { key: "google_ads", name: "Google Ads", about: "Campaign reports and changes you approve.", via: "google", ready: () => !!(env.googleClientId && env.googleAdsDeveloperToken) },
  { key: "meta_ads", name: "Meta Ads", about: "Facebook and Instagram campaign reports and changes you approve.", via: "meta", ready: () => !!env.metaAppId },
  { key: "search_console", name: "Google Search Console", about: "Clicks, impressions and positions from Google Search.", via: "google", ready: () => !!env.googleClientId },
  { key: "vercel", name: "Vercel", about: "Publish websites to your own Vercel account.", via: "keys", ready: () => true },
  { key: "netlify", name: "Netlify", about: "Publish websites to your own Netlify account.", via: "keys", ready: () => true },
];
const zProvider = (v: string) => { const p = PROVIDERS.find((x) => x.key === v); if (!p) throw notFound("That integration"); return p; };

route("GET /w/:ws/integrations", { summary: "Connected accounts" }, async (c) => {
  const rows = await c.tenant((tx) => tx.select({ provider: s.integrations.provider, meta: s.integrations.meta, sandbox: s.integrations.sandbox, lastSyncAt: s.integrations.lastSyncAt, lastError: s.integrations.lastError }).from(s.integrations));
  return { sandbox: env.sandbox, demo: env.demo, webhookUrl: `${env.appUrl}/api/webhooks/meta`, providers: PROVIDERS.map((p) => ({ key: p.key, name: p.name, about: p.about, via: p.via, ready: p.ready(), connection: rows.find((r) => r.provider === p.key) ?? null })) };
});

route("POST /w/:ws/integrations/whatsapp", { demoLocked: true,
  perm: "integrations.manage", limit: [10, 600], summary: "Connect a WhatsApp number",
  body: z.object({ phoneNumberId: z.string().regex(/^\d{5,30}$/, "Enter the numeric phone number ID"), wabaId: z.string().regex(/^\d{5,30}$/, "Enter the numeric business account ID"), token: zText(1000) }),
}, async (c) => {
  const db = await getDb();
  const [taken] = await db.select({ ws: s.integrations.workspaceId }).from(s.integrations).where(and(eq(s.integrations.provider, "whatsapp"), sql`meta->>'phoneNumberId' = ${c.body.phoneNumberId}`, sql`workspace_id <> ${c.ws.id}`));
  if (taken) throw badRequest("That number is already connected to another workspace.");
  const n = await checkWhatsApp(c.body.token, c.body.phoneNumberId);
  await subscribeWaba(c.body.token, c.body.wabaId);
  await saveIntegration(c.ws.id, "whatsapp", { token: c.body.token }, { phoneNumberId: c.body.phoneNumberId, wabaId: c.body.wabaId, number: n.display_phone_number, name: n.verified_name });
  await c.audit("integration.connected", "whatsapp");
});

const zToken = z.object({ token: zText(500), teamId: z.string().max(100).optional() });
route("POST /w/:ws/integrations/vercel", { demoLocked: true, perm: "integrations.manage", limit: [10, 600], summary: "Connect Vercel", body: zToken }, async (c) => {
  const r = await callProvider("Vercel", "https://api.vercel.com/v2/user", { headers: { authorization: `Bearer ${c.body.token}` } });
  await saveIntegration(c.ws.id, "vercel", c.body, { account: r.user?.username ?? "Vercel" });
  await c.audit("integration.connected", "vercel");
});
route("POST /w/:ws/integrations/netlify", { demoLocked: true, perm: "integrations.manage", limit: [10, 600], summary: "Connect Netlify", body: zToken }, async (c) => {
  const r = await callProvider("Netlify", "https://api.netlify.com/api/v1/user", { headers: { authorization: `Bearer ${c.body.token}` } });
  await saveIntegration(c.ws.id, "netlify", c.body, { account: r.email ?? "Netlify" });
  await c.audit("integration.connected", "netlify");
});

/** A pretend account with sample data, so every screen can be tried before real approvals arrive. */
route("POST /w/:ws/integrations/:provider/sandbox", { perm: "integrations.manage", summary: "Connect a sandbox account" }, async (c) => {
  if (!env.sandbox) throw notFound("That endpoint");
  const p = zProvider(c.params.provider);
  await saveIntegration(c.ws.id, p.key, { token: "sandbox" }, { account: "Sandbox account", phoneNumberId: `sandbox-${c.ws.id}`, number: "Sandbox number" }, true);
  if (p.key === "google_ads" || p.key === "meta_ads") await loadSandboxAds(c.ws, p.key);
  if (p.key === "search_console") await loadSandboxSearch(c.ws.id);
  await c.audit("integration.connected", `${p.key} (sandbox)`);
});

route("DELETE /w/:ws/integrations/:provider", { perm: "integrations.manage", summary: "Disconnect an account" }, async (c) => {
  const p = zProvider(c.params.provider);
  await removeIntegration(c.ws.id, p.key);
  if (p.key === "google_ads" || p.key === "meta_ads") await c.tenant((tx) => tx.delete(s.adCampaigns).where(eq(s.adCampaigns.provider, p.key as "google_ads")));
  await c.audit("integration.disconnected", p.key);
});

/* ---------- OAuth ---------- */

type State = { ws: string; user: string; provider: "google_ads" | "search_console" | "meta_ads" };

route("GET /w/:ws/integrations/:provider/connect", { perm: "integrations.manage", summary: "Start account authorisation" }, async (c) => {
  const p = zProvider(c.params.provider);
  if (p.via === "keys") throw notFound("That endpoint");
  if (!p.ready()) throw new AppError(503, `${p.name} is not set up on this platform yet.`, "not_configured");
  const state = sign({ ws: c.ws.id, user: c.user.id, provider: p.key });
  const url = p.via === "google"
    ? `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({ client_id: env.googleClientId, redirect_uri: `${env.appUrl}/api/oauth/callback`, response_type: "code", access_type: "offline", prompt: "consent", scope: GOOGLE_SCOPES[p.key as "google_ads"], state })}`
    : `https://www.facebook.com/${env.metaGraphVersion}/dialog/oauth?${new URLSearchParams({ client_id: env.metaAppId, redirect_uri: `${env.appUrl}/api/oauth/callback`, response_type: "code", scope: "ads_read,ads_management", state })}`;
  return Response.redirect(url);
});

route("GET /oauth/callback", { summary: "Finish account authorisation" }, async (c) => {
  const st = unsign<State>(c.url.searchParams.get("state") ?? "");
  // The person finishing must be the person who started, and must still hold the permission.
  const ws = st && st.user === c.user.id ? await getWorkspace(st.ws) : undefined;
  const role = ws && (await resolveRole(c.user.id, ws));
  if (!st || !ws || !role || !ROLE_PERMISSIONS[role].includes("integrations.manage")) throw new AppError(403, "This authorisation link has expired. Start again from Settings.");
  const back = `${env.appUrl}/w/${ws.id}/settings?tab=connections`;
  const code = c.url.searchParams.get("code");
  if (!code) return Response.redirect(`${back}&error=declined`);
  const redirect_uri = `${env.appUrl}/api/oauth/callback`;
  if (st.provider === "meta_ads") {
    const app = { client_id: env.metaAppId, client_secret: env.metaAppSecret };
    const short = await callProvider("Meta", `https://graph.facebook.com/${env.metaGraphVersion}/oauth/access_token`, { method: "POST", body: new URLSearchParams({ ...app, redirect_uri, code }) });
    const long = await callProvider("Meta", `https://graph.facebook.com/${env.metaGraphVersion}/oauth/access_token`, { method: "POST", body: new URLSearchParams({ ...app, grant_type: "fb_exchange_token", fb_exchange_token: short.access_token }) });
    await saveIntegration(ws.id, "meta_ads", { token: long.access_token }, {});
  } else {
    const t = await callProvider("Google", "https://oauth2.googleapis.com/token", { method: "POST", body: new URLSearchParams({ code, client_id: env.googleClientId, client_secret: env.googleClientSecret, redirect_uri, grant_type: "authorization_code" }) });
    if (!t.refresh_token) return Response.redirect(`${back}&error=no_refresh`);
    await saveIntegration(ws.id, st.provider, { refreshToken: t.refresh_token }, {});
  }
  await writeAudit({ workspaceId: ws.id, actorId: c.user.id, actorLabel: c.user.email, action: "integration.connected", target: st.provider, ip: c.ip });
  return Response.redirect(back);
});

route("GET /w/:ws/integrations/:provider/accounts", { perm: "integrations.manage", summary: "Accounts to choose from" }, async (c) => {
  const list = { google_ads: googleAdsAccounts, search_console: searchConsoleSites, meta_ads: metaAdAccounts }[c.params.provider];
  if (!list) throw notFound("That integration");
  return { accounts: await list(c.ws.id) };
});
route("PUT /w/:ws/integrations/:provider/account", { perm: "integrations.manage", summary: "Choose an account", body: z.object({ account: zText(300), loginCustomerId: z.string().regex(/^\d*$/).max(20).optional() }) }, async (c) => {
  await saveMeta(c.ws.id, zProvider(c.params.provider).key, { account: c.body.account, ...(c.body.loginCustomerId ? { loginCustomerId: c.body.loginCustomerId } : {}) });
});
