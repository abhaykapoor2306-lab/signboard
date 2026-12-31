import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, schema as s, tenant } from "@/db";
import { charged } from "@/billing/credits";
import { env, sitePath, siteUrl } from "@/lib/env";
import { makeImage } from "@/lib/ai";
import { AppError, badRequest, notFound, route, z, zText } from "@/lib/http";
import { randomToken } from "@/lib/crypto";
import { generateSite, rewrite } from "@/sites/generate";
import { THEMES, zSiteDoc } from "@/sites/model";
import { INDUSTRIES, buildFromTemplate } from "@/sites/templates";
import { canonicalOrigin, deployExternal, dnsRecords, getSite, publishToPlatform, refreshLive, saveVersion, unpublish, verifyDomain, zipSite } from "@/sites/publish";
import { renderPage } from "@/sites/render";
import { notify } from "@/lib/notify";

const RESERVED = new Set(["www", "app", "api", "admin", "mail", "sites", "assets", "static", "status", "help", "support", "billing"]);
const zSubdomain = z.string().toLowerCase().regex(/^[a-z0-9](?:[a-z0-9-]{1,38}[a-z0-9])$/, "Use 3 to 40 lowercase letters, numbers or hyphens").refine((v) => !RESERVED.has(v), "That address is reserved");

async function freeSubdomain(name: string) {
  const db = await getDb();
  const base = name.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "site";
  for (const tail of ["", "-" + Math.floor(100 + Math.random() * 900), "-" + randomToken(4).toLowerCase().replace(/[^a-z0-9]/g, "x")]) {
    const v = base + tail;
    if (v.length < 3 || RESERVED.has(v)) continue;
    if (!(await db.select({ id: s.sites.id }).from(s.sites).where(eq(s.sites.subdomain, v))).length) return v;
  }
  throw badRequest("Could not find a free address. Try another name.");
}

const summary = (x: typeof s.sites.$inferSelect) => ({ id: x.id, name: x.name, subdomain: x.subdomain, url: siteUrl(x.subdomain), visit: env.sitesDomain ? siteUrl(x.subdomain) : sitePath(x.subdomain), live: !!x.liveDeploymentId, publishedAt: x.publishedAt, updatedAt: x.updatedAt, hasDraftChanges: !!x.liveDeploymentId && !!x.publishedAt && x.updatedAt > x.publishedAt, theme: x.doc.theme, pages: x.doc.pages.length });

route("GET /w/:ws/sites", { perm: "site.read", summary: "Websites" }, async (c) => ({
  sites: (await c.tenant((tx) => tx.select().from(s.sites).orderBy(desc(s.sites.updatedAt)))).map(summary),
  templates: INDUSTRIES.map((i) => ({ key: i.key, label: i.label, theme: i.theme })),
  themes: Object.values(THEMES),
}));

const zNew = z.object({
  prompt: z.string().trim().max(4000).default(""), name: z.string().trim().max(80).optional(), city: z.string().trim().max(80).optional(),
  phone: z.string().trim().max(30).optional(), email: z.string().trim().max(200).optional(), industry: z.string().max(30).optional(), theme: z.string().max(30).optional(),
});

route("POST /w/:ws/sites/generate", { perm: "site.write", limit: [20, 3600], summary: "Generate a website from a description", body: zNew.extend({ prompt: zText(4000).min(10, "Describe the business in a sentence or two") }) }, async (c) => {
  const started = Date.now();
  const [g] = await c.tenant((tx) => tx.insert(s.generations).values({ workspaceId: c.ws.id, kind: "site", prompt: c.body.prompt, provider: env.anthropicKey ? env.textModel : "template", status: "running" }).returning());
  try {
    // Without an AI key a live platform still builds from the template library, at no charge.
    const free = !env.anthropicKey && !env.sandbox;
    const make = () => generateSite(c.body);
    const { doc, provider } = free ? (await make()).value : await charged(c.ws.id, "site_generate", { actorId: c.actorId, refId: g.id }, make);
    const [site] = await createSite(c.ws.id, doc.business.name, doc, c.actorId, "generated", "Generated from your description");
    await c.tenant((tx) => tx.update(s.generations).set({ status: "succeeded", siteId: site.id, provider, durationMs: Date.now() - started }).where(eq(s.generations.id, g.id)));
    await c.audit("site.generated", site.name);
    return { id: site.id, provider };
  } catch (e) {
    // Running out of credits is not a failed generation, so it stays out of the success rate.
    if (e instanceof AppError && e.status === 402) await c.tenant((tx) => tx.delete(s.generations).where(eq(s.generations.id, g.id)));
    else await c.tenant((tx) => tx.update(s.generations).set({ status: "failed", error: (e as Error).message, durationMs: Date.now() - started }).where(eq(s.generations.id, g.id)));
    throw e;
  }
});

