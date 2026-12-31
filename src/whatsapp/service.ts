import { and, desc, eq, sql } from "drizzle-orm";
import { getDb, schema as s, tenant } from "@/db";
import { charged } from "@/billing/credits";
import { env } from "@/lib/env";
import { hmac, safeEqual } from "@/lib/crypto";
import { AppError, badRequest, notFound } from "@/lib/http";
import { enqueue, onJob } from "@/lib/jobs";
import { notify } from "@/lib/notify";
import { sendWaTemplate, sendWaText, type WaSecret } from "@/integrations/meta";
import { readSecret } from "@/integrations/store";

type Contact = typeof s.waContacts.$inferSelect;
type Origin = "person" | "automation" | "chatbot";

export async function recordOptIn(wsId: string, v: { phone: string; name?: string; leadId?: string; source: string; evidence: string }) {
  const now = new Date();
  await tenant(wsId, (tx) => tx.insert(s.waContacts).values({ workspaceId: wsId, phone: v.phone, name: v.name, leadId: v.leadId, optIn: "in", optInSource: v.source, optInEvidence: v.evidence, optInAt: now })
    .onConflictDoUpdate({ target: [s.waContacts.workspaceId, s.waContacts.phone], set: { optIn: "in", optInSource: v.source, optInEvidence: v.evidence, optInAt: now, optOutAt: null, ...(v.leadId ? { leadId: v.leadId } : {}), ...(v.name ? { name: v.name } : {}) } }));
}

async function deliver(wsId: string, contact: Contact, origin: Origin, body: string, templateId: string | null, actorId: string | null, call: (secret: WaSecret, from: string) => Promise<string>) {
  const link = await readSecret<WaSecret>(wsId, "whatsapp");
  if (!link) throw badRequest("Connect a WhatsApp number in Settings first.");
  const [m] = await tenant(wsId, (tx) => tx.insert(s.waMessages).values({ workspaceId: wsId, contactId: contact.id, direction: "out", origin, body, templateId, status: "queued" }).returning());
  try {
    const providerId = await charged(wsId, "whatsapp_message", { actorId, refId: m.id }, async () => ({ value: link.sandbox ? `sandbox-${m.id}` : await call(link.secret, link.meta.phoneNumberId) }));
    // A fast webhook may already have moved the message on, so only a queued message becomes sent.
    await tenant(wsId, async (tx) => {
      await tx.update(s.waMessages).set({ providerId, statusAt: new Date(), status: sql`case when status = 'queued' then ${link.sandbox ? "delivered" : "sent"} else status end` }).where(eq(s.waMessages.id, m.id));
      if (contact.leadId) await tx.insert(s.leadEvents).values({ workspaceId: wsId, leadId: contact.leadId, kind: "whatsapp", body: `Sent on WhatsApp: ${body.slice(0, 300)}`, actorId });
    });
    return m.id;
  } catch (e) {
    await tenant(wsId, (tx) => tx.update(s.waMessages).set({ status: "failed", error: (e as Error).message, statusAt: new Date() }).where(eq(s.waMessages.id, m.id)));
    throw e;
  }
}

export async function getContact(wsId: string, id: string) {
  const [c] = await tenant(wsId, (tx) => tx.select().from(s.waContacts).where(eq(s.waContacts.id, id)));
  if (!c) throw notFound("That contact");
  return c;
}

export const fillTemplate = (body: string, vars: string[]) => body.replace(/\{\{(\d+)\}\}/g, (_, n) => vars[Number(n) - 1] ?? "");
export const variableCount = (body: string) => Math.max(0, ...[...body.matchAll(/\{\{(\d+)\}\}/g)].map((m) => Number(m[1])));

