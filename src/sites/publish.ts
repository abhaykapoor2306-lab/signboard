import { readFile } from "node:fs/promises";
import { resolveCname, resolveTxt } from "node:dns/promises";
import { join } from "node:path";
import { and, desc, eq, inArray, lt, sql, type SQL } from "drizzle-orm";
import { strToU8, zipSync } from "fflate";
import { getDb, schema as s, tenant } from "@/db";
import { env, sitePath, siteUrl } from "@/lib/env";
import { callProvider } from "@/lib/errors";
import { AppError, badRequest, notFound } from "@/lib/http";
import { every } from "@/lib/jobs";
import { readSecret, saveMeta } from "@/integrations/store";
import { FONTS, assetIds, type SiteDoc } from "./model";
import { renderSite } from "./render";

export type Site = typeof s.sites.$inferSelect;

export async function getSite(wsId: string, siteId: string): Promise<Site> {
  const [site] = await tenant(wsId, (tx) => tx.select().from(s.sites).where(eq(s.sites.id, siteId)));
  if (!site) throw notFound("That website");
  return site;
}

/** The address search engines should treat as the real one: a verified custom domain if there is one. */
export async function canonicalOrigin(site: Site) {
  const [d] = await tenant(site.workspaceId, (tx) => tx.select().from(s.domains).where(and(eq(s.domains.siteId, site.id), eq(s.domains.status, "verified"))).orderBy(s.domains.verifiedAt).limit(1));
  return d ? `https://${d.host}` : siteUrl(site.subdomain);
}

export async function saveVersion(site: Site, kind: typeof s.siteVersions.$inferInsert.kind, label: string, by: string | null, doc = site.doc) {
  await tenant(site.workspaceId, (tx) => tx.insert(s.siteVersions).values({ workspaceId: site.workspaceId, siteId: site.id, kind, label, doc, createdBy: by }));
}

/** Render every page, store the files, then switch traffic over in one update. Visitors never see a half-published site. */
export async function publishToPlatform(site: Site, by: string | null, doc: SiteDoc = site.doc, record = true) {
  const started = Date.now();
  const origin = await canonicalOrigin(site);
  const [dep] = await tenant(site.workspaceId, (tx) => tx.insert(s.deployments).values({ workspaceId: site.workspaceId, siteId: site.id, target: "platform", status: "building", createdBy: by, url: origin }).returning());
  try {
    const files = renderSite(doc, {
      siteId: site.id, asset: (id) => `/api/public/assets/${id}`, fontBase: "/fonts/", api: "", origin,
      index: site.settings.index !== false, robotsExtra: site.settings.robotsExtra,
      base: origin === siteUrl(site.subdomain) ? sitePath(site.subdomain) : "/",
    });
    await tenant(site.workspaceId, async (tx) => {
      await tx.insert(s.deploymentFiles).values(files.map((f) => ({ ...f, workspaceId: site.workspaceId, deploymentId: dep.id })));
      await tx.update(s.deployments).set({ status: "superseded" }).where(and(eq(s.deployments.siteId, site.id), eq(s.deployments.target, "platform"), eq(s.deployments.status, "live")));
      await tx.update(s.deployments).set({ status: "live", durationMs: Date.now() - started }).where(eq(s.deployments.id, dep.id));
      await tx.update(s.sites).set({ liveDeploymentId: dep.id, publishedAt: new Date() }).where(eq(s.sites.id, site.id));
      // Files of old deployments can always be rebuilt from their version, so only recent ones are kept.
      const old = await tx.select({ id: s.deployments.id }).from(s.deployments).where(and(eq(s.deployments.siteId, site.id), eq(s.deployments.status, "superseded"))).orderBy(desc(s.deployments.createdAt)).offset(3);
      if (old.length) await tx.delete(s.deploymentFiles).where(inArray(s.deploymentFiles.deploymentId, old.map((o) => o.id)));
    });
    if (record) await saveVersion(site, "published", "Published", by, doc);
    return { id: dep.id, url: origin };
  } catch (e) {
    await tenant(site.workspaceId, (tx) => tx.update(s.deployments).set({ status: "failed", error: (e as Error).message, durationMs: Date.now() - started }).where(eq(s.deployments.id, dep.id)));
    throw e;
  }
}

export async function unpublish(site: Site) {
  await tenant(site.workspaceId, async (tx) => {
    await tx.update(s.sites).set({ liveDeploymentId: null }).where(eq(s.sites.id, site.id));
    await tx.update(s.deployments).set({ status: "superseded" }).where(and(eq(s.deployments.siteId, site.id), eq(s.deployments.status, "live")));
  });
}

/* ---------- Export and external hosting ---------- */

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/gif": "gif", "image/avif": "avif", "image/svg+xml": "svg" };