async function createSite(wsId: string, name: string, doc: typeof s.sites.$inferInsert.doc, by: string | null, kind: "generated" | "saved", label: string) {
  const subdomain = await freeSubdomain(name);
  const created = await tenant(wsId, (tx) => tx.insert(s.sites).values({ workspaceId: wsId, name, subdomain, doc }).returning());
  await saveVersion(created[0], kind, label, by);
  return created;
}

route("POST /w/:ws/sites", { perm: "site.write", summary: "Create a website from a template", body: zNew.extend({ name: zText(80), industry: zText(30) }) }, async (c) => {
  const industry = INDUSTRIES.find((i) => i.key === c.body.industry);
  if (!industry) throw badRequest("Choose a template from the list.");
  const doc = zSiteDoc.parse(buildFromTemplate({ ...c.body, city: c.body.city ?? "", industry }));
  const [site] = await createSite(c.ws.id, c.body.name, doc, c.actorId, "saved", "Created from template");
  await c.audit("site.created", site.name);
  return { id: site.id };
});

route("GET /w/:ws/sites/:id", { perm: "site.read", summary: "One website with its content" }, async (c) => {
  const site = await getSite(c.ws.id, c.params.id);
  return { ...summary(site), doc: site.doc, rev: site.rev, settings: site.settings, origin: await canonicalOrigin(site) };
});

route("PUT /w/:ws/sites/:id/doc", { perm: "site.write", summary: "Save the draft", body: z.object({ doc: zSiteDoc, rev: z.number().int() }) }, async (c) => {
  const [row] = await c.tenant((tx) => tx.update(s.sites).set({ doc: c.body.doc, rev: sql`${s.sites.rev} + 1`, updatedAt: new Date() })
    .where(and(eq(s.sites.id, c.params.id), eq(s.sites.rev, c.body.rev))).returning({ rev: s.sites.rev }));
  if (!row) { await getSite(c.ws.id, c.params.id); throw new AppError(409, "Someone else changed this website while you were editing. Reload to get their version.", "conflict"); }
  return row;
});

route("PATCH /w/:ws/sites/:id", {
  perm: "site.write", summary: "Change name, address or indexing",
  body: z.object({ name: zText(80).optional(), subdomain: zSubdomain.optional(), settings: z.object({ index: z.boolean(), robotsExtra: z.string().max(2000).regex(/^((Allow|Disallow|Crawl-delay|User-agent):[^\n]*\n?)*$/i, "Each line must start with Allow:, Disallow:, Crawl-delay: or User-agent:"), notifyEmail: z.email().or(z.literal("")) }).partial().optional() }),
}, async (c) => {
  const site = await getSite(c.ws.id, c.params.id);
  if (c.body.subdomain && c.body.subdomain !== site.subdomain) {
    if (!c.permissions.includes("site.publish")) throw new AppError(403, "Your role cannot change the web address.");
    const db = await getDb();
    if ((await db.select({ id: s.sites.id }).from(s.sites).where(eq(s.sites.subdomain, c.body.subdomain))).length) throw badRequest("That address is taken.");
  }
  const [next] = await c.tenant((tx) => tx.update(s.sites).set({ name: c.body.name, subdomain: c.body.subdomain, settings: c.body.settings ? { ...site.settings, ...c.body.settings } : undefined, updatedAt: site.updatedAt }).where(eq(s.sites.id, site.id)).returning());
  if (c.body.subdomain || c.body.settings) await refreshLive(next);
  await c.audit("site.updated", next.name, { fields: Object.keys(c.body) });
});

route("DELETE /w/:ws/sites/:id", { perm: "site.publish", summary: "Delete a website" }, async (c) => {
  const site = await getSite(c.ws.id, c.params.id);
  await c.tenant((tx) => tx.delete(s.sites).where(eq(s.sites.id, site.id)));
  await c.audit("site.deleted", site.name);
});

/** Full draft preview in its own tab. The sandbox directive keeps it away from the dashboard's session. */
route("GET /w/:ws/sites/:id/preview", { perm: "site.read", summary: "Preview the draft" }, async (c) => {
  const site = await getSite(c.ws.id, c.params.id);
  const page = site.doc.pages.find((p) => p.slug === (c.url.searchParams.get("page") ?? "")) ?? site.doc.pages[0];
  let html = renderPage(site.doc, page, { siteId: site.id, mode: "live", asset: (id) => `/api/public/assets/${id}`, fontBase: "/fonts/", api: env.appUrl, index: false, root: "/__preview/" });
  html = html.replace(/href="\/__preview\/([a-z0-9-]*)\/?(#contact)?"/g, (_, slug, hash) => `href="?page=${slug}${hash ?? ""}"`);
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "content-security-policy": "sandbox allow-scripts allow-forms allow-popups", "cache-control": "no-store" } });
});

