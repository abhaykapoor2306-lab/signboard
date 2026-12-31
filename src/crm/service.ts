import { and, desc, eq, isNull, lte, or, sql } from "drizzle-orm";
import { getDb, schema as s, tenant, type Tx } from "@/db";
import { env } from "@/lib/env";
import { every, enqueue } from "@/lib/jobs";
import { notify, sendMail } from "@/lib/notify";
import { recordOptIn } from "@/whatsapp/service";

export const STAGES = [
  { key: "new", label: "New" }, { key: "contacted", label: "Contacted" }, { key: "qualified", label: "Qualified" },
  { key: "proposal", label: "Proposal" }, { key: "won", label: "Won" }, { key: "lost", label: "Lost" },
] as const;
export const STAGE_KEYS = STAGES.map((x) => x.key) as ["new", "contacted", "qualified", "proposal", "won", "lost"];

const FREE_MAIL = /@(gmail|yahoo|hotmail|outlook|rediffmail|icloud|proton)\./i;
const URGENT = /\b(urgent|asap|today|tomorrow|this week|immediately|ready to|quote|quotation|price|cost|budget|book|appointment)\b/i;

/** A transparent score: every point has a reason that is shown beside the lead. */
export function scoreLead(l: { email?: string | null; phone?: string | null; message?: string | null; valueMinor?: number; whatsapp?: boolean; repeat?: boolean }) {
  const reasons: string[] = [];
  let score = 10;
  const add = (n: number, why: string) => { score += n; reasons.push(`${why} (+${n})`); };
  if (l.phone) add(20, "Left a phone number");
  if (l.email) add(10, "Left an email");
  if (l.email && !FREE_MAIL.test(l.email)) add(10, "Uses a business email");
  if ((l.message?.length ?? 0) > 60) add(10, "Wrote a detailed message");
  if (l.message && URGENT.test(l.message)) add(15, "Mentions price, booking or urgency");
  if (l.whatsapp) add(10, "Agreed to WhatsApp");
  if (l.valueMinor) add(10, "Has a deal value");
  if (l.repeat) add(15, "Has enquired before");
  return { score: Math.min(100, score), scoreReasons: reasons };
}

export const addEvent = (tx: Tx, workspaceId: string, leadId: string, kind: string, body: string, actorId: string | null = null) =>
  tx.insert(s.leadEvents).values({ workspaceId, leadId, kind, body, actorId });

export type NewLead = { name: string; email?: string | null; phone?: string | null; message?: string | null; source: string; category?: string; siteId?: string | null; whatsapp?: boolean; evidence?: string; custom?: Record<string, string>; valueMinor?: number; assigneeId?: string | null };

/** Every new lead comes through here, whether from a form, a chatbot, the API or by hand. */
export async function captureLead(wsId: string, l: NewLead, actorId: string | null = null) {
  const lead = await tenant(wsId, async (tx) => {
    const same = [l.email ? eq(s.leads.email, l.email) : null, l.phone ? eq(s.leads.phone, l.phone) : null].filter((x) => x !== null);
    const [earlier] = same.length ? await tx.select().from(s.leads).where(or(...same)).orderBy(desc(s.leads.createdAt)).limit(1) : [];
    // A repeat enquiry on an open lead adds to it instead of creating a duplicate.
    if (earlier && earlier.stage !== "won" && earlier.stage !== "lost" && l.source !== "manual") {
      const [next] = await tx.update(s.leads).set({
        ...scoreLead({ ...earlier, message: l.message ?? earlier.message, whatsapp: l.whatsapp, repeat: true }),
        message: l.message || earlier.message, email: earlier.email ?? l.email, phone: earlier.phone ?? l.phone, custom: { ...earlier.custom, ...l.custom }, updatedAt: new Date(),
      }).where(eq(s.leads.id, earlier.id)).returning();
      await addEvent(tx, wsId, earlier.id, "enquiry", `Enquired again through ${l.source}${l.message ? `: ${l.message}` : ""}`);
      return { ...next, isNew: false };
    }
    const [row] = await tx.insert(s.leads).values({
      workspaceId: wsId, name: l.name, email: l.email, phone: l.phone, message: l.message, source: l.source, category: l.category || "General", siteId: l.siteId, custom: l.custom ?? {}, valueMinor: l.valueMinor ?? 0, assigneeId: l.assigneeId ?? null,
      ...scoreLead({ ...l, repeat: !!earlier }),
    }).returning();
    await addEvent(tx, wsId, row.id, "created", `Lead added from ${l.source}`, actorId);
    return { ...row, isNew: true };
  });
  if (l.phone && l.whatsapp) await recordOptIn(wsId, { phone: l.phone, name: l.name, leadId: lead.id, source: l.source, evidence: l.evidence ?? "Ticked the WhatsApp consent box" });
  if (lead.isNew) await enqueue("lead.automations", { ws: wsId, lead: lead.id, trigger: "lead.created" });
  if (l.source !== "manual") {
    await notify(wsId, { title: lead.isNew ? `New lead: ${lead.name}` : `${lead.name} enquired again`, body: l.message?.slice(0, 200) || l.phone || l.email || "", link: `/w/${wsId}/leads?lead=${lead.id}` });
    if (l.siteId) {
      const [site] = await tenant(wsId, (tx) => tx.select({ settings: s.sites.settings, name: s.sites.name }).from(s.sites).where(eq(s.sites.id, l.siteId!)));
      if (site?.settings.notifyEmail) await sendMail(site.settings.notifyEmail, `New enquiry from ${lead.name}`, `${l.message ?? ""}\n\nPhone: ${l.phone ?? "not given"}\nEmail: ${l.email ?? "not given"}\n\n${env.appUrl}/w/${wsId}/leads?lead=${lead.id}`);
    }
  }
  return lead;
}

