import { and, asc, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import { schema as s } from "@/db";
import { charged } from "@/billing/credits";
import { enqueue } from "@/lib/jobs";
import { env } from "@/lib/env";
import { AppError, badRequest, notFound, resolveRole, route, z, zEmail, zPhone, zText, type Ctx } from "@/lib/http";
import { erasePerson } from "@/lib/privacy";
import { STAGES, STAGE_KEYS, addEvent, captureLead, csvCell, leadReport, scoreLead } from "@/crm/service";
import { VARIABLES, getContact, handleInbound, recordOptIn, sendReply, sendTemplate, variableCount, windowOpen } from "@/whatsapp/service";
import { listTemplates, submitTemplate, type WaSecret } from "@/integrations/meta";
import { readSecret } from "@/integrations/store";
import { applyFix, checkKeywords, runAudit, seoOverview, suggestStructuredData, syncSearch } from "@/seo/service";
import { adsOverview, decide, propose, recommend, syncAds } from "@/ads/service";
import { KINDS, writeContent } from "@/studio/service";
import { getSite } from "@/sites/publish";

/* ================= CRM ================= */

const zLead = z.object({
  name: zText(100), email: zEmail.nullable().optional().or(z.literal("").transform(() => null)), phone: zPhone.nullable().optional().or(z.literal("").transform(() => null)),
  message: z.string().max(3000).nullable().optional(), category: z.string().trim().max(60).optional(), valueMinor: z.number().int().min(0).max(1e13).optional(), assigneeId: z.uuid().nullable().optional(),
});

route("GET /w/:ws/leads", { perm: "lead.read", summary: "Leads", query: z.object({ q: z.string().max(100).optional(), stage: z.enum(STAGE_KEYS).optional(), assignee: z.uuid().optional() }) }, async (c) => {
  const { q, stage, assignee } = c.query;
  const like = q && `%${q.replace(/[%_\\]/g, "\\$&")}%`;
  const items = await c.tenant((tx) => tx.select().from(s.leads).where(and(
    like ? or(ilike(s.leads.name, like), ilike(s.leads.email, like), ilike(s.leads.phone, like), ilike(s.leads.message, like)) : undefined,
    stage ? eq(s.leads.stage, stage) : undefined, assignee ? eq(s.leads.assigneeId, assignee) : undefined,
  )).orderBy(desc(s.leads.createdAt)).limit(500));
  return { leads: items, stages: STAGES };
});

async function checkAssignee(c: Ctx, id: string | null | undefined) {
  if (!id) return;
  if (!c.permissions.includes("lead.assign") && id !== c.actorId) throw new AppError(403, "Your role can only take leads, not assign them to others.");
  if (!(await resolveRole(id, c.ws))) throw badRequest("Choose someone who can open this workspace.");
}

route("POST /w/:ws/leads", { perm: "lead.write", summary: "Add a lead", body: zLead }, async (c) => {
  await checkAssignee(c, c.body.assigneeId);
  const lead = await captureLead(c.ws.id, { ...c.body, source: c.viaApiKey ? "API" : "manual" }, c.actorId);
  return { id: lead.id };
});

route("GET /w/:ws/leads/export", { perm: "lead.export", summary: "Leads as CSV" }, async (c) => {
  const items = await c.tenant((tx) => tx.select({ l: s.leads, who: s.users.name }).from(s.leads).leftJoin(s.users, eq(s.users.id, s.leads.assigneeId)).orderBy(desc(s.leads.createdAt)));
  const head = ["Created", "Name", "Email", "Phone", "Stage", "Category", "Score", "Value", "Source", "Assigned to", "Message"];
  const body = items.map(({ l, who }) => [l.createdAt, l.name, l.email, l.phone, l.stage, l.category, l.score, (l.valueMinor / 100).toFixed(2), l.source, who, l.message].map(csvCell).join(","));
  await c.audit("lead.exported", undefined, { count: items.length });
  return new Response("\ufeff" + [head.join(","), ...body].join("\r\n"), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="leads.csv"` } });
});
route("GET /w/:ws/leads/report", { perm: "lead.read", summary: "Lead report", query: z.object({ days: z.coerce.number().int().min(7).max(365).default(30) }) }, async (c) => leadReport(c.ws.id, c.query.days));

route("GET /w/:ws/leads/:id", { perm: "lead.read", summary: "One lead with its history" }, async (c) => c.tenant(async (tx) => {
  const [lead] = await tx.select().from(s.leads).where(eq(s.leads.id, c.params.id));
  if (!lead) throw notFound("That lead");
  return {
    lead,
    events: await tx.select({ id: s.leadEvents.id, kind: s.leadEvents.kind, body: s.leadEvents.body, createdAt: s.leadEvents.createdAt, by: s.users.name }).from(s.leadEvents).leftJoin(s.users, eq(s.users.id, s.leadEvents.actorId)).where(eq(s.leadEvents.leadId, lead.id)).orderBy(desc(s.leadEvents.createdAt)),
    reminders: await tx.select().from(s.reminders).where(eq(s.reminders.leadId, lead.id)).orderBy(asc(s.reminders.dueAt)),
    contact: (await tx.select().from(s.waContacts).where(lead.phone ? sql`lead_id = ${lead.id} or phone = ${lead.phone}` : eq(s.waContacts.leadId, lead.id)))[0] ?? null,
  };
}));

route("PATCH /w/:ws/leads/:id", { perm: "lead.write", summary: "Update a lead", body: zLead.partial().extend({ stage: z.enum(STAGE_KEYS).optional() }) }, async (c) => {
  await checkAssignee(c, c.body.assigneeId);
  const moved = await c.tenant(async (tx) => {
    const [old] = await tx.select().from(s.leads).where(eq(s.leads.id, c.params.id));
    if (!old) throw notFound("That lead");
    const next = { ...old, ...c.body };
    const [contact] = await tx.select({ o: s.waContacts.optIn }).from(s.waContacts).where(eq(s.waContacts.leadId, old.id));
    await tx.update(s.leads).set({ ...c.body, ...scoreLead({ ...next, whatsapp: contact?.o === "in", repeat: old.scoreReasons.some((r) => r.startsWith("Has enquired")) }), updatedAt: new Date() }).where(eq(s.leads.id, old.id));
    if (c.body.stage && c.body.stage !== old.stage) { await addEvent(tx, c.ws.id, old.id, "stage", `Moved from ${label(old.stage)} to ${label(c.body.stage)}`, c.actorId); return c.body.stage; }
    if (c.body.assigneeId !== undefined && c.body.assigneeId !== old.assigneeId) {
      const [u] = c.body.assigneeId ? await tx.select({ name: s.users.name }).from(s.users).where(eq(s.users.id, c.body.assigneeId)) : [];
      await addEvent(tx, c.ws.id, old.id, "assigned", u ? `Assigned to ${u.name}` : "Unassigned", c.actorId);
      if (u && c.body.assigneeId !== c.actorId) await tx.insert(s.notifications).values({ workspaceId: c.ws.id, userId: c.body.assigneeId, title: `${old.name} was assigned to you`, body: old.message?.slice(0, 200) ?? "", link: `/w/${c.ws.id}/leads?lead=${old.id}` });
    }
    return null;
  });
  if (moved) await enqueue("lead.automations", { ws: c.ws.id, lead: c.params.id, trigger: "lead.stage", stage: moved });
});
const label = (k: string) => STAGES.find((x) => x.key === k)?.label ?? k;

route("DELETE /w/:ws/leads/:id", { perm: "lead.assign", summary: "Erase a person's lead and conversation" }, async (c) => {
  if (!(await erasePerson(c.ws.id, c.params.id))) throw notFound("That lead");
  await c.audit("lead.erased", c.params.id);
});
route("POST /w/:ws/leads/:id/notes", { perm: "lead.write", summary: "Add a note", body: z.object({ body: zText(3000) }) }, async (c) => {
  await c.tenant((tx) => addEvent(tx, c.ws.id, c.params.id, "note", c.body.body, c.actorId));
});
route("POST /w/:ws/leads/:id/reminders", { perm: "lead.write", summary: "Set a follow-up", body: z.object({ note: zText(300), dueAt: z.coerce.date() }) }, async (c) => {
  await c.tenant((tx) => tx.insert(s.reminders).values({ workspaceId: c.ws.id, leadId: c.params.id, userId: c.actorId, ...c.body }));
});
route("POST /w/:ws/reminders/:id/done", { perm: "lead.write", summary: "Complete a follow-up" }, async (c) => {
  await c.tenant((tx) => tx.update(s.reminders).set({ doneAt: new Date() }).where(eq(s.reminders.id, c.params.id)));
});
route("GET /w/:ws/reminders", { perm: "lead.read", summary: "Open follow-ups" }, async (c) => ({
  reminders: await c.tenant((tx) => tx.select({ id: s.reminders.id, note: s.reminders.note, dueAt: s.reminders.dueAt, leadId: s.reminders.leadId, lead: s.leads.name }).from(s.reminders).innerJoin(s.leads, eq(s.leads.id, s.reminders.leadId)).where(isNull(s.reminders.doneAt)).orderBy(asc(s.reminders.dueAt)).limit(50)),
}));

/* ================= WhatsApp ================= */

route("GET /w/:ws/whatsapp", { perm: "wa.read", summary: "Contacts, templates, automations and usage" }, async (c) => c.tenant(async (tx) => ({
  variables: VARIABLES, stages: STAGES,
  connection: (await tx.select({ meta: s.integrations.meta, sandbox: s.integrations.sandbox }).from(s.integrations).where(eq(s.integrations.provider, "whatsapp")))[0] ?? null,
  contacts: (await tx.select({ c: s.waContacts, last: sql<string | null>`(select body from wa_messages m where m.contact_id = wa_contacts.id order by created_at desc limit 1)`, at: sql<string | null>`(select max(created_at) from wa_messages m where m.contact_id = wa_contacts.id)` }).from(s.waContacts).orderBy(sql`(select max(created_at) from wa_messages m where m.contact_id = wa_contacts.id) desc nulls last`).limit(300)).map((r) => ({ ...r.c, last: r.last, at: r.at, canReply: windowOpen(r.c) && r.c.optIn !== "out" })),
  templates: await tx.select().from(s.waTemplates).orderBy(desc(s.waTemplates.createdAt)),
  automations: await tx.select().from(s.waAutomations).orderBy(desc(s.waAutomations.createdAt)),
  flows: await tx.select().from(s.waFlows).orderBy(desc(s.waFlows.createdAt)),
  usage: await tx.select({ status: s.waMessages.status, direction: s.waMessages.direction, n: sql<number>`count(*)::int` }).from(s.waMessages).where(sql`${s.waMessages.createdAt} > now() - interval '30 days'`).groupBy(s.waMessages.status, s.waMessages.direction),
})));
route("GET /w/:ws/whatsapp/contacts/:id/messages", { perm: "wa.read", summary: "A conversation" }, async (c) => ({
  messages: (await c.tenant((tx) => tx.select().from(s.waMessages).where(eq(s.waMessages.contactId, c.params.id)).orderBy(desc(s.waMessages.createdAt)).limit(200))).reverse(),
}));
route("POST /w/:ws/whatsapp/contacts", { perm: "wa.send", summary: "Record an opt-in", body: z.object({ phone: zPhone, name: zText(100), evidence: zText(300) }) }, async (c) => {
  await recordOptIn(c.ws.id, { ...c.body, source: `Recorded by ${c.actorLabel}` });
  await c.audit("whatsapp.opt_in_recorded", c.body.phone, { evidence: c.body.evidence });
});
route("POST /w/:ws/whatsapp/contacts/:id/opt-out", { perm: "wa.send", summary: "Record an opt-out" }, async (c) => {
  await c.tenant((tx) => tx.update(s.waContacts).set({ optIn: "out", optOutAt: new Date(), flow: null }).where(eq(s.waContacts.id, c.params.id)));
});
route("POST /w/:ws/whatsapp/contacts/:id/send", { perm: "wa.send", limit: [120, 60], summary: "Send a reply or a template", body: z.object({ text: z.string().trim().max(4000).optional(), templateId: z.uuid().optional(), variables: z.array(z.string().max(900)).max(10).default([]) }) }, async (c) => {
  const contact = await getContact(c.ws.id, c.params.id);
  if (c.body.templateId) await sendTemplate(c.ws.id, contact, c.body.templateId, c.body.variables, "person", c.actorId);
  else if (c.body.text) await sendReply(c.ws.id, contact, c.body.text, "person", c.actorId);
  else throw badRequest("Write a message or choose a template.");
});
route("POST /w/:ws/whatsapp/simulate", { perm: "wa.manage", summary: "Sandbox: pretend a customer wrote", body: z.object({ phone: zPhone, name: zText(100), text: zText(1000) }) }, async (c) => {
  if (!env.sandbox || !(await readSecret(c.ws.id, "whatsapp"))?.sandbox) throw badRequest("Connect the sandbox WhatsApp account first.");
  await handleInbound(c.ws.id, { ...c.body, id: `sim-${crypto.randomUUID()}` });
});

route("POST /w/:ws/whatsapp/templates", {
  perm: "wa.manage", summary: "Create a template and send it for approval",
  body: z.object({ name: z.string().regex(/^[a-z0-9_]{1,100}$/, "Use lowercase letters, numbers and underscores"), language: z.string().regex(/^[a-z]{2}(_[A-Z]{2})?$/).default("en"), category: z.enum(["UTILITY", "MARKETING"]), body: zText(1024) }),
}, async (c) => {
  const link = await readSecret<WaSecret>(c.ws.id, "whatsapp");
  if (!link) throw badRequest("Connect a WhatsApp number in Settings first.");
  const nums = [...new Set([...c.body.body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])))].sort((a, b) => a - b);
  if (nums.some((n, i) => n !== i + 1)) throw badRequest("Number the blanks in order: {{1}}, {{2}}, {{3}}.");
  if (/^\s*\{\{|\}\}\s*$/.test(c.body.body)) throw badRequest("WhatsApp does not allow a template to begin or end with a blank.");
  const r = link.sandbox ? { id: `sandbox-${c.body.name}`, status: "APPROVED" } : await submitTemplate(link.secret.token, link.meta.wabaId, c.body);
  await c.tenant((tx) => tx.insert(s.waTemplates).values({ ...c.body, workspaceId: c.ws.id, metaId: r.id, status: r.status === "APPROVED" ? "approved" : r.status === "REJECTED" ? "rejected" : "pending" }).onConflictDoUpdate({ target: [s.waTemplates.workspaceId, s.waTemplates.name, s.waTemplates.language], set: { body: c.body.body, category: c.body.category, metaId: r.id, status: r.status === "APPROVED" ? "approved" : "pending" } }));
  await c.audit("whatsapp.template_created", c.body.name);
});
route("POST /w/:ws/whatsapp/templates/sync", { perm: "wa.manage", limit: [20, 600], summary: "Refresh approval status" }, async (c) => {
  const link = await readSecret<WaSecret>(c.ws.id, "whatsapp");
  if (!link || link.sandbox) return;
  for (const t of await listTemplates(link.secret.token, link.meta.wabaId)) await c.tenant((tx) => tx.update(s.waTemplates).set({ metaId: t.id, status: t.status === "APPROVED" ? "approved" : t.status === "REJECTED" ? "rejected" : "pending", note: t.rejected_reason && t.rejected_reason !== "NONE" ? t.rejected_reason : null }).where(and(eq(s.waTemplates.name, t.name), eq(s.waTemplates.language, t.language))));
});
const zAutomation = z.object({ name: zText(80), trigger: z.enum(["lead.created", "lead.stage"]), stage: z.enum(STAGE_KEYS).nullable().optional(), delayMinutes: z.number().int().min(0).max(43200), templateId: z.uuid(), variables: z.array(z.enum(Object.keys(VARIABLES) as [keyof typeof VARIABLES])).max(10), enabled: z.boolean().default(true) });
route("POST /w/:ws/whatsapp/automations", { perm: "wa.manage", summary: "Create an automation", body: zAutomation }, async (c) => {
  if (c.body.trigger === "lead.stage" && !c.body.stage) throw badRequest("Choose the stage that starts this automation.");
  await c.tenant(async (tx) => {
    const [t] = await tx.select().from(s.waTemplates).where(eq(s.waTemplates.id, c.body.templateId));
    if (!t) throw notFound("That template");
    if (c.body.variables.length < variableCount(t.body)) throw badRequest("Choose what goes in every blank of the template.");
    await tx.insert(s.waAutomations).values({ ...c.body, workspaceId: c.ws.id });
  });
  await c.audit("whatsapp.automation_created", c.body.name);
});
route("PATCH /w/:ws/whatsapp/automations/:id", { perm: "wa.manage", summary: "Turn an automation on or off", body: z.object({ enabled: z.boolean() }) }, async (c) => { await c.tenant((tx) => tx.update(s.waAutomations).set(c.body).where(eq(s.waAutomations.id, c.params.id))); });
route("DELETE /w/:ws/whatsapp/automations/:id", { perm: "wa.manage", summary: "Delete an automation" }, async (c) => { await c.tenant((tx) => tx.delete(s.waAutomations).where(eq(s.waAutomations.id, c.params.id))); });

const zFlow = z.object({ name: zText(80), keywords: z.array(zText(40)).min(1, "Add a word that starts the chat").max(20), steps: z.array(z.object({ message: zText(1000), saveAs: z.string().trim().toLowerCase().regex(/^[a-z_ ]{1,30}$/).optional().or(z.literal("").transform(() => undefined)) })).min(1).max(15), enabled: z.boolean().default(true) });
route("POST /w/:ws/whatsapp/flows", { perm: "wa.manage", summary: "Create a chatbot", body: zFlow }, async (c) => { await c.tenant((tx) => tx.insert(s.waFlows).values({ ...c.body, workspaceId: c.ws.id })); await c.audit("whatsapp.chatbot_created", c.body.name); });
route("PUT /w/:ws/whatsapp/flows/:id", { perm: "wa.manage", summary: "Update a chatbot", body: zFlow }, async (c) => { await c.tenant((tx) => tx.update(s.waFlows).set(c.body).where(eq(s.waFlows.id, c.params.id))); });
route("DELETE /w/:ws/whatsapp/flows/:id", { perm: "wa.manage", summary: "Delete a chatbot" }, async (c) => { await c.tenant((tx) => tx.delete(s.waFlows).where(eq(s.waFlows.id, c.params.id))); });

/* ================= SEO ================= */

route("GET /w/:ws/sites/:id/seo", { perm: "seo.read", summary: "Audit, keywords, search and traffic" }, async (c) => seoOverview(await getSite(c.ws.id, c.params.id)));
route("POST /w/:ws/sites/:id/seo/audit", { perm: "seo.manage", limit: [30, 3600], summary: "Run an SEO audit" }, async (c) => {
  const site = await getSite(c.ws.id, c.params.id);
  return charged(c.ws.id, "seo_audit", { actorId: c.actorId, refId: site.id }, async () => ({ value: await runAudit(site) }));
});
route("GET /w/:ws/sites/:id/seo/structured-data", { perm: "seo.read", summary: "Suggested structured data" }, async (c) => ({ suggestions: await suggestStructuredData(await getSite(c.ws.id, c.params.id)) }));
route("POST /w/:ws/sites/:id/seo/structured-data", { perm: "site.write", summary: "Add suggested structured data to a page", body: z.object({ pageId: zText(40) }) }, async (c) => applyFix(await getSite(c.ws.id, c.params.id), c.body.pageId));
route("POST /w/:ws/sites/:id/seo/keywords", { perm: "seo.manage", summary: "Track a keyword", body: z.object({ phrase: zText(100).transform((v) => v.toLowerCase()), country: z.string().length(2).toLowerCase().default("in") }) }, async (c) => {
  const site = await getSite(c.ws.id, c.params.id);
  await c.tenant(async (tx) => {
    const [n] = await tx.select({ n: sql<number>`count(*)::int` }).from(s.seoKeywords).where(eq(s.seoKeywords.siteId, site.id));
    if (n.n >= 100) throw badRequest("Each website can track up to 100 keywords.");
    await tx.insert(s.seoKeywords).values({ ...c.body, siteId: site.id, workspaceId: c.ws.id }).onConflictDoNothing();
  });
});
route("DELETE /w/:ws/seo/keywords/:id", { perm: "seo.manage", summary: "Stop tracking a keyword" }, async (c) => { await c.tenant((tx) => tx.delete(s.seoKeywords).where(eq(s.seoKeywords.id, c.params.id))); });
route("POST /w/:ws/sites/:id/seo/keywords/check", { perm: "seo.manage", limit: [10, 3600], summary: "Check keyword positions now" }, async (c) => checkKeywords(await getSite(c.ws.id, c.params.id), c.actorId));
route("POST /w/:ws/sites/:id/seo/sync", { perm: "seo.manage", limit: [20, 3600], summary: "Refresh Search Console data" }, async (c) => { await syncSearch(c.ws.id, c.params.id); });

/* ================= Advertising ================= */

route("GET /w/:ws/ads", { perm: "ads.read", summary: "Campaign report and pending changes", query: z.object({ days: z.coerce.number().int().min(7).max(90).default(30) }) }, async (c) => adsOverview(c.ws.id, c.query.days));
route("POST /w/:ws/ads/sync", { perm: "ads.manage", limit: [20, 3600], summary: "Refresh campaign data" }, async (c) => ({ results: await syncAds(c.ws.id) }));
route("POST /w/:ws/ads/recommend", { perm: "ads.manage", limit: [20, 3600], summary: "Get recommendations" }, async (c) => ({
  added: await charged(c.ws.id, "ads_advice", { actorId: c.actorId }, () => recommend(c.ws.id, c.actorId)),
}));
const zBudget = z.number().int().min(100, "Set a daily budget").max(1e9);
route("POST /w/:ws/ads/changes", {
  perm: "ads.manage", summary: "Propose a campaign change",
  body: z.object({ rationale: z.string().trim().max(500).default(""), change: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("create"), provider: z.enum(["google_ads", "meta_ads"]), name: zText(120), dailyBudgetMinor: zBudget, objective: z.enum(["OUTCOME_LEADS", "OUTCOME_TRAFFIC", "OUTCOME_AWARENESS", "OUTCOME_SALES"]).default("OUTCOME_LEADS") }),
    z.object({ kind: z.literal("status"), campaignId: z.uuid(), status: z.enum(["enabled", "paused"]) }),
    z.object({ kind: z.literal("budget"), campaignId: z.uuid(), dailyBudgetMinor: zBudget }),
  ]) }),
}, async (c) => { await propose(c.ws.id, c.body.change, c.body.rationale || "Requested by a team member", "person", c.actorId); });
route("POST /w/:ws/ads/changes/:id/:decision", { perm: "ads.approve", summary: "Approve or reject a change" }, async (c) => {
  if (c.viaApiKey) throw new AppError(403, "A person has to approve campaign changes.");
  if (c.params.decision !== "approve" && c.params.decision !== "reject") throw notFound("That endpoint");
  const r = await decide(c.ws.id, c.params.id, c.params.decision, c.actorId!);
  await c.audit(`ads.change_${c.params.decision}d`.replace("rejectd", "rejected"), r.summary);
  return r;
});

/* ================= Marketing studio ================= */

route("GET /w/:ws/studio", { perm: "studio.use", summary: "Saved content" }, async (c) => ({
  kinds: Object.entries(KINDS).map(([key, k]) => ({ key, label: k.label, about: k.about })), sample: !env.anthropicKey,
  items: await c.tenant((tx) => tx.select().from(s.contents).orderBy(desc(s.contents.createdAt)).limit(100)),
}));
route("POST /w/:ws/studio", { perm: "studio.use", limit: [60, 3600], summary: "Write marketing content", body: z.object({ kind: z.enum(Object.keys(KINDS) as [keyof typeof KINDS]), topic: zText(1500), audience: z.string().max(300).default(""), tone: z.string().max(60).default(""), language: z.string().max(40).default("English") }) }, async (c) => {
  const { kind, ...brief } = c.body;
  const output = await charged(c.ws.id, "text_generate", { actorId: c.actorId, note: KINDS[kind].label }, () => writeContent(c.ws, kind, brief));
  const [row] = await c.tenant((tx) => tx.insert(s.contents).values({ workspaceId: c.ws.id, kind, brief, output, createdBy: c.actorId }).returning());
  return row;
});
route("DELETE /w/:ws/studio/:id", { perm: "studio.use", summary: "Delete saved content" }, async (c) => { await c.tenant((tx) => tx.delete(s.contents).where(eq(s.contents.id, c.params.id))); });