/** A self-contained copy of the site: pages, images and fonts, with relative links. */
export async function bundle(site: Site, origin?: string): Promise<Record<string, Uint8Array>> {
  const ids = assetIds(site.doc);
  const files = ids.length ? await tenant(site.workspaceId, (tx) => tx.select().from(s.assets).where(inArray(s.assets.id, ids))) : [];
  const path = new Map(files.map((a) => [a.id, `assets/${a.id}.${EXT[a.mime] ?? "bin"}`]));
  const out: Record<string, Uint8Array> = {};
  for (const a of files) out[path.get(a.id)!] = new Uint8Array(a.data);
  for (const k of new Set([site.doc.theme.head, site.doc.theme.body])) out[`fonts/${FONTS[k].file}`] = new Uint8Array(await readFile(join(process.cwd(), "public/fonts", FONTS[k].file)));
  for (const f of renderSite(site.doc, { siteId: site.id, asset: (id) => path.get(id) ?? "", fontBase: "fonts/", api: env.appUrl, origin, index: site.settings.index !== false, relative: true })) out[f.path] = strToU8(f.body);
  return out;
}
export const zipSite = async (site: Site) => zipSync(await bundle(site), { level: 6 });

export async function deployExternal(site: Site, target: "vercel" | "netlify", by: string | null) {
  const started = Date.now();
  const link = await readSecret<{ token: string; teamId?: string }>(site.workspaceId, target);
  if (!link) throw badRequest(`Connect ${target === "vercel" ? "Vercel" : "Netlify"} in Settings first.`);
  const [dep] = await tenant(site.workspaceId, (tx) => tx.insert(s.deployments).values({ workspaceId: site.workspaceId, siteId: site.id, target, status: "building", createdBy: by }).returning());
  try {
    let url: string;
    if (link.sandbox) url = `https://${site.subdomain}.${target}.example`;
    else if (target === "vercel") {
      const files = Object.entries(await bundle(site)).map(([file, data]) => ({ file, data: Buffer.from(data).toString("base64"), encoding: "base64" }));
      const r = await callProvider("Vercel", `https://api.vercel.com/v13/deployments?skipAutoDetectionConfirmation=1${link.secret.teamId ? `&teamId=${link.secret.teamId}` : ""}`, {
        method: "POST", timeoutMs: 120_000, headers: { authorization: `Bearer ${link.secret.token}`, "content-type": "application/json" },
        body: JSON.stringify({ name: site.subdomain, target: "production", files, projectSettings: { framework: null } }),
      });
      url = `https://${r.alias?.[0] ?? r.url}`;
    } else {
      const auth = { authorization: `Bearer ${link.secret.token}` };
      let netlifyId = link.meta[`site:${site.id}`];
      if (!netlifyId) {
        netlifyId = (await callProvider("Netlify", "https://api.netlify.com/api/v1/sites", { method: "POST", headers: { ...auth, "content-type": "application/json" }, body: JSON.stringify({ name: `${site.subdomain}-${site.id.slice(0, 6)}` }) })).id;
        await saveMeta(site.workspaceId, "netlify", { [`site:${site.id}`]: netlifyId });
      }
      const r = await callProvider("Netlify", `https://api.netlify.com/api/v1/sites/${netlifyId}/deploys`, { method: "POST", timeoutMs: 120_000, headers: { ...auth, "content-type": "application/zip" }, body: Buffer.from(await zipSite(site)) });
      url = r.ssl_url ?? r.url;
    }
    await tenant(site.workspaceId, (tx) => tx.update(s.deployments).set({ status: "live", url, durationMs: Date.now() - started }).where(eq(s.deployments.id, dep.id)));
    return { id: dep.id, url };
  } catch (e) {
    await tenant(site.workspaceId, (tx) => tx.update(s.deployments).set({ status: "failed", error: (e as Error).message, durationMs: Date.now() - started }).where(eq(s.deployments.id, dep.id)));
    throw e;
  }
}

/* ---------- Domains ---------- */

export const dnsRecords = (d: { host: string; token: string }) => [
  { type: "TXT", name: `_signboard.${d.host}`, value: `signboard=${d.token}`, why: "Proves you own the domain" },
  { type: d.host.split(".").length === 2 ? "ALIAS or ANAME" : "CNAME", name: d.host, value: env.sitesDomain ? `sites.${env.sitesDomain.replace(/:\d+$/, "")}` : "cname.vercel-dns.com", why: "Sends visitors here" },
];

export async function verifyDomain(site: Site, domainId: string) {
  const [d] = await tenant(site.workspaceId, (tx) => tx.select().from(s.domains).where(and(eq(s.domains.id, domainId), eq(s.domains.siteId, site.id))));
  if (!d) throw notFound("That domain");
  const txt = (await resolveTxt(`_signboard.${d.host}`).catch(() => [])).map((r) => r.join(""));
  if (!txt.includes(`signboard=${d.token}`)) {
    const note = "The TXT record is not visible yet. New DNS records can take up to an hour.";
    await tenant(site.workspaceId, (tx) => tx.update(s.domains).set({ note }).where(eq(s.domains.id, d.id)));
    return { status: "pending", note };
  }
  const cname = await resolveCname(d.host).catch(() => [] as string[]);
  const note = cname.length || d.host.split(".").length === 2 ? "Verified. The certificate is issued on the first visit." : "Ownership is proven. Add the CNAME record to send visitors here.";
  if (env.vercelToken && env.vercelProjectId)
    await callProvider("Vercel", `https://api.vercel.com/v10/projects/${env.vercelProjectId}/domains${env.vercelTeamId ? `?teamId=${env.vercelTeamId}` : ""}`, { method: "POST", headers: { authorization: `Bearer ${env.vercelToken}`, "content-type": "application/json" }, body: JSON.stringify({ name: d.host }) }).catch((e) => { if (e.status !== 409) throw e; });
  try {
    await tenant(site.workspaceId, (tx) => tx.update(s.domains).set({ status: "verified", verifiedAt: new Date(), note }).where(eq(s.domains.id, d.id)));
  } catch { throw new AppError(409, "This domain is already live on another website here."); }
  await refreshLive(site);
  return { status: "verified", note };
}