/** Business-started message: needs a recorded opt-in and a template WhatsApp has approved. */
export async function sendTemplate(wsId: string, contact: Contact, templateId: string, vars: string[], origin: Origin, actorId: string | null = null) {
  if (contact.optIn !== "in") throw new AppError(422, `${contact.name ?? contact.phone} has not agreed to receive WhatsApp messages.`, "no_opt_in");
  const [t] = await tenant(wsId, (tx) => tx.select().from(s.waTemplates).where(eq(s.waTemplates.id, templateId)));
  if (!t) throw notFound("That template");
  if (t.status !== "approved") throw new AppError(422, "WhatsApp has not approved this template yet.", "not_approved");
  const need = variableCount(t.body);
  if (vars.length < need || vars.slice(0, need).some((v) => !v.trim())) throw badRequest(`This template needs ${need} value${need === 1 ? "" : "s"}.`);
  // WhatsApp rejects line breaks and long runs of spaces inside values.
  const clean = vars.slice(0, need).map((v) => v.replace(/\s+/g, " ").trim().slice(0, 900));
  return deliver(wsId, contact, origin, fillTemplate(t.body, clean), t.id, actorId, (secret, from) => sendWaTemplate(secret.token, from, contact.phone, t.name, t.language, clean));
}

const WINDOW_MS = 24 * 3600_000;
export const windowOpen = (c: { lastInboundAt: Date | null }) => !!c.lastInboundAt && Date.now() - c.lastInboundAt.getTime() < WINDOW_MS;

/** Free-form reply: only inside the 24 hours after the customer's last message. */
export async function sendReply(wsId: string, contact: Contact, text: string, origin: Origin, actorId: string | null = null) {
  if (contact.optIn === "out") throw new AppError(422, "This person asked not to be messaged.", "opted_out");
  if (!windowOpen(contact)) throw new AppError(422, "More than 24 hours have passed since their last message. Send an approved template instead.", "window_closed");
  return deliver(wsId, contact, origin, text, null, actorId, (secret, from) => sendWaText(secret.token, from, contact.phone, text));
}

/* ---------- Automations ---------- */

export const VARIABLES = { first_name: "First name", name: "Full name", business: "Business name", category: "Lead category", message: "Their message" } as const;

onJob("lead.automations", async (p) => {
  const list = await tenant(p.ws, (tx) => tx.select().from(s.waAutomations).where(and(eq(s.waAutomations.enabled, true), eq(s.waAutomations.trigger, p.trigger as "lead.created"))));
  for (const a of list) if (a.trigger !== "lead.stage" || a.stage === p.stage)
    await enqueue("wa.automation", { ws: p.ws, lead: p.lead, automation: a.id, stage: p.stage ?? "" }, new Date(Date.now() + a.delayMinutes * 60_000));
});

onJob("wa.automation", async (p) => {
  const ready = await tenant(p.ws, async (tx) => {
    const [a] = await tx.select().from(s.waAutomations).where(eq(s.waAutomations.id, p.automation));
    const [lead] = await tx.select().from(s.leads).where(eq(s.leads.id, p.lead));
    const [ws] = await tx.select({ name: s.workspaces.name, status: s.workspaces.status }).from(s.workspaces);
    // Things may have changed during the delay: switched off, moved to another stage, or consent withdrawn.
    if (!a?.enabled || !lead || ws.status !== "active" || (a.trigger === "lead.stage" && lead.stage !== a.stage)) return null;
    const [contact] = await tx.select().from(s.waContacts).where(lead.phone ? sql`lead_id = ${lead.id} or phone = ${lead.phone}` : eq(s.waContacts.leadId, lead.id));
    return contact?.optIn === "in" ? { a, lead, contact, business: ws.name } : null;
  });
  if (!ready) return;
  const { a, lead, contact, business } = ready;
  const values: Record<string, string> = { first_name: lead.name.split(" ")[0], name: lead.name, business, category: lead.category, message: lead.message ?? "your enquiry" };
  try {
    await sendTemplate(p.ws, contact, a.templateId, a.variables.map((v) => values[v] ?? ""), "automation");
  } catch (e) {
    if (e instanceof AppError) { await notify(p.ws, { title: `Automation "${a.name}" did not send`, body: e.message, link: `/w/${p.ws}/whatsapp` }); return; }
    throw e;
  }
});

