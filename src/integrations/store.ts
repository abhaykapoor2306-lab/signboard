import { and, eq, sql } from "drizzle-orm";
import { schema as s, tenant } from "@/db";
import type { Provider } from "@/db/schema";
import { decrypt, encrypt } from "@/lib/crypto";

const aad = (wsId: string, p: Provider) => `${wsId}:${p}`;

export async function saveIntegration(wsId: string, provider: Provider, secret: unknown, meta: Record<string, string>, sandbox = false) {
  const values = { workspaceId: wsId, provider, secret: encrypt(secret, aad(wsId, provider)), meta, sandbox, lastError: null };
  await tenant(wsId, (tx) => tx.insert(s.integrations).values(values).onConflictDoUpdate({ target: [s.integrations.workspaceId, s.integrations.provider], set: values }));
}
export async function readSecret<T>(wsId: string, provider: Provider) {
  const [row] = await tenant(wsId, (tx) => tx.select().from(s.integrations).where(eq(s.integrations.provider, provider)));
  return row ? { secret: decrypt<T>(row.secret, aad(wsId, provider)), meta: row.meta, sandbox: row.sandbox, id: row.id } : null;
}
export async function saveMeta(wsId: string, provider: Provider, meta: Record<string, string>) {
  await tenant(wsId, (tx) => tx.update(s.integrations).set({ meta: sql`${s.integrations.meta} || ${JSON.stringify(meta)}::jsonb` }).where(eq(s.integrations.provider, provider)));
}
export async function markSync(wsId: string, provider: Provider, error: string | null) {
  await tenant(wsId, (tx) => tx.update(s.integrations).set(error ? { lastError: error } : { lastError: null, lastSyncAt: new Date() }).where(and(eq(s.integrations.provider, provider))));
}
export async function removeIntegration(wsId: string, provider: Provider) {
  await tenant(wsId, (tx) => tx.delete(s.integrations).where(eq(s.integrations.provider, provider)));
}
