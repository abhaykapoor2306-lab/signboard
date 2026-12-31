import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, rows, schema as s, tenant } from "@/db";
import type { AuditIssue } from "@/db/schema";
import { charged } from "@/billing/credits";
import { env } from "@/lib/env";
import { callProvider, ProviderError } from "@/lib/errors";
import { AppError, badRequest, notFound } from "@/lib/http";
import { every } from "@/lib/jobs";
import { searchAnalytics } from "@/integrations/google";
import { markSync, readSecret } from "@/integrations/store";
import { contrast } from "@/sites/color";
import { assetIds, type Item, type Page, type SiteDoc } from "@/sites/model";
import { canonicalOrigin, type Site } from "@/sites/publish";
import { renderPage } from "@/sites/render";

/* ---------- Audit ---------- */

const textOf = (html: string) => html.replace(/<(script|style|svg|header|footer|form)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/&\w+;/g, " ").replace(/\s+/g, " ").trim();

/** Checks the HTML that visitors and search engines receive, not the editor's data. */
export function auditDoc(doc: SiteDoc, opts: { published: boolean; index: boolean; customDomain: boolean; assetSizes?: Map<string, number> }) {
  const issues: AuditIssue[] = [];
  let checks = 0;
  const check = (ok: boolean, id: string, severity: AuditIssue["severity"], page: string, title: string, fix: string) => { checks++; if (!ok) issues.push({ id, severity, page, title, fix }); };
  const titles = new Map<string, string>(), descs = new Map<string, string>();

  for (const p of doc.pages) {
    const html = renderPage(doc, p, { siteId: "audit", mode: "live", asset: (id) => `/a/${id}`, fontBase: "/fonts/", api: "", origin: "https://example.com" });
    const title = p.seo.title || `${p.title} | ${doc.business.name}`, d = p.seo.description;
    check(title.length <= 60, "title-long", "warning", p.title, `The title is ${title.length} characters and will be cut off in results`, "Shorten it to 60 characters or fewer.");
    check(title.length >= 15, "title-short", "warning", p.title, "The title is very short", "Say what the page offers and where you are.");
    check(!!d, "desc-missing", "error", p.title, "There is no meta description", "Write one or two sentences that would make someone click.");
    if (d) check(d.length >= 50 && d.length <= 160, "desc-length", "notice", p.title, `The meta description is ${d.length} characters`, "Aim for 50 to 160 characters.");
    check(!titles.has(title), "title-dup", "error", p.title, `Same title as ${titles.get(title)}`, "Give each page its own title."); titles.set(title, p.title);
    if (d) { check(!descs.has(d), "desc-dup", "warning", p.title, `Same description as ${descs.get(d)}`, "Describe what is different about this page."); descs.set(d, p.title); }
    const h1 = (html.match(/<h1[ >]/g) ?? []).length;
    check(h1 === 1, "h1", "error", p.title, h1 ? `The page has ${h1} main headings` : "The page has no main heading", "The first section needs a heading.");
    const words = textOf(html).split(" ").filter(Boolean).length;
    if (!p.sections.every((x) => x.type === "contact")) check(words >= 120, "thin", "warning", p.title, `Only ${words} words of content`, "Answer the questions customers usually ask about this topic.");
    check(!!p.seo.jsonLd, "schema", "notice", p.title, "No structured data", "Add it from the Structured data tab.");
    const links = (html.match(/<main[\s\S]*<\/main>/)?.[0].match(/href="\/(?!#)[^"]*"/g) ?? []).length;
    check(links > 0 || p.sections.some((x) => x.type === "contact"), "links", "notice", p.title, "Nothing on the page links to another page", "Add a button or link to a related page.");
    const blanks = p.sections.flatMap((sec) => (sec.type === "gallery" ? ((sec.props.items as Item[]) ?? []).filter((i) => i.image && !i.title) : []));
    check(blanks.length === 0, "alt", "warning", p.title, `${blanks.length} gallery photo${blanks.length === 1 ? " has" : "s have"} no caption`, "Captions also describe the photo to people who cannot see it.");
    const own = assetIds({ ...doc, pages: [p] });
    check(own.length > 0 || p.slug !== "", "photos", "notice", p.title, "The home page uses placeholder artwork", "Add at least one real photo of your business.");
    for (const id of own) { const size = opts.assetSizes?.get(id) ?? 0; check(size < 500_000, "heavy", "warning", p.title, `An image is ${(size / 1e6).toFixed(1)} MB`, "Resize it to about 1600 pixels wide and save as WebP or JPEG."); }
  }
  check(opts.published, "live", "error", "Website", "The website is not published", "Publish it so search engines can find it.");
  check(opts.index, "noindex", "error", "Website", "Search engines are told not to list this website", "Turn on search listing in the website's settings.");
  check(opts.customDomain, "domain", "notice", "Website", "The website uses a platform address", "Connect your own domain to build its reputation.");
  check(!!(doc.business.phone && doc.business.address), "nap", "warning", "Website", "Phone or address is missing", "Local search depends on both. Add them under Business details.");
  check(contrast(doc.theme.text, doc.theme.bg) >= 4.5, "contrast", "warning", "Website", "Text is hard to read on the background", "Choose a darker text colour or a lighter background.");
  const cost = { error: 9, warning: 4, notice: 1 };
  const score = Math.max(0, 100 - issues.reduce((a, i) => a + cost[i.severity], 0));
  return { score, issues: issues.sort((a, b) => cost[b.severity] - cost[a.severity]), passed: checks - issues.length };
}

export async function runAudit(site: Site) {
  return tenant(site.workspaceId, async (tx) => {
    const sizes = await tx.select({ id: s.assets.id, size: s.assets.size }).from(s.assets);
    const [dom] = await tx.select({ id: s.domains.id }).from(s.domains).where(and(eq(s.domains.siteId, site.id), eq(s.domains.status, "verified")));
    const r = auditDoc(site.doc, { published: !!site.liveDeploymentId, index: site.settings.index !== false, customDomain: !!dom, assetSizes: new Map(sizes.map((a) => [a.id, a.size])) });
    const [row] = await tx.insert(s.seoAudits).values({ workspaceId: site.workspaceId, siteId: site.id, ...r }).returning();
    return row;
  });
}

/* ---------- Structured data ---------- */

export function structuredData(doc: SiteDoc, p: Page, origin: string) {
  const b = doc.business, graph: Record<string, unknown>[] = [];
  const url = `${origin}/${p.slug ? p.slug + "/" : ""}`;
  if (p.slug === "" || p.sections.some((x) => x.type === "contact"))
    graph.push({ "@type": b.type || "Organization", "@id": `${origin}/#business`, name: b.name, url: origin, ...(b.tagline ? { description: b.tagline } : {}), ...(b.phone ? { telephone: b.phone } : {}), ...(b.email ? { email: b.email } : {}), ...(b.address ? { address: b.address } : {}) });
  if (p.slug !== "") graph.push({ "@type": "BreadcrumbList", itemListElement: [{ "@type": "ListItem", position: 1, name: "Home", item: `${origin}/` }, { "@type": "ListItem", position: 2, name: p.title, item: url }] });
  const faqs = p.sections.filter((x) => x.type === "faq").flatMap((x) => x.props.items as Item[]).filter((i) => i.title && i.text);
  if (faqs.length) graph.push({ "@type": "FAQPage", mainEntity: faqs.map((i) => ({ "@type": "Question", name: i.title, acceptedAnswer: { "@type": "Answer", text: i.text } })) });
  return JSON.stringify({ "@context": "https://schema.org", "@graph": graph }, null, 2);
}
export async function suggestStructuredData(site: Site) {
  const origin = await canonicalOrigin(site);
  return site.doc.pages.map((p) => { const jsonLd = structuredData(site.doc, p, origin); return { pageId: p.id, page: p.title, jsonLd, current: p.seo.jsonLd === jsonLd }; });
}
export async function applyFix(site: Site, pageId: string) {
  const page = site.doc.pages.find((p) => p.id === pageId);
  if (!page) throw notFound("That page");
  const jsonLd = structuredData(site.doc, page, await canonicalOrigin(site));
  const doc = { ...site.doc, pages: site.doc.pages.map((p) => (p.id === pageId ? { ...p, seo: { ...p.seo, jsonLd } } : p)) };
  const [row] = await tenant(site.workspaceId, (tx) => tx.update(s.sites).set({ doc, rev: sql`${s.sites.rev} + 1`, updatedAt: new Date() }).where(and(eq(s.sites.id, site.id), eq(s.sites.rev, site.rev))).returning({ rev: s.sites.rev }));
  if (!row) throw new AppError(409, "The website changed a moment ago. Try again.");
  return row;
}

/* ---------- Keyword positions ---------- */

const COUNTRY: Record<string, string> = { in: "India", us: "United States", gb: "United Kingdom", ae: "United Arab Emirates", sg: "Singapore", au: "Australia", ca: "Canada", de: "Germany", fr: "France" };

export async function checkKeywords(site: Site, actorId: string | null) {
  const list = await tenant(site.workspaceId, (tx) => tx.select().from(s.seoKeywords).where(eq(s.seoKeywords.siteId, site.id)));
  if (!list.length) throw badRequest("Add a keyword first.");
  const host = new URL(await canonicalOrigin(site)).hostname.replace(/^www\./, "");
  const search = await readSecret(site.workspaceId, "search_console");
  const day = new Date().toISOString().slice(0, 10);

  let find: (k: (typeof list)[number]) => Promise<number | null>, source: string, costMicros = 0;
  if (env.dataForSeoAuth) {
    source = "DataForSEO"; costMicros = 2000;
    find = async (k) => {
      const r = await callProvider("DataForSEO", "https://api.dataforseo.com/v3/serp/google/organic/live/regular", { method: "POST", timeoutMs: 60_000, headers: { authorization: `Basic ${env.dataForSeoAuth}`, "content-type": "application/json" }, body: JSON.stringify([{ keyword: k.phrase, location_name: COUNTRY[k.country] ?? "India", language_code: "en", depth: 100 }]) });
      const task = r.tasks?.[0];
      if (task?.status_code !== 20000) throw new ProviderError("DataForSEO", 502, `DataForSEO: ${task?.status_message ?? "no result"}`);
      const hit = (task.result?.[0]?.items ?? []).find((i: { type: string; domain?: string }) => i.type === "organic" && i.domain?.replace(/^www\./, "") === host);
      return hit?.rank_group ?? null;
    };
  } else if (search && !search.sandbox) {
    source = "Search Console average";
    const q = await searchAnalytics(site.workspaceId, "query");
    find = async (k) => q.find((x) => x.keys[0] === k.phrase)?.position ?? null;
  } else if (env.sandbox) {
    source = "sandbox";
    find = async (k) => { let h = 7; for (const ch of k.phrase + day) h = (h * 31 + ch.charCodeAt(0)) % 997; return 3 + (h % 40); };
  } else throw new AppError(503, "Connect Search Console, or ask the platform administrator to add a keyword data provider.", "not_configured");

  for (const k of list) await charged(site.workspaceId, "keyword_check", { actorId, refId: k.id, note: k.phrase }, async () => {
    const position = await find(k);
    await tenant(site.workspaceId, (tx) => tx.insert(s.seoRanks).values({ workspaceId: site.workspaceId, keywordId: k.id, day, position, source }).onConflictDoUpdate({ target: [s.seoRanks.keywordId, s.seoRanks.day], set: { position, source } }));
    return { value: null, costMicros, provider: source };
  });
  return { checked: list.length, source };
}

/* ---------- Search Console and traffic ---------- */

export async function syncSearch(wsId: string, siteId: string) {
  const link = await readSecret(wsId, "search_console");
  if (!link) throw badRequest("Connect Search Console in Settings first.");
  if (link.sandbox) return loadSandboxSearch(wsId, siteId);
  try {
    const daily = await searchAnalytics(wsId, "date", 90);
    if (daily.length) await tenant(wsId, (tx) => tx.insert(s.seoDaily).values(daily.map((r) => ({ workspaceId: wsId, siteId, day: r.keys[0], clicks: r.clicks, impressions: r.impressions, position: r.position }))).onConflictDoUpdate({ target: [s.seoDaily.siteId, s.seoDaily.day], set: { clicks: sql`excluded.clicks`, impressions: sql`excluded.impressions`, position: sql`excluded.position` } }));
    await markSync(wsId, "search_console", null);
  } catch (e) { await markSync(wsId, "search_console", (e as Error).message); throw e; }
}

export async function loadSandboxSearch(wsId: string, only?: string) {
  const sites = await tenant(wsId, (tx) => tx.select({ id: s.sites.id }).from(s.sites).where(only ? eq(s.sites.id, only) : undefined));
  for (const site of sites) await tenant(wsId, (tx) => tx.insert(s.seoDaily).values(Array.from({ length: 60 }, (_, i) => {
    const n = 60 - i, wave = Math.sin(i / 3.2) * 4 + ((i * 7) % 5);
    const impressions = Math.round(120 + i * 5 + wave * 9);
    return { workspaceId: wsId, siteId: site.id, day: new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10), impressions, clicks: Math.max(0, Math.round(impressions * 0.035 + wave / 2)), position: +(26 - i * 0.16 + wave / 6).toFixed(1) };
  })).onConflictDoNothing());
}