/* ---------- Incoming messages and chatbots ---------- */

const STOP = /^\s*(stop|unsubscribe|opt ?out|cancel messages|band karo)\s*[.!]?\s*$/i;

export async function handleInbound(wsId: string, m: { id: string; phone: string; name?: string; text: string }) {
  const contact = await tenant(wsId, async (tx) => {
    const [c] = await tx.insert(s.waContacts).values({ workspaceId: wsId, phone: m.phone, name: m.name, lastInboundAt: new Date() })
      .onConflictDoUpdate({ target: [s.waContacts.workspaceId, s.waContacts.phone], set: { lastInboundAt: new Date(), ...(m.name ? { name: sql`coalesce(${s.waContacts.name}, ${m.name})` } : {}) } }).returning();
    await tx.insert(s.waMessages).values({ workspaceId: wsId, contactId: c.id, direction: "in", origin: "customer", body: m.text, providerId: m.id, status: "received" });
    if (c.leadId) await tx.insert(s.leadEvents).values({ workspaceId: wsId, leadId: c.leadId, kind: "enquiry", body: `WhatsApp: ${m.text.slice(0, 300)}` });
    if (STOP.test(m.text)) { await tx.update(s.waContacts).set({ optIn: "out", optOutAt: new Date(), flow: null }).where(eq(s.waContacts.id, c.id)); return { ...c, optIn: "out" as const }; }
    return c;
  });
  if (contact.optIn === "out") {
    // Someone who left but writes back is asking for an answer, so a person should see it.
    if (!STOP.test(m.text)) await notify(wsId, { title: `Message from ${contact.name ?? contact.phone}`, body: m.text.slice(0, 200), link: `/w/${wsId}/whatsapp?contact=${contact.id}` });
    return;
  }
  if (await runChatbot(wsId, contact, m.text)) return;
  await notify(wsId, { title: `WhatsApp from ${contact.name ?? contact.phone}`, body: m.text.slice(0, 200), link: `/w/${wsId}/whatsapp?contact=${contact.id}` });
}

/** Ask each step in turn, store the answers, then hand the result to the CRM. */
async function runChatbot(wsId: string, contact: Contact, text: string): Promise<boolean> {
  const flows = await tenant(wsId, (tx) => tx.select().from(s.waFlows).where(eq(s.waFlows.enabled, true)));
  let state = contact.flow;
  let flow = state && flows.find((f) => f.id === state!.flowId);
  if (flow && state) {
    const asked = flow.steps[state.step];
    state = { ...state, step: state.step + 1, answers: asked?.saveAs ? { ...state.answers, [asked.saveAs]: text.slice(0, 500) } : state.answers };
  } else {
    const said = text.toLowerCase();
    flow = flows.find((f) => f.keywords.some((k) => k === "*" || new RegExp(`(^|\\W)${k.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}($|\\W)`).test(said)));
    if (!flow) return false;
    state = { flowId: flow.id, step: 0, answers: {} };
  }
  // Steps that save nothing are statements: send them and move on to the next question.
  const out: string[] = [];
  while (state.step < flow.steps.length) {
    out.push(flow.steps[state.step].message);
    if (flow.steps[state.step].saveAs) break;
    state = { ...state, step: state.step + 1 };
  }
  const finished = state.step >= flow.steps.length;
  await tenant(wsId, (tx) => tx.update(s.waContacts).set({ flow: finished ? null : state }).where(eq(s.waContacts.id, contact.id)));
  try {
    for (const message of out) await sendReply(wsId, { ...contact, lastInboundAt: new Date() }, message, "chatbot");
  } catch (e) {
    await notify(wsId, { title: "Chatbot could not reply", body: (e as Error).message, link: `/w/${wsId}/whatsapp?contact=${contact.id}` });
  }
  if (finished && Object.keys(state.answers).length) {
    const { captureLead } = await import("@/crm/service");
    const { name, email, ...rest } = state.answers;
    const lead = await captureLead(wsId, {
      name: name ?? contact.name ?? contact.phone, phone: contact.phone, email: /^\S+@\S+\.\S+$/.test(email ?? "") ? email.toLowerCase() : null,
      message: Object.entries(rest).map(([k, v]) => `${k}: ${v}`).join("\n") || null, source: "WhatsApp chatbot", custom: rest,
    });
    await tenant(wsId, (tx) => tx.update(s.waContacts).set({ leadId: lead.id }).where(eq(s.waContacts.id, contact.id)));
  }
  return true;
}

