import { desc, eq, ilike, or, sql } from "drizzle-orm";
import { getDb, rows, schema as s } from "@/db";
import { PACKS, USD_PER, type Currency } from "@/billing/catalog";
import { adjust } from "@/billing/credits";
import { refund } from "@/billing/payments";
import { badRequest, notFound, route, z, zEmail, zText } from "@/lib/http";

/** The PRD's success metrics, each computed from recorded events. */
export async function metrics(days: number) {
  const db = await getDb();
  const one = async <T>(q: ReturnType<typeof sql>) => rows<T>(await db.execute(q))[0];
  const all = async <T>(q: ReturnType<typeof sql>) => rows<T>(await db.execute(q));
  const usd = sql.join(Object.entries(USD_PER).map(([k, v]) => sql`when ${k} then ${v}::float8`), sql` `);
  const net = sql`(net_minor - round(refunded_minor * net_minor::numeric / nullif(net_minor + tax_minor, 0)))::float8 / 100 * (case currency ${usd} else 0 end)`;
  const since = sql`now() - make_interval(days => ${days})`, before = sql`now() - make_interval(days => ${days * 2})`;
  const gen = await one<{ total: number; ok: number; p50: number | null; p95: number | null }>(sql`select count(*)::int total, count(*) filter (where status = 'succeeded')::int ok, (percentile_cont(0.5) within group (order by duration_ms) filter (where status = 'succeeded'))::int p50, (percentile_cont(0.95) within group (order by duration_ms) filter (where status = 'succeeded'))::int p95 from generations where kind = 'site' and status <> 'running' and created_at > ${since}`);
  const pub = await one<{ total: number; ok: number }>(sql`select count(*)::int total, count(*) filter (where status in ('live','superseded'))::int ok from deployments where status <> 'building' and created_at > ${since}`);
  const money = await one<{ paying: number; revenue: number }>(sql`select count(distinct workspace_id)::int paying, coalesce(sum(${net}), 0)::float8 revenue from payments where status in ('paid','refunded') and paid_at > ${since}`);
  const kept = await one<{ earlier: number; kept: number }>(sql`with prev as (select distinct workspace_id from payments where status = 'paid' and paid_at > ${before} and paid_at <= ${since}) select count(*)::int earlier, count(*) filter (where exists (select 1 from ledger l where l.workspace_id = prev.workspace_id and l.created_at > ${since} and l.kind in ('usage','purchase')))::int kept from prev`);
  const misc = await one<{ credits: number; leads: number; cost: number; agencies: number; clients: number; newclients: number; users: number; workspaces: number; sites: number }>(sql`select
    (select coalesce(-sum(credits),0)::int from ledger where feature is not null and created_at > ${since}) credits, (select count(*)::int from leads where created_at > ${since}) leads,
    (select coalesce(sum(cost_micros),0)::float8 / 1e6 from provider_costs where created_at > ${since}) cost, (select count(*)::int from workspaces where type = 'agency' and status = 'active') agencies,
    (select count(*)::int from workspaces where parent_id is not null and status = 'active') clients, (select count(*)::int from workspaces where parent_id is not null and created_at > ${since}) newclients,
    (select count(*)::int from users where status = 'active') users, (select count(*)::int from workspaces where status = 'active') workspaces, (select count(*)::int from sites where live_deployment_id is not null) sites`);
  const monthly = (money.revenue * 30) / days;
  return {
    days, generation: gen, publishing: pub, payingWorkspaces: money.paying, revenueUsd: money.revenue, monthlyRevenueUsd: monthly,
    revenuePerWorkspaceUsd: money.paying ? monthly / money.paying : null, retention: kept, credits: misc.credits, leads: misc.leads, providerCostUsd: misc.cost,
    grossMargin: money.revenue > 0 ? (money.revenue - misc.cost) / money.revenue : null, agencies: misc.agencies, agencyClients: misc.clients, newAgencyClients: misc.newclients,
    users: misc.users, workspaces: misc.workspaces, liveSites: misc.sites,
    creditsByDay: await all<{ day: string; n: number }>(sql`select to_char(d,'YYYY-MM-DD') as day, coalesce(-sum(l.credits),0)::int n from generate_series(date_trunc('day', ${since}) + interval '1 day', date_trunc('day', now()), interval '1 day') d left join ledger l on date_trunc('day', l.created_at) = d and l.feature is not null group by 1 order by 1`),
    byFeature: await all<{ feature: string; label: string; credits: number }>(sql`select l.feature, p.label, (-sum(l.credits))::int credits from ledger l left join feature_prices p on p.feature = l.feature where l.feature is not null and l.created_at > ${since} group by 1, 2 order by 3 desc`),
  };
}

