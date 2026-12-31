import { and, eq, sql } from "drizzle-orm";
import { getDb, rows, schema as s, type Tx } from "@/db";
import type { InvoiceLine, InvoiceParty } from "@/db/schema";
import { hmac, safeEqual } from "@/lib/crypto";
import { env } from "@/lib/env";
import { callProvider } from "@/lib/errors";
import { AppError, badRequest, getWorkspace, notFound, type Workspace } from "@/lib/http";
import { post } from "./credits";
import { DEFAULT_PRICES, PACKS, type Currency } from "./catalog";

type Payment = typeof s.payments.$inferSelect;
const GST_PCT = 18;

export const availableProviders = (currency: string) => [
  ...(env.razorpayKeyId && currency === "INR" ? (["razorpay"] as const) : []),
  ...(env.stripeSecretKey ? (["stripe"] as const) : []),
  ...(env.sandbox ? (["sandbox"] as const) : []),
];

const partyOf = (ws: Workspace): InvoiceParty => ({
  name: ws.profile.legalName || ws.name,
  address: [ws.profile.address, ws.profile.city, ws.profile.postalCode].filter(Boolean).join(", "),
  taxId: ws.profile.taxId, state: ws.profile.state, country: ws.profile.country ?? (ws.currency === "INR" ? "IN" : undefined),
  email: ws.profile.email,
});

/** India: CGST and SGST inside the seller's state, IGST across states. Elsewhere: export of services, no GST. */
export function taxesFor(netMinor: number, seller: InvoiceParty, buyer: InvoiceParty) {
  if (seller.country !== "IN" || buyer.country !== "IN" || !seller.taxId) return [];
  const total = Math.round((netMinor * GST_PCT) / 100);
  if (seller.state && buyer.state && seller.state.toLowerCase() === buyer.state.toLowerCase()) {
    const half = Math.floor(total / 2);
    return [{ label: `CGST ${GST_PCT / 2}%`, amountMinor: half }, { label: `SGST ${GST_PCT / 2}%`, amountMinor: total - half }];
  }
  return [{ label: `IGST ${GST_PCT}%`, amountMinor: total }];
}
const sum = (t: { amountMinor: number }[]) => t.reduce((a, x) => a + x.amountMinor, 0);

export async function checkout(ws: Workspace, packId: string, provider: "razorpay" | "stripe" | "sandbox" | undefined, userId: string | null, email: string) {
  const pack = PACKS.find((p) => p.id === packId);
  if (!pack) throw badRequest("Choose one of the listed credit packs.");
  const options = availableProviders(ws.currency);
  const via = provider ?? options[0];
  if (!via || !options.includes(via as never)) throw new AppError(503, "Payments are not set up yet. Ask the platform administrator to add a payment provider.", "not_configured");

  const net = pack.price[ws.currency as Currency];
  const tax = sum(taxesFor(net, env.seller, partyOf(ws)));
  const db = await getDb();
  const [p] = await db.insert(s.payments).values({
    workspaceId: ws.id, provider: via, packId, credits: pack.credits, currency: ws.currency, netMinor: net, taxMinor: tax, createdBy: userId,
  }).returning();
  const back = `${env.appUrl}/w/${ws.id}/billing`;

  if (via === "razorpay") {
    const order = await callProvider("Razorpay", "https://api.razorpay.com/v1/orders", {
      method: "POST", headers: razorpayAuth(), body: JSON.stringify({ amount: net + tax, currency: ws.currency, receipt: p.id, notes: { payment: p.id } }),
    });
    await db.update(s.payments).set({ orderRef: order.id }).where(eq(s.payments.id, p.id));
    return { provider: via, paymentId: p.id, razorpay: { key: env.razorpayKeyId, order_id: order.id, amount: net + tax, currency: ws.currency, name: env.platformName, description: `${pack.credits} credits`, prefill: { email } } };
  }
  if (via === "stripe") {
    const session = await callProvider("Stripe", "https://api.stripe.com/v1/checkout/sessions", {
      method: "POST", headers: { authorization: `Bearer ${env.stripeSecretKey}`, "content-type": "application/x-www-form-urlencoded", "idempotency-key": p.id },
      body: new URLSearchParams({
        mode: "payment", customer_email: email, client_reference_id: p.id, "metadata[payment]": p.id,
        success_url: `${back}?paid=1`, cancel_url: back,
        "line_items[0][quantity]": "1", "line_items[0][price_data][currency]": ws.currency.toLowerCase(),
        "line_items[0][price_data][unit_amount]": String(net + tax), "line_items[0][price_data][product_data][name]": `${env.platformName}: ${pack.credits} credits`,
      }),
    });
    await db.update(s.payments).set({ orderRef: session.id }).where(eq(s.payments.id, p.id));
    return { provider: via, paymentId: p.id, url: session.url as string };
  }
  return { provider: via, paymentId: p.id };
}

const razorpayAuth = () => ({
  authorization: `Basic ${Buffer.from(`${env.razorpayKeyId}:${env.razorpayKeySecret}`).toString("base64")}`, "content-type": "application/json",
});