/* ---------- Meta webhook ---------- */

export async function metaWebhook(raw: string, signature: string) {
  if (!env.metaAppSecret || !safeEqual(signature, `sha256=${hmac(env.metaAppSecret, raw)}`)) throw new AppError(401, "Bad signature");
  const db = await getDb();
  const event = JSON.parse(raw);
  for (const entry of event.entry ?? []) for (const change of entry.changes ?? []) {
    const v = change.value ?? {};
    if (change.field === "message_template_status_update") {
      const status = { APPROVED: "approved", REJECTED: "rejected", PENDING: "pending" }[v.event as string];
      if (status) await db.execute(sql`update wa_templates set status = ${status}, note = ${v.reason && v.reason !== "NONE" ? v.reason : null}
        where meta_id = ${String(v.message_template_id)} and workspace_id in (select workspace_id from integrations where provider = 'whatsapp' and meta->>'wabaId' = ${String(entry.id)})`);
      continue;
    }
    if (change.field !== "messages") continue;
    const [link] = await db.select({ ws: s.integrations.workspaceId }).from(s.integrations).where(and(eq(s.integrations.provider, "whatsapp"), sql`meta->>'phoneNumberId' = ${String(v.metadata?.phone_number_id)}`));
    if (!link) continue;
    for (const st of v.statuses ?? []) await tenant(link.ws, (tx) => applyStatus(tx, st.id, st.status, st.errors?.[0]?.title));
    for (const msg of v.messages ?? []) {
      // Meta retries deliveries; each message is handled once.
      const fresh = await db.insert(s.webhookEvents).values({ key: `wa:${msg.id}` }).onConflictDoNothing().returning();
      if (!fresh.length) continue;
      const text = msg.text?.body ?? msg.button?.text ?? msg.interactive?.button_reply?.title ?? msg.interactive?.list_reply?.title ?? `[${msg.type}]`;
      try {
        await handleInbound(link.ws, { id: msg.id, phone: `+${msg.from}`, name: v.contacts?.[0]?.profile?.name, text });
      } catch (e) {
        // Forget the message so Meta's retry is processed instead of being taken for a duplicate.
        await db.delete(s.webhookEvents).where(eq(s.webhookEvents.key, `wa:${msg.id}`));
        throw e;
      }
    }
  }
}

const ORDER = ["queued", "sent", "delivered", "read"];
/** Statuses can arrive out of order, so a message only ever moves forward. */
async function applyStatus(tx: Parameters<Parameters<typeof tenant>[1]>[0], providerId: string, status: string, error?: string) {
  const [m] = await tx.select().from(s.waMessages).where(eq(s.waMessages.providerId, providerId)).orderBy(desc(s.waMessages.createdAt)).limit(1);
  if (!m || (status !== "failed" && ORDER.indexOf(status) <= ORDER.indexOf(m.status))) return;
  await tx.update(s.waMessages).set({ status: status as "sent", error: error ?? m.error, statusAt: new Date() }).where(eq(s.waMessages.id, m.id));
}
