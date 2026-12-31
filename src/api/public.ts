import { and, eq, sql } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { captureLead } from "@/crm/service";
import { razorpayWebhook, stripeWebhook } from "@/billing/payments";
import { metaWebhook } from "@/whatsapp/service";
import { safeEqual } from "@/lib/crypto";
import { appHosts, env } from "@/lib/env";
import { tick } from "@/lib/jobs";
import { AppError, badRequest, json, notFound, rateLimit, route, routes, z, zEmail, zPhone } from "@/lib/http";

/* Endpoints that published websites and outside services call. None of them read the session cookie. */

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "content-type", "access-control-allow-methods": "POST, GET, OPTIONS" };

const zEnquiry = z.object({
  name: z.string().trim().min(1, "Enter your name").max(100),
  email: zEmail.optional().or(z.literal("").transform(() => undefined)), phone: z.string().max(30).optional(),
  message: z.string().trim().max(3000).optional(), topic: z.string().trim().max(60).optional(), page: z.string().max(200).optional(),
  whatsapp: z.string().max(5).optional(), website: z.string().max(500).optional(),
});

route("POST /public/forms/:siteId", { auth: "public", external: true, limit: [20, 600], summary: "Submit an enquiry from a published website" }, async (c) => {
  try {
    const isForm = c.req.headers.get("content-type")?.includes("form");
    const raw = isForm ? Object.fromEntries(await c.req.formData()) : await c.req.json().catch(() => ({}));
    const p = zEnquiry.safeParse(raw);
    if (!p.success) throw badRequest(p.error.issues[0].message);
    const v = p.data;
    if (v.website) return json({ ok: true }, 200, CORS); // The hidden field was filled in: a bot. Say nothing.
    const phone = v.phone && v.phone.trim() !== "+91" ? zPhone.safeParse(/^\d{10}$/.test(v.phone.replace(/\D/g, "")) && !v.phone.trim().startsWith("+") ? `+91${v.phone.replace(/\D/g, "")}` : v.phone) : null;
    if (phone && !phone.success) throw badRequest("Enter your phone number with the country code, for example +91 98765 43210.");
    if (!phone && !v.email) throw badRequest("Add a phone number or an email so we can reply.");
    const db = await getDb();
    const [site] = await db.select({ id: s.sites.id, ws: s.sites.workspaceId, name: s.sites.name, status: s.workspaces.status }).from(s.sites).innerJoin(s.workspaces, eq(s.workspaces.id, s.sites.workspaceId)).where(eq(s.sites.id, c.params.siteId));
    if (!site || site.status !== "active") throw notFound("That website");
    await rateLimit(`form:${site.id}`, 120, 3600);
    await captureLead(site.ws, { name: v.name, email: v.email, phone: phone?.data, message: v.message, category: v.topic, source: "Website", siteId: site.id, whatsapp: v.whatsapp === "yes", evidence: `Ticked the consent box on ${site.name}${v.page ?? ""}, ${new Date().toISOString()}, IP ${c.ip}` });
    if (isForm) return new Response(`<!doctype html><meta charset="utf-8"><title>Sent</title><p style="font:18px system-ui;padding:3rem">Thank you. Your message has been sent.</p>`, { headers: { "content-type": "text/html; charset=utf-8" } });
    return json({ ok: true }, 200, CORS);
  } catch (e) {
    if (e instanceof AppError) return json({ error: { code: e.code, message: e.message } }, e.status, CORS);
    throw e;
  }
});

route("POST /public/views/:siteId", { auth: "public", external: true, limit: [120, 60], summary: "Count a page view" }, async (c) => {
  const b = await c.req.json().catch(() => null);
  if (typeof b?.p !== "string") return json({ ok: true }, 200, CORS);
  const path = b.p.slice(0, 200).replace(/[^\w/.-]/g, ""), lcp = Number.isFinite(b.l) && b.l > 0 && b.l < 60000 ? Math.round(b.l) : 0;
  // No cookie, no IP address and no identifier is stored: only a daily count per page.
  await (await getDb()).execute(sql`
    insert into site_traffic (workspace_id, site_id, day, path, views, lcp_sum, lcp_count)
    select workspace_id, id, current_date, ${path}, 1, ${lcp}, ${lcp ? 1 : 0} from sites where id = ${c.params.siteId}
    on conflict (site_id, day, path) do update set views = site_traffic.views + 1, lcp_sum = site_traffic.lcp_sum + excluded.lcp_sum, lcp_count = site_traffic.lcp_count + excluded.lcp_count`);
  return json({ ok: true }, 200, CORS);
});

route("GET /public/assets/:id", { auth: "public", external: true, limit: [3000, 60], summary: "An image" }, async (c) => {
  const [a] = await (await getDb()).select().from(s.assets).where(eq(s.assets.id, c.params.id));
  if (!a) throw notFound("That image");
  return new Response(Buffer.from(a.data), { headers: { ...CORS, "content-type": a.mime, "cache-control": "public, max-age=31536000, immutable", "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox", "x-content-type-options": "nosniff" } });
});