export async function verifyRazorpay(wsId: string, paymentId: string, ref: string, signature: string) {
  const p = await findPayment(paymentId, wsId);
  if (p.provider !== "razorpay" || !safeEqual(signature, hmac(env.razorpayKeySecret, `${p.orderRef}|${ref}`)))
    throw badRequest("The payment could not be verified. If money was taken, credits arrive once Razorpay confirms it.");
  await settle(p.id, ref);
}

export async function confirmSandbox(wsId: string, paymentId: string) {
  const p = await findPayment(paymentId, wsId);
  if (!env.sandbox || p.provider !== "sandbox") throw notFound("That payment");
  await settle(p.id, `sandbox_${p.id.slice(0, 8)}`);
}

async function findPayment(id: string, wsId?: string): Promise<Payment> {
  const db = await getDb();
  const [p] = await db.select().from(s.payments).where(wsId ? and(eq(s.payments.id, id), eq(s.payments.workspaceId, wsId)) : eq(s.payments.id, id));
  if (!p) throw notFound("That payment");
  return p;
}

/** Turn a confirmed payment into credits and an invoice. Repeated confirmations have no further effect. */
export async function settle(paymentId: string, paymentRef: string) {
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [p] = await tx.update(s.payments).set({ status: "paid", paymentRef, paidAt: new Date() })
      .where(and(eq(s.payments.id, paymentId), eq(s.payments.status, "created"))).returning();
    if (!p) return;
    const pack = PACKS.find((x) => x.id === p.packId)!;
    await post(tx, { walletId: p.workspaceId, consumerId: p.workspaceId, kind: "purchase", credits: p.credits, refId: p.id, idemKey: `pay:${p.id}`, note: `${pack.name} pack`, actorId: p.createdBy });
    const [ws] = await tx.update(s.workspaces).set({ lowNotifiedAt: null }).where(eq(s.workspaces.id, p.workspaceId)).returning();
    const buyer = partyOf(ws);
    await createInvoice(tx, {
      workspaceId: ws.id, kind: "purchase", seller: env.seller, buyer, currency: p.currency, paymentId: p.id,
      lines: [{ description: `${pack.name} pack, ${p.credits} prepaid credits`, quantity: 1, unitMinor: p.netMinor, amountMinor: p.netMinor }],
      taxes: p.taxMinor ? taxesFor(p.netMinor, env.seller, buyer) : [],
    });
  });
}

/** Refund all or part of a purchase: money back through the provider, credits out of the wallet, credit note issued. */
export async function refund(paymentId: string, credits: number, note: string, actorId: string) {
  const db = await getDb();
  const p = await findPayment(paymentId);
  const totalMinor = p.netMinor + p.taxMinor;
  const amount = Math.round((totalMinor * credits) / p.credits);
  // Reserve the amount first so two administrators cannot refund the same payment twice.
  const reserved = await db.update(s.payments).set({ refundedMinor: sql`${s.payments.refundedMinor} + ${amount}` })
    .where(and(eq(s.payments.id, p.id), sql`${s.payments.status} in ('paid','refunded')`, sql`${s.payments.refundedMinor} + ${amount} <= ${totalMinor}`)).returning();
  if (!reserved.length || amount <= 0) throw badRequest("That is more than the amount left to refund on this payment.");
  try {
    if (p.provider === "razorpay") await callProvider("Razorpay", `https://api.razorpay.com/v1/payments/${p.paymentRef}/refund`, { method: "POST", headers: razorpayAuth(), body: JSON.stringify({ amount }) });
    if (p.provider === "stripe") await callProvider("Stripe", "https://api.stripe.com/v1/refunds", { method: "POST", headers: { authorization: `Bearer ${env.stripeSecretKey}`, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ payment_intent: p.paymentRef!, amount: String(amount) }) });
  } catch (e) {
    await db.update(s.payments).set({ refundedMinor: sql`${s.payments.refundedMinor} - ${amount}` }).where(eq(s.payments.id, p.id));
    throw e;
  }
  await db.transaction(async (tx) => {
    if (reserved[0].refundedMinor >= totalMinor) await tx.update(s.payments).set({ status: "refunded" }).where(eq(s.payments.id, p.id));
    await post(tx, { walletId: p.workspaceId, consumerId: p.workspaceId, kind: "refund", credits: -credits, refId: p.id, note, actorId, allowNegative: true });
    const [ws] = await tx.select().from(s.workspaces).where(eq(s.workspaces.id, p.workspaceId));
    const net = Math.round((p.netMinor * credits) / p.credits);
    await createInvoice(tx, {
      workspaceId: ws.id, kind: "credit_note", seller: env.seller, buyer: partyOf(ws), currency: p.currency, paymentId: p.id, note,
      lines: [{ description: `Refund of ${credits} credits`, quantity: 1, unitMinor: -net, amountMinor: -net }],
      taxes: p.taxMinor ? taxesFor(net, env.seller, partyOf(ws)).map((t) => ({ ...t, amountMinor: -t.amountMinor })) : [],
    });
  });
}