/* Follow-up reminders */
every("reminders", 1, async () => {
  const db = await getDb();
  const due = await db.select({ r: s.reminders, lead: s.leads.name }).from(s.reminders).innerJoin(s.leads, eq(s.leads.id, s.reminders.leadId))
    .where(and(lte(s.reminders.dueAt, new Date()), isNull(s.reminders.notifiedAt), isNull(s.reminders.doneAt))).limit(200);
  for (const { r, lead } of due) {
    // Mark first: a missed reminder is better than one that repeats every minute.
    const [mine] = await db.update(s.reminders).set({ notifiedAt: new Date() }).where(and(eq(s.reminders.id, r.id), isNull(s.reminders.notifiedAt))).returning();
    if (mine) await notify(r.workspaceId, { title: `Follow up with ${lead}`, body: r.note, link: `/w/${r.workspaceId}/leads?lead=${r.leadId}`, userId: r.userId, email: true });
  }
});

/** Quote for CSV and defuse cells that a spreadsheet would run as a formula. */
export const csvCell = (v: unknown) => {
  let t = v instanceof Date ? v.toISOString() : String(v ?? "");
  if (/^[=+\-@\t\r]/.test(t) && !/^\+?\d[\d\s-]*$/.test(t)) t = "'" + t;
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
};

export async function leadReport(wsId: string, days: number) {
  return tenant(wsId, async (tx) => {
    const { rows } = await import("@/db");
    const q = async <T>(x: ReturnType<typeof sql>) => rows<T>(await tx.execute(x));
    const since = sql`now() - make_interval(days => ${days})`;
    return {
      byStage: await q<{ key: string; n: number; value: number }>(sql`select stage as key, count(*)::int n, coalesce(sum(value_minor),0)::float8 as value from leads group by 1`),
      bySource: await q<{ key: string; n: number; won: number }>(sql`select source as key, count(*)::int n, count(*) filter (where stage = 'won')::int won from leads where created_at > ${since} group by 1 order by 2 desc`),
      byCategory: await q<{ key: string; n: number }>(sql`select category as key, count(*)::int n from leads where created_at > ${since} group by 1 order by 2 desc limit 8`),
      byPerson: await q<{ key: string | null; n: number; won: number }>(sql`select u.name as key, count(*)::int n, count(*) filter (where stage = 'won')::int won from leads l left join users u on u.id = l.assignee_id where l.created_at > ${since} group by 1 order by 2 desc`),
      perDay: await q<{ day: string; n: number }>(sql`select to_char(d, 'YYYY-MM-DD') as day, count(l.id)::int n from generate_series(date_trunc('day', ${since}) + interval '1 day', date_trunc('day', now()), interval '1 day') d left join leads l on date_trunc('day', l.created_at) = d group by 1 order by 1`),
      response: (await q<{ hours: number | null }>(sql`select round((extract(epoch from percentile_cont(0.5) within group (order by first - created_at)) / 3600)::numeric, 1)::float8 as hours from (select l.created_at, min(e.created_at) as first from leads l join lead_events e on e.lead_id = l.id and e.kind in ('stage','note','whatsapp') where l.created_at > ${since} group by l.id) x`))[0]?.hours ?? null,
    };
  });
}