/** The agency brand for a white-label portal's sign-in page. */
route("GET /public/brand", { auth: "public", external: true, summary: "Branding for this portal address" }, async (c) => {
  const host = c.req.headers.get("host") ?? "";
  const [w] = env.portalHosts.includes(host) ? await (await getDb()).select({ brand: s.workspaces.brand, name: s.workspaces.name }).from(s.workspaces).where(and(eq(s.workspaces.type, "agency"), eq(s.workspaces.status, "active"), sql`${s.workspaces.brand}->>'portalHost' = ${host}`)) : [];
  return { name: w ? w.brand.name || w.name : env.platformName, color: w?.brand.color ?? null, logo: w?.brand.logoAssetId ? `/api/public/assets/${w.brand.logoAssetId}` : null };
});

/* ---------- Webhooks ---------- */

route("POST /webhooks/razorpay", { auth: "public", external: true, limit: [600, 60], summary: "Razorpay events" }, async (c) => { await razorpayWebhook(await c.req.text(), c.req.headers.get("x-razorpay-signature") ?? ""); });
route("POST /webhooks/stripe", { auth: "public", external: true, limit: [600, 60], summary: "Stripe events" }, async (c) => { await stripeWebhook(await c.req.text(), c.req.headers.get("stripe-signature") ?? ""); });
route("GET /webhooks/meta", { auth: "public", external: true, summary: "WhatsApp webhook check" }, async (c) => {
  const q = c.url.searchParams;
  if (q.get("hub.mode") !== "subscribe" || !env.metaVerifyToken || !safeEqual(q.get("hub.verify_token") ?? "", env.metaVerifyToken)) throw new AppError(403, "Bad verify token");
  return new Response(q.get("hub.challenge"), { headers: { "content-type": "text/plain" } });
});
route("POST /webhooks/meta", { auth: "public", external: true, limit: [3000, 60], summary: "WhatsApp events" }, async (c) => { await metaWebhook(await c.req.text(), c.req.headers.get("x-hub-signature-256") ?? ""); });

/* ---------- Operations ---------- */

route("GET /cron/tick", { auth: "public", external: true, summary: "Run due jobs" }, async (c) => {
  if (!env.cronSecret || !safeEqual(c.req.headers.get("authorization") ?? "", `Bearer ${env.cronSecret}`)) throw new AppError(401, "Not allowed");
  return tick();
});
/** Caddy asks this before issuing a certificate, so strangers cannot make us request certificates for any name. */
route("GET /internal/tls", { auth: "public", external: true, summary: "May this host have a certificate?" }, async (c) => {
  const host = (c.url.searchParams.get("domain") ?? "").toLowerCase();
  if (appHosts().includes(host)) return { ok: true };
  const db = await getDb();
  const suffix = `.${env.sitesDomain}`;
  const [hit] = env.sitesDomain && host.endsWith(suffix)
    ? await db.select({ id: s.sites.id }).from(s.sites).where(eq(s.sites.subdomain, host.slice(0, -suffix.length)))
    : await db.select({ id: s.domains.id }).from(s.domains).where(and(eq(s.domains.host, host), eq(s.domains.status, "verified")));
  if (!hit) throw notFound("That host");
  return { ok: true };
});
route("GET /health", { auth: "public", external: true, summary: "Health check" }, async () => { await (await getDb()).execute(sql`select 1`); return { ok: true }; });

route("GET /openapi.json", { auth: "public", summary: "This API, described" }, async () => ({
  openapi: "3.1.0", info: { title: `${env.platformName} API`, version: "1.0.0", description: "Use a workspace API key as a bearer token on /w/{ws} endpoints." }, servers: [{ url: `${env.appUrl}/api` }],
  components: { securitySchemes: { key: { type: "http", scheme: "bearer" } } },
  paths: routes.filter((r) => r.auth === "workspace").reduce<Record<string, Record<string, unknown>>>((acc, r) => {
    const p = r.path.replace(/:(\w+)/g, "{$1}");
    let schema: unknown; try { schema = r.body && z.toJSONSchema(r.body, { io: "input", unrepresentable: "any" }); } catch { schema = {}; }
    (acc[p] ??= {})[r.method.toLowerCase()] = { summary: r.summary, security: [{ key: [] }], ...(r.perm ? { "x-permission": r.perm } : {}), parameters: r.names.map((n) => ({ name: n, in: "path", required: true, schema: { type: "string" } })), ...(schema ? { requestBody: { required: true, content: { "application/json": { schema } } } } : {}), responses: { 200: { description: "Success" } } };
    return acc;
  }, {}),
}));