/* ---------- Versions ---------- */

route("GET /w/:ws/sites/:id/history", { perm: "site.read", summary: "Versions and deployments" }, async (c) => c.tenant(async (tx) => ({
  versions: await tx.select({ id: s.siteVersions.id, kind: s.siteVersions.kind, label: s.siteVersions.label, createdAt: s.siteVersions.createdAt, by: s.users.name }).from(s.siteVersions).leftJoin(s.users, eq(s.users.id, s.siteVersions.createdBy)).where(eq(s.siteVersions.siteId, c.params.id)).orderBy(desc(s.siteVersions.createdAt)).limit(60),
  deployments: await tx.select().from(s.deployments).where(eq(s.deployments.siteId, c.params.id)).orderBy(desc(s.deployments.createdAt)).limit(30),
})));
route("POST /w/:ws/sites/:id/versions", { perm: "site.write", summary: "Save a named version", body: z.object({ label: zText(80) }) }, async (c) => {
  await saveVersion(await getSite(c.ws.id, c.params.id), "saved", c.body.label, c.actorId);
});
route("POST /w/:ws/sites/:id/versions/:versionId/restore", { perm: "site.publish", summary: "Restore a version to the draft" }, async (c) => {
  const site = await getSite(c.ws.id, c.params.id);
  const [v] = await c.tenant((tx) => tx.select().from(s.siteVersions).where(and(eq(s.siteVersions.id, c.params.versionId), eq(s.siteVersions.siteId, site.id))));
  if (!v) throw notFound("That version");
  await saveVersion(site, "restored", "Before restoring an earlier version", c.actorId);
  await c.tenant((tx) => tx.update(s.sites).set({ doc: v.doc, rev: sql`${s.sites.rev} + 1`, updatedAt: new Date() }).where(eq(s.sites.id, site.id)));
  await c.audit("site.restored", site.name, { version: v.id });
});

/* ---------- Publishing ---------- */