every("search-console", 24 * 60, async () => {
  const db = await getDb();
  const list = await db.select({ ws: s.integrations.workspaceId, site: s.sites.id }).from(s.integrations).innerJoin(s.sites, eq(s.sites.workspaceId, s.integrations.workspaceId)).where(and(eq(s.integrations.provider, "search_console"), eq(s.integrations.sandbox, false), sql`${s.integrations.meta} ? 'account'`));
  for (const l of list) await syncSearch(l.ws, l.site).catch(() => {});
});

export async function seoOverview(site: Site) {
  const search = await readSecret(site.workspaceId, "search_console");
  return tenant(site.workspaceId, async (tx) => ({
    audits: await tx.select().from(s.seoAudits).where(eq(s.seoAudits.siteId, site.id)).orderBy(desc(s.seoAudits.createdAt)).limit(12),
    keywords: rows<{ id: string; phrase: string; country: string; position: number | null; previous: number | null; source: string | null; day: string | null }>(await tx.execute(sql`
      select k.id, k.phrase, k.country, r.position, p.position as previous, r.source, r.day::text as day from seo_keywords k
      left join lateral (select * from seo_ranks where keyword_id = k.id order by day desc limit 1) r on true
      left join lateral (select * from seo_ranks where keyword_id = k.id and day < r.day order by day desc limit 1) p on true
      where k.site_id = ${site.id} order by r.position nulls last, k.phrase`)),
    search: { connected: !!search, sandbox: search?.sandbox ?? false, account: search?.meta.account ?? null, daily: await tx.select().from(s.seoDaily).where(eq(s.seoDaily.siteId, site.id)).orderBy(s.seoDaily.day) },
    traffic: rows<{ day: string; views: number; lcp: number | null }>(await tx.execute(sql`select day::text, sum(views)::int as views, (sum(lcp_sum) / nullif(sum(lcp_count), 0))::int as lcp from site_traffic where site_id = ${site.id} and day > current_date - 30 group by day order by day`)),
    topPages: rows<{ path: string; views: number }>(await tx.execute(sql`select path, sum(views)::int as views from site_traffic where site_id = ${site.id} and day > current_date - 30 group by path order by 2 desc limit 8`)),
    pages: site.doc.pages.map((p) => ({ id: p.id, title: p.title, slug: p.slug, seo: p.seo })),
    settings: site.settings, live: !!site.liveDeploymentId,
  }));
}