type NewInvoice = { workspaceId: string; clientId?: string; kind: "purchase" | "credit_note" | "client"; seller: InvoiceParty; buyer: InvoiceParty; currency: string; lines: InvoiceLine[]; taxes: { label: string; amountMinor: number }[]; paymentId?: string; note?: string };

/** Numbers run without gaps inside each Indian financial year, as GST rules require. */
async function createInvoice(tx: Tx, i: NewInvoice) {
  const ist = new Date(Date.now() + 5.5 * 3600_000);
  const y = ist.getUTCMonth() >= 3 ? ist.getUTCFullYear() : ist.getUTCFullYear() - 1;
  const fy = `${String(y).slice(2)}-${String(y + 1).slice(2)}`;
  const series = i.kind === "client" ? `A${i.workspaceId.slice(0, 4).toUpperCase()}` : i.kind === "credit_note" ? "CN" : "SB";
  const [n] = rows<{ value: number }>(await tx.execute(sql`
    insert into counters (name, value) values (${`invoice:${series}:${fy}`}, 1)
    on conflict (name) do update set value = counters.value + 1 returning value`));
  const [row] = await tx.insert(s.invoices).values({
    ...i, number: `${series}/${fy}/${String(n.value).padStart(5, "0")}`, totalMinor: sum(i.lines) + sum(i.taxes),
  }).returning();
  return row;
}

/** Invoice an agency client for one month of credits the agency paid for, plus the agency's markup. */
export async function invoiceClient(agency: Workspace, clientId: string, month: string) {
  const client = await getWorkspace(clientId);
  if (!client || client.parentId !== agency.id) throw notFound("That client");
  const from = new Date(`${month}-01T00:00:00Z`);
  const to = new Date(from); to.setUTCMonth(to.getUTCMonth() + 1);
  if (to > new Date()) throw badRequest("Choose a month that has ended.");
  const db = await getDb();
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${clientId + month}))`);
    const [dup] = await tx.select().from(s.invoices).where(and(eq(s.invoices.clientId, clientId), eq(s.invoices.note, `Usage for ${month}`)));
    if (dup) throw badRequest(`${client.name} was already invoiced for ${month} (${dup.number}).`);
    const used = rows<{ feature: string; credits: number }>(await tx.execute(sql`
      select feature, (-sum(credits))::int as credits from ledger
      where workspace_id = ${agency.id} and consumer_id = ${clientId} and feature is not null
        and created_at >= ${from.toISOString()}::timestamptz and created_at < ${to.toISOString()}::timestamptz
      group by feature having sum(credits) < 0`));
    if (!used.length) throw badRequest(`${client.name} used no agency-paid credits in ${month}.`);
    const starter = PACKS[0];
    const rate = (starter.price[agency.currency as Currency] / starter.credits) * (1 + client.markupPct / 100);
    const lines = used.map((u) => ({
      description: DEFAULT_PRICES.find((p) => p.feature === u.feature)?.label ?? u.feature,
      quantity: u.credits, unitMinor: Math.round(rate), amountMinor: Math.round(rate * u.credits),
    }));
    const seller = partyOf(agency), buyer = partyOf(client);
    return createInvoice(tx, { workspaceId: agency.id, clientId, kind: "client", seller, buyer, currency: agency.currency, lines, taxes: taxesFor(sum(lines), seller, buyer), note: `Usage for ${month}` });
  });
}

/* ---------- Webhooks ---------- */

export async function razorpayWebhook(raw: string, signature: string) {
  if (!env.razorpayWebhookSecret || !safeEqual(signature, hmac(env.razorpayWebhookSecret, raw))) throw new AppError(401, "Bad signature");
  const e = JSON.parse(raw);
  const pay = e.payload?.payment?.entity;
  if (e.event === "payment.captured" || e.event === "order.paid") await settleByOrder(pay.order_id, pay.id, pay.amount);
}

export async function stripeWebhook(raw: string, header: string) {
  const parts = header.split(",").map((p) => p.split("=") as [string, string]);
  const t = parts.find(([k]) => k === "t")?.[1] ?? "";
  const expected = hmac(env.stripeWebhookSecret, `${t}.${raw}`);
  const fresh = Math.abs(Date.now() / 1000 - Number(t)) < 300;
  if (!env.stripeWebhookSecret || !fresh || !parts.some(([k, v]) => k === "v1" && safeEqual(v, expected))) throw new AppError(401, "Bad signature");
  const e = JSON.parse(raw);
  const o = e.data?.object;
  if ((e.type === "checkout.session.completed" || e.type === "checkout.session.async_payment_succeeded") && o.payment_status === "paid")
    await settleByOrder(o.id, o.payment_intent, o.amount_total);
}

async function settleByOrder(orderRef: string, paymentRef: string, amountMinor: number) {
  const db = await getDb();
  const [p] = await db.select().from(s.payments).where(eq(s.payments.orderRef, orderRef));
  if (!p) return;
  if (p.netMinor + p.taxMinor !== amountMinor) throw new Error(`Amount mismatch on payment ${p.id}`);
  await settle(p.id, paymentRef);
}