route("POST /w/:ws/sites/:id/publish", { perm: "site.publish", limit: [60, 3600], summary: "Publish", body: z.object({ target: z.enum(["platform", "vercel", "netlify"]).default("platform") }) }, async (c) => {
  const site = await getSite(c.ws.id, c.params.id);
  const out = c.body.target === "platform" ? await publishToPlatform(site, c.actorId) : await deployExternal(site, c.body.target, c.actorId);
  await c.audit("site.published", site.name, { target: c.body.target, url: out.url });
  return out;
});
route("POST /w/:ws/sites/:id/unpublish", { perm: "site.publish", summary: "Take a website offline" }, async (c) => {
  const site = await getSite(c.ws.id, c.params.id);
  await unpublish(site);
  await c.audit("site.unpublished", site.name);
});
route("GET /w/:ws/sites/:id/export", { perm: "site.publish", limit: [20, 3600], summary: "Download the website as a zip" }, async (c) => {
  const site = await getSite(c.ws.id, c.params.id);
  await c.audit("site.exported", site.name);
  // Streamed, because serverless platforms cap the size of a buffered response.
  return new Response(new Blob([Buffer.from(await zipSite(site))]).stream(), { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${site.subdomain}.zip"` } });
});

/* ---------- Domains ---------- */

route("GET /w/:ws/sites/:id/domains", { perm: "site.read", summary: "Custom domains" }, async (c) => ({
  domains: (await c.tenant((tx) => tx.select().from(s.domains).where(eq(s.domains.siteId, c.params.id)).orderBy(s.domains.createdAt))).map((d) => ({ ...d, records: dnsRecords(d) })),
}));
route("POST /w/:ws/sites/:id/domains", { perm: "domain.manage", summary: "Add a custom domain", body: z.object({ host: z.string().trim().toLowerCase().transform((v) => v.replace(/^https?:\/\//, "").replace(/\/.*$/, "")).pipe(z.string().regex(/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/, "Enter a domain such as www.example.com")) }) }, async (c) => {
  const site = await getSite(c.ws.id, c.params.id);
  if (env.sitesDomain && c.body.host.endsWith(env.sitesDomain.replace(/:\d+$/, ""))) throw badRequest("Use the website's address setting for platform addresses.");
  await c.tenant((tx) => tx.insert(s.domains).values({ workspaceId: c.ws.id, siteId: site.id, host: c.body.host, token: randomToken(18) }).onConflictDoNothing());
  await c.audit("domain.added", c.body.host);
});
route("POST /w/:ws/sites/:id/domains/:domainId/verify", { perm: "domain.manage", limit: [60, 600], summary: "Check DNS and connect" }, async (c) => {
  const r = await verifyDomain(await getSite(c.ws.id, c.params.id), c.params.domainId);
  if (r.status === "verified") { await c.audit("domain.verified", c.params.domainId); await notify(c.ws.id, { title: "Domain connected", body: r.note, link: `/w/${c.ws.id}/sites/${c.params.id}/manage` }); }
  return r;
});
route("DELETE /w/:ws/sites/:id/domains/:domainId", { perm: "domain.manage", summary: "Remove a custom domain" }, async (c) => {
  const site = await getSite(c.ws.id, c.params.id);
  await c.tenant((tx) => tx.delete(s.domains).where(and(eq(s.domains.id, c.params.domainId), eq(s.domains.siteId, site.id))));
  await refreshLive(site);
  await c.audit("domain.removed", c.params.domainId);
});

/* ---------- Editor AI and images ---------- */

route("POST /w/:ws/ai/rewrite", { perm: "site.write", limit: [60, 600], summary: "Rewrite a passage", body: z.object({ text: zText(6000), instruction: zText(300), context: z.string().max(400).default("") }) }, async (c) => ({
  text: await charged(c.ws.id, "text_generate", { actorId: c.actorId }, () => rewrite(c.body.text, c.body.instruction, c.body.context)),
}));

route("GET /w/:ws/assets", { perm: "site.read", summary: "Images" }, async (c) => ({
  assets: (await c.tenant((tx) => tx.select({ id: s.assets.id, name: s.assets.name, mime: s.assets.mime, size: s.assets.size, source: s.assets.source }).from(s.assets).orderBy(desc(s.assets.createdAt)).limit(200))).map((a) => ({ ...a, url: `/api/public/assets/${a.id}` })),
}));

const MAGIC: [string, (b: Uint8Array) => boolean][] = [
  ["image/png", (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e], ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8],
  ["image/gif", (b) => b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46], ["image/webp", (b) => b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57 && b[9] === 0x45],
  ["image/avif", (b) => String.fromCharCode(...b.slice(4, 12)).startsWith("ftypavif")],
];
/** The file type is read from its contents, never from what the browser claims. SVG uploads are refused because they can carry scripts. */
route("POST /w/:ws/assets", { perm: "site.write", limit: [120, 3600], summary: "Upload an image (raw body, x-file-name header)" }, async (c) => {
  if (Number(c.req.headers.get("content-length") ?? 0) > 4_000_000) throw new AppError(413, "Images can be up to 4 MB.");
  const data = new Uint8Array(await c.req.arrayBuffer());
  if (data.length > 4_000_000) throw new AppError(413, "Images can be up to 4 MB.");
  const mime = MAGIC.find(([, t]) => t(data))?.[0];
  if (!mime) throw badRequest("Upload a PNG, JPEG, WebP, AVIF or GIF image.");
  const name = decodeURIComponent(c.req.headers.get("x-file-name") ?? "image").slice(0, 120);
  const [a] = await c.tenant((tx) => tx.insert(s.assets).values({ workspaceId: c.ws.id, name, mime, size: data.length, source: "upload", data }).returning({ id: s.assets.id }));
  return { id: a.id, url: `/api/public/assets/${a.id}` };
});
route("POST /w/:ws/assets/generate", { perm: "site.write", limit: [30, 3600], summary: "Generate an image", body: z.object({ prompt: zText(1000), size: z.enum(["1024x1024", "1536x1024", "1024x1536"]).default("1536x1024") }) }, async (c) => {
  const img = await charged(c.ws.id, "image_generate", { actorId: c.actorId }, () => makeImage(c.body.prompt, c.body.size));
  const [a] = await c.tenant((tx) => tx.insert(s.assets).values({ workspaceId: c.ws.id, name: c.body.prompt.slice(0, 80), mime: img.mime, size: img.data.length, source: "ai", prompt: c.body.prompt, data: img.data }).returning({ id: s.assets.id }));
  return { id: a.id, url: `/api/public/assets/${a.id}` };
});
route("DELETE /w/:ws/assets/:id", { perm: "site.write", summary: "Delete an image" }, async (c) => {
  await c.tenant((tx) => tx.delete(s.assets).where(eq(s.assets.id, c.params.id)));
});