route("GET /admin/metrics", { auth: "ops", summary: "Platform metrics", query: z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }) }, async (c) => metrics(c.query.days));

const like = (q: string) => `%${q.replace(/[%_\\]/g, "\\$&")}%`;
const zQ = z.object({ q: z.string().max(100).default("") });

route("GET /admin/workspaces", { auth: "ops", summary: "All workspaces", query: zQ }, async (c) => ({
  workspaces: await (await getDb()).select({
    id: s.workspaces.id, name: s.workspaces.name, type: s.workspaces.type, status: s.workspaces.status, currency: s.workspaces.currency, createdAt: s.workspaces.createdAt,
    parent: sql<string | null>`(select name from workspaces p where p.id = workspaces.parent_id)`, balance: sql<number>`coalesce((select balance from wallets w where w.workspace_id = workspaces.id), 0)`,
    owner: sql<string | null>`(select u.email from memberships m join users u on u.id = m.user_id where m.workspace_id = workspaces.id and m.role in ('agency_owner','business_owner') limit 1)`, sites: sql<number>`(select count(*)::int from sites x where x.workspace_id = workspaces.id)`,
  }).from(s.workspaces).where(c.query.q ? ilike(s.workspaces.name, like(c.query.q)) : undefined).orderBy(desc(s.workspaces.createdAt)).limit(200),
}));
route("PATCH /admin/workspaces/:id", { demoLocked: true, auth: "ops", summary: "Suspend or reactivate a workspace", body: z.object({ status: z.enum(["active", "suspended"]), reason: zText(300) }) }, async (c) => {
  const [w] = await (await getDb()).update(s.workspaces).set({ status: c.body.status }).where(sql`${s.workspaces.id} = ${c.params.id} and status in ('active','suspended')`).returning();
  if (!w) throw notFound("That workspace");
  await c.audit(`admin.workspace_${c.body.status}`, w.name, { workspace: w.id, reason: c.body.reason });
});
route("POST /admin/workspaces/:id/credits", { auth: "super", summary: "Adjust a balance", body: z.object({ credits: z.number().int().min(-1e6).max(1e6).refine((v) => v !== 0, "Enter a number other than zero"), note: zText(300) }) }, async (c) => {
  const r = await adjust(c.params.id, c.body.credits, c.body.note, c.user.id);
  await c.audit("admin.credits_adjusted", c.params.id, c.body);
  return { balance: r.balance };
});

