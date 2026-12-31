import { and, desc, eq, or } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { PACKS } from "@/billing/catalog";
import { balanceOf, dailyUsage, monthUsage, payerId } from "@/billing/credits";
import { availableProviders, checkout, confirmSandbox, invoiceClient, verifyRazorpay } from "@/billing/payments";
import { invoiceHtml } from "@/billing/invoice-html";
import { badRequest, notFound, route, z } from "@/lib/http";
import { csvCell } from "@/crm/service";

route("GET /w/:ws/billing", { perm: "billing.read", whenLocked: true, summary: "Balance, usage, prices and invoices" }, async (c) => {
  const db = await getDb();
  const paidByAgency = payerId(c.ws) !== c.ws.id;
  const names = await db.select({ id: s.workspaces.id, name: s.workspaces.name }).from(s.workspaces).where(or(eq(s.workspaces.id, c.ws.id), eq(s.workspaces.parentId, c.ws.id)));
  return {
    // A client whose agency pays sees its own usage, not the agency's balance.
    paidByAgency, balance: paidByAgency ? null : await balanceOf(c.ws.id), usedThisMonth: await monthUsage(c.ws.id), monthlyCreditLimit: c.ws.monthlyCreditLimit, lowBalanceAt: c.ws.lowBalanceAt, currency: c.ws.currency,
    packs: PACKS.map((p) => ({ id: p.id, name: p.name, credits: p.credits, priceMinor: p.price[c.ws.currency as "INR"] })), providers: availableProviders(c.ws.currency),
    prices: await db.select().from(s.featurePrices).orderBy(desc(s.featurePrices.credits)),
    ledger: await db.select().from(s.ledger).where(paidByAgency ? eq(s.ledger.consumerId, c.ws.id) : eq(s.ledger.workspaceId, c.ws.id)).orderBy(desc(s.ledger.createdAt)).limit(200).then((r) => r.map((e) => ({ ...e, consumer: names.find((n) => n.id === e.consumerId)?.name ?? null, balanceAfter: paidByAgency ? null : e.balanceAfter }))),
    usage: await dailyUsage(c.ws.type === "agency" ? names.map((n) => n.id) : [c.ws.id]), names,
    invoices: await db.select({ id: s.invoices.id, number: s.invoices.number, kind: s.invoices.kind, totalMinor: s.invoices.totalMinor, currency: s.invoices.currency, createdAt: s.invoices.createdAt, buyer: s.invoices.buyer }).from(s.invoices).where(or(eq(s.invoices.workspaceId, c.ws.id), eq(s.invoices.clientId, c.ws.id))).orderBy(desc(s.invoices.createdAt)).limit(100),
  };
});
route("PATCH /w/:ws/billing", { perm: "billing.manage", summary: "Set usage limit and low-balance alert", body: z.object({ monthlyCreditLimit: z.number().int().min(0).nullable().optional(), lowBalanceAt: z.number().int().min(0).max(100000).optional() }) }, async (c) => {
  await (await getDb()).update(s.workspaces).set({ ...c.body, ...(c.body.lowBalanceAt !== undefined ? { lowNotifiedAt: null } : {}) }).where(eq(s.workspaces.id, c.ws.id));
  await c.audit("billing.limits_changed", undefined, c.body);
});
route("POST /w/:ws/billing/checkout", { perm: "billing.manage", limit: [20, 600], summary: "Buy a credit pack", body: z.object({ packId: z.string(), provider: z.enum(["razorpay", "stripe", "sandbox"]).optional() }) }, async (c) => {
  if (c.viaApiKey) throw badRequest("Credits are bought in the dashboard.");
  if (payerId(c.ws) !== c.ws.id) throw badRequest("Your agency pays for this workspace's credits.");
  return checkout(c.ws, c.body.packId, c.body.provider, c.actorId, c.user.email);
});
route("POST /w/:ws/billing/payments/:id/verify", { perm: "billing.manage", summary: "Confirm a Razorpay payment", body: z.object({ razorpay_payment_id: z.string(), razorpay_signature: z.string() }) }, async (c) => { await verifyRazorpay(c.ws.id, c.params.id, c.body.razorpay_payment_id, c.body.razorpay_signature); });
route("POST /w/:ws/billing/payments/:id/sandbox", { perm: "billing.manage", summary: "Sandbox: complete a test payment" }, async (c) => { await confirmSandbox(c.ws.id, c.params.id); });

route("GET /w/:ws/billing/usage.csv", { perm: "billing.read", summary: "Usage history as CSV" }, async (c) => {
  const db = await getDb();
  const paidByAgency = payerId(c.ws) !== c.ws.id;
  const list = await db.select({ l: s.ledger, name: s.workspaces.name }).from(s.ledger).leftJoin(s.workspaces, eq(s.workspaces.id, s.ledger.consumerId)).where(paidByAgency ? eq(s.ledger.consumerId, c.ws.id) : eq(s.ledger.workspaceId, c.ws.id)).orderBy(desc(s.ledger.createdAt)).limit(20000);
  return new Response("\ufeff" + ["Date,Workspace,Type,Description,Credits,Balance", ...list.map(({ l, name }) => [l.createdAt, name, l.kind, l.note, l.credits, paidByAgency ? "" : l.balanceAfter].map((v) => (typeof v === "number" ? v : csvCell(v))).join(","))].join("\r\n"), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="usage.csv"` } });
});
route("GET /w/:ws/billing/invoices/:id", { perm: "billing.read", whenLocked: true, summary: "Printable invoice" }, async (c) => {
  const [i] = await (await getDb()).select().from(s.invoices).where(and(eq(s.invoices.id, c.params.id), or(eq(s.invoices.workspaceId, c.ws.id), eq(s.invoices.clientId, c.ws.id))));
  if (!i) throw notFound("That invoice");
  return new Response(invoiceHtml(i), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "private, no-store" } });
});
route("POST /w/:ws/billing/client-invoices", { perm: "clients.manage", summary: "Invoice a client for a month of usage", body: z.object({ clientId: z.uuid(), month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Choose a month") }) }, async (c) => {
  const i = await invoiceClient(c.ws, c.body.clientId, c.body.month);
  await c.audit("invoice.created", i.number);
  return { id: i.id, number: i.number };
});