/** Re-render the last published content, for when only the address or indexing changed. Drafts stay drafts. */
export async function refreshLive(site: Site) {
  if (!site.liveDeploymentId) return;
  const [v] = await tenant(site.workspaceId, (tx) => tx.select().from(s.siteVersions).where(and(eq(s.siteVersions.siteId, site.id), eq(s.siteVersions.kind, "published"))).orderBy(desc(s.siteVersions.createdAt)).limit(1));
  if (v) await publishToPlatform(site, null, v.doc, false);
}

/* ---------- Serving ---------- */

const SITE_HEADERS = {
  "cache-control": "public, max-age=0, s-maxage=60, stale-while-revalidate=600",
  "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin",
  "content-security-policy": "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self'; base-uri 'none'",
};
const plain = (status: number, text: string) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${text}</title><body style="font:18px/1.5 system-ui;display:grid;place-items:center;min-height:90vh;margin:0 24px;text-align:center"><p>${text}</p>`, { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });

/** Answer a visitor on a platform subdomain or a customer's own domain. */
export async function serveHost(host: string, path: string): Promise<Response> {
  const sub = env.sitesDomain && host.endsWith(`.${env.sitesDomain}`) ? host.slice(0, -env.sitesDomain.length - 1) : null;
  return serve(sub ? eq(s.sites.subdomain, sub)
    : eq(s.sites.id, sql`(select site_id from domains where host = ${host.replace(/:\d+$/, "")} and status = 'verified' limit 1)`), path, SITE_HEADERS);
}

/**
 * Answer a visitor at /s/<name>. The page shares the dashboard's host here, so the sandbox directive gives
 * it an origin of its own: it cannot read the dashboard's cookies or call its API as the visitor.
 */
export async function servePath(name: string, path: string): Promise<Response> {
  return serve(eq(s.sites.subdomain, name), path, { ...SITE_HEADERS, "content-security-policy": "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation; base-uri 'none'" });
}

const isPathUrl = (url: string) => new URL(url).pathname.startsWith("/s/");

async function serve(siteId: SQL, path: string, headers: Record<string, string>): Promise<Response> {
  const db = await getDb();
  const find = async () => (await db.select({ site: s.sites, live: s.sites.liveDeploymentId, url: s.deployments.url, status: s.workspaces.status }).from(s.sites)
    .innerJoin(s.workspaces, eq(s.workspaces.id, s.sites.workspaceId)).leftJoin(s.deployments, eq(s.deployments.id, s.sites.liveDeploymentId)).where(siteId))[0];
  let site = await find();
  if (!site?.live) return plain(404, "There is no website at this address yet.");
  if (site.status !== "active") return plain(503, "This website is not available right now.");

  // Links are written for one address style. If SITES_DOMAIN was added or removed since, render once more.
  if (site.url && isPathUrl(site.url) !== isPathUrl(await canonicalOrigin(site.site))) {
    await refreshLive(site.site);
    site = await find();
    if (!site?.live) return plain(404, "There is no website at this address yet.");
  }

  const clean = path.replace(/^\/+|\/+$/g, "");
  const wanted = /\.\w+$/.test(clean) ? [clean] : [clean ? `${clean}/index.html` : "index.html"];
  const files = await db.select().from(s.deploymentFiles).where(and(eq(s.deploymentFiles.deploymentId, site.live), inArray(s.deploymentFiles.path, [...wanted, "404.html"])));
  const file = files.find((f) => f.path === wanted[0]);
  const out = file ?? files.find((f) => f.path === "404.html");
  if (!out) return plain(404, "This page does not exist.");
  return new Response(out.body, { status: file ? 200 : 404, headers: { ...headers, "content-type": out.contentType, etag: `"${site.live}"` } });
}

/* ---------- Nightly backup ---------- */

every("site-backups", 24 * 60, async () => {
  const db = await getDb();
  // Only sites that changed since their last version.
  const changed = await db.select().from(s.sites).where(sql`sites.updated_at > coalesce((select max(created_at) from site_versions v where v.site_id = sites.id), 'epoch')`);
  for (const site of changed) await saveVersion(site, "backup", "Nightly backup", null);
  await db.delete(s.siteVersions).where(and(eq(s.siteVersions.kind, "backup"), lt(s.siteVersions.createdAt, new Date(Date.now() - 30 * 86400_000))));
});