route("GET /admin/users", { auth: "ops", summary: "All people", query: zQ }, async (c) => ({
  users: await (await getDb()).select({ id: s.users.id, name: s.users.name, email: s.users.email, status: s.users.status, platformRole: s.users.platformRole, verified: sql<boolean>`${s.users.emailVerifiedAt} is not null`, createdAt: s.users.createdAt })
    .from(s.users).where(c.query.q ? or(ilike(s.users.email, like(c.query.q)), ilike(s.users.name, like(c.query.q))) : undefined).orderBy(desc(s.users.createdAt)).limit(200),
}));
route("PATCH /admin/users/:id", { demoLocked: true, auth: "ops", summary: "Suspend or reactivate a person", body: z.object({ status: z.enum(["active", "suspended"]), reason: zText(300) }) }, async (c) => {
  if (c.params.id === c.user.id) throw badRequest("You cannot suspend yourself.");
  const db = await getDb();
  const [t] = await db.select().from(s.users).where(eq(s.users.id, c.params.id));
  if (!t || t.status === "deleted") throw notFound("That person");
  if (t.platformRole && c.user.platformRole !== "super_admin") throw badRequest("Only a super administrator can suspend platform staff.");
  await db.update(s.users).set({ status: c.body.status }).where(eq(s.users.id, t.id));
  if (c.body.status === "suspended") await db.delete(s.sessions).where(eq(s.sessions.userId, t.id));
  await c.audit(`admin.user_${c.body.status}`, t.email, { reason: c.body.reason });
});
route("PUT /admin/staff", { demoLocked: true, auth: "super", summary: "Grant or remove a platform role", body: z.object({ email: zEmail, role: z.enum(["super_admin", "ops_admin"]).nullable() }) }, async (c) => {
  if (c.body.email === c.user.email) throw badRequest("Ask another super administrator to change your own role.");
  const [u] = await (await getDb()).update(s.users).set({ platformRole: c.body.role }).where(eq(s.users.email, c.body.email)).returning();
  if (!u) throw notFound("That person");
  await c.audit("admin.role_changed", u.email, { role: c.body.role });
});

route("GET /admin/payments", { auth: "ops", summary: "Payments" }, async () => ({
  payments: await (await getDb()).select({ p: s.payments, name: s.workspaces.name }).from(s.payments).innerJoin(s.workspaces, eq(s.workspaces.id, s.payments.workspaceId)).orderBy(desc(s.payments.createdAt)).limit(200).then((r) => r.map((x) => ({ ...x.p, workspace: x.name, pack: PACKS.find((k) => k.id === x.p.packId)?.name }))),
}));
route("POST /admin/payments/:id/refund", { auth: "super", summary: "Refund a payment", body: z.object({ credits: z.number().int().positive(), note: zText(300) }) }, async (c) => {
  await refund(c.params.id, c.body.credits, c.body.note, c.user.id);
  await c.audit("admin.payment_refunded", c.params.id, c.body);
});

route("GET /admin/system", { auth: "ops", summary: "Errors, jobs, held mail, prices and staff activity" }, async () => {
  const db = await getDb();
  return {
    errors: await db.select().from(s.errorEvents).orderBy(desc(s.errorEvents.createdAt)).limit(50),
    jobs: rows<{ type: string; status: string; n: number }>(await db.execute(sql`select type, status, count(*)::int n from jobs where created_at > now() - interval '7 days' group by 1, 2 order by 1`)),
    failedJobs: await db.select().from(s.jobs).where(eq(s.jobs.status, "failed")).orderBy(desc(s.jobs.createdAt)).limit(20),
    emails: await db.select().from(s.emails).orderBy(desc(s.emails.createdAt)).limit(30).then((r) => r.map((e) => ({ ...e, body: undefined }))),
    prices: await db.select().from(s.featurePrices).orderBy(desc(s.featurePrices.credits)),
    activity: await db.select().from(s.auditLogs).where(sql`${s.auditLogs.action} like 'admin.%'`).orderBy(desc(s.auditLogs.createdAt)).limit(50),
  };
});
route("PUT /admin/prices/:feature", { auth: "super", summary: "Change what a feature costs", body: z.object({ credits: z.number().int().min(0).max(10000) }) }, async (c) => {
  const [p] = await (await getDb()).update(s.featurePrices).set({ credits: c.body.credits }).where(eq(s.featurePrices.feature, c.params.feature)).returning();
  if (!p) throw notFound("That feature");
  await c.audit("admin.price_changed", p.label, c.body);
});
