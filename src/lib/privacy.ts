import { eq, sql } from "drizzle-orm";
import { getDb, rows, schema as s, tenant } from "@/db";
import type { Workspace } from "./http";
import { writeAudit } from "./http";

/** Tables included in a data export. Secrets and binary files are left out. */
const EXPORTED = [
  "sites", "site_versions", "domains", "leads", "lead_events", "reminders", "wa_contacts", "wa_templates", "wa_automations", "wa_flows", "wa_messages",
  "seo_audits", "seo_keywords", "seo_ranks", "seo_daily", "site_traffic", "ad_campaigns", "ad_daily", "ad_changes", "contents", "ledger", "payments", "invoices", "audit_logs",
];

export async function exportWorkspace(ws: Workspace) {
  const data: Record<string, unknown[]> = {};
  // Runs as the tenant role, so row-level security also guards the export.
  await tenant(ws.id, async (tx) => {
    for (const t of EXPORTED) data[t] = rows(await tx.execute(sql.raw(`select * from ${t}`)));
    data.assets = rows(await tx.execute(sql`select id, name, mime, size, source, prompt, created_at from assets`));
  });
  return { exportedAt: new Date().toISOString(), workspace: { id: ws.id, name: ws.name, profile: ws.profile, createdAt: ws.createdAt }, data };
}

/**
 * Erase a workspace after its 30-day grace period. Everything that holds customer data goes.
 * Invoices, payments and the ledger stay because tax law requires them.
 */
export async function purgeWorkspace(id: string) {
  const db = await getDb();
  const tables = rows<{ table_name: string }>(await db.execute(sql`
    select c.table_name from information_schema.columns c join information_schema.tables t using (table_schema, table_name)
    where c.table_schema = 'public' and c.column_name = 'workspace_id' and t.table_type = 'BASE TABLE'`)).map((r) => r.table_name);
  const keep = new Set(["ledger", "wallets", "payments", "invoices", "provider_costs", "audit_logs"]);
  await db.transaction(async (tx) => {
    // Sites and leads cascade to their children, so order does not matter beyond doing every table.
    for (const t of tables) if (!keep.has(t)) await tx.execute(sql`delete from ${sql.identifier(t)} where workspace_id = ${id}`);
    await tx.delete(s.clientAssignments).where(eq(s.clientAssignments.clientId, id));
    await tx.update(s.workspaces).set({ status: "deleted", name: "Deleted workspace", profile: {}, brand: {} }).where(eq(s.workspaces.id, id));
  });
  await writeAudit({ workspaceId: id, actorLabel: "system", action: "workspace.purged" });
}

/** Erase one person's data on request: their lead, conversation and consent record. */
export async function erasePerson(wsId: string, leadId: string) {
  return tenant(wsId, async (tx) => {
    const [lead] = await tx.select().from(s.leads).where(eq(s.leads.id, leadId));
    if (!lead) return false;
    await tx.delete(s.waContacts).where(lead.phone ? sql`lead_id = ${leadId} or phone = ${lead.phone}` : eq(s.waContacts.leadId, leadId));
    await tx.delete(s.leads).where(eq(s.leads.id, leadId));
    return true;
  });
}
