import { and, eq, gte, sql } from "drizzle-orm";
import { getDb, rows, schema as s, type Tx } from "@/db";
import { AppError, getWorkspace, type Workspace } from "@/lib/http";
import { notify } from "@/lib/notify";
import type { Feature } from "./catalog";

export const payerId = (ws: Workspace) => (ws.billingMode === "agency" && ws.parentId ? ws.parentId : ws.id);

type Entry = {
  walletId: string; consumerId: string; credits: number;
  kind: "purchase" | "usage" | "refund" | "adjustment" | "bonus";
  feature?: string; refId?: string; idemKey?: string; note?: string; actorId?: string | null;
  /** Clawbacks after a payment refund may take a wallet below zero; ordinary use may not. */
  allowNegative?: boolean;
};

/** The only place a balance changes. The wallet row is locked, so concurrent spends cannot overdraw it. */
export async function post(tx: Tx, e: Entry) {
  if (e.idemKey) {
    const [dup] = await tx.select().from(s.ledger).where(eq(s.ledger.idemKey, e.idemKey));
    if (dup) return { balance: dup.balanceAfter, entryId: dup.id, duplicate: true };
  }
  await tx.insert(s.wallets).values({ workspaceId: e.walletId }).onConflictDoNothing();
  const [w] = await tx.select().from(s.wallets).where(eq(s.wallets.workspaceId, e.walletId)).for("update");
  const balance = w.balance + e.credits;
  if (e.credits < 0 && balance < 0 && !e.allowNegative)
    throw new AppError(402, `This needs ${-e.credits} credits and ${w.balance} are left. Buy credits to continue.`, "insufficient_credits");
  await tx.update(s.wallets).set({ balance }).where(eq(s.wallets.workspaceId, e.walletId));
  const [row] = await tx.insert(s.ledger).values({
    workspaceId: e.walletId, consumerId: e.consumerId, kind: e.kind, feature: e.feature, credits: e.credits,
    balanceAfter: balance, refId: e.refId, idemKey: e.idemKey, note: e.note, actorId: e.actorId ?? null,
  }).returning({ id: s.ledger.id });
  return { balance, entryId: row.id, duplicate: false };
}

export async function monthUsage(consumerId: string) {
  const db = await getDb();
  const start = new Date(); start.setUTCDate(1); start.setUTCHours(0, 0, 0, 0);
  const [r] = await db.select({ used: sql<number>`coalesce(-sum(${s.ledger.credits}), 0)::int` }).from(s.ledger)
    .where(and(eq(s.ledger.consumerId, consumerId), gte(s.ledger.createdAt, start), sql`${s.ledger.feature} is not null`));
  return r.used;
}

/**
 * Charge for a feature, run it, and give the credits back if it fails.
 * `run` returns what the provider cost us, which feeds the gross-margin report.
 */
export async function charged<T>(
  wsId: string, feature: Feature, opts: { actorId?: string | null; refId?: string; note?: string; units?: number },
  run: () => Promise<{ value: T; costMicros?: number; provider?: string }>,
): Promise<T> {
  const db = await getDb();
  const ws = (await getWorkspace(wsId))!;
  const [price] = await db.select().from(s.featurePrices).where(eq(s.featurePrices.feature, feature));
  const credits = price.credits * (opts.units ?? 1);
  const walletId = payerId(ws);

  if (ws.monthlyCreditLimit !== null && (await monthUsage(ws.id)) + credits > ws.monthlyCreditLimit)
    throw new AppError(402, `This would pass the workspace's monthly limit of ${ws.monthlyCreditLimit} credits.`, "limit_reached");

  const spend = credits === 0 ? null : await db.transaction((tx) =>
    post(tx, { walletId, consumerId: ws.id, kind: "usage", feature, credits: -credits, refId: opts.refId, note: opts.note ?? price.label, actorId: opts.actorId }));

  let out: Awaited<ReturnType<typeof run>>;
  try {
    out = await run();
  } catch (e) {
    if (spend) await db.transaction((tx) =>
      post(tx, { walletId, consumerId: ws.id, kind: "refund", feature, credits, refId: spend.entryId, idemKey: `refund:${spend.entryId}`, note: `${price.label} failed, credits returned` }));
    throw e;
  }
  if (out.costMicros) await db.insert(s.providerCosts).values({ workspaceId: ws.id, feature, provider: out.provider ?? "", costMicros: out.costMicros });
  if (spend) await warnIfLow(walletId, spend.balance);
  return out.value;
}

/** One warning each time the balance crosses the threshold; buying credits re-arms it. */
async function warnIfLow(walletId: string, balance: number) {
  const db = await getDb();
  const armed = await db.update(s.workspaces).set({ lowNotifiedAt: new Date() })
    .where(and(eq(s.workspaces.id, walletId), sql`${s.workspaces.lowNotifiedAt} is null`, sql`${s.workspaces.lowBalanceAt} >= ${balance}`))
    .returning({ id: s.workspaces.id });
  if (armed.length) await notify(walletId, {
    title: `${balance} credits left`, body: "Buy credits to keep AI, WhatsApp and SEO tools running.", link: `/w/${walletId}/billing`, email: true,
  });
}

/** Admin correction, always with a reason. */
export async function adjust(wsId: string, credits: number, note: string, actorId: string) {
  const db = await getDb();
  return db.transaction((tx) => post(tx, { walletId: wsId, consumerId: wsId, kind: "adjustment", credits, note, actorId }));
}

export async function balanceOf(walletId: string) {
  const db = await getDb();
  return (await db.select().from(s.wallets).where(eq(s.wallets.workspaceId, walletId)))[0]?.balance ?? 0;
}

export async function dailyUsage(consumerIds: string[], days = 30) {
  const db = await getDb();
  return rows<{ consumer_id: string; feature: string; day: string; credits: number }>(await db.execute(sql`
    select consumer_id, feature, to_char(created_at, 'YYYY-MM-DD') as day, (-sum(credits))::int as credits from ledger
    where consumer_id in (${sql.join(consumerIds.map((i) => sql`${i}::uuid`), sql`, `)}) and feature is not null
      and created_at > now() - make_interval(days => ${days})
    group by 1, 2, 3 order by 3`));
}
