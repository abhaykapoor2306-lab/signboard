import { and, desc, eq, gt, inArray, isNull, or, sql } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import type { Role } from "@/db/schema";
import { WELCOME_CREDITS, CURRENCIES } from "@/billing/catalog";
import { post, balanceOf, payerId } from "@/billing/credits";
import { randomToken, sha256 } from "@/lib/crypto";
import { env } from "@/lib/env";
import { AppError, badRequest, getWorkspace, notFound, resolveRole, route, writeAudit, z, zEmail, zText, type User, type Workspace } from "@/lib/http";
import { sendMail } from "@/lib/notify";
import { invitableRoles, PERMISSIONS, ROLE_LABELS, ROLE_PERMISSIONS, type Permission } from "@/lib/permissions";
import { every } from "@/lib/jobs";
import { exportWorkspace, purgeWorkspace } from "@/lib/privacy";

const zProfile = z.object({
  legalName: z.string().max(160), industry: z.string().max(60), description: z.string().max(1000), email: z.string().max(200), phone: z.string().max(30),
  address: z.string().max(300), city: z.string().max(80), state: z.string().max(80), country: z.string().max(2), postalCode: z.string().max(20), taxId: z.string().max(30),
}).partial();

async function createWorkspace(user: User, v: { name: string; type: "business" | "agency"; currency: string; profile?: object; parentId?: string; billingMode?: "self" | "agency"; markupPct?: number }) {
  const db = await getDb();
  return db.transaction(async (tx) => {
    const [ws] = await tx.insert(s.workspaces).values(v).returning();
    // Client workspaces are reached through the agency membership, so they get no owner row.
    if (!v.parentId) {
      await tx.insert(s.memberships).values({ workspaceId: ws.id, userId: user.id, role: v.type === "agency" ? "agency_owner" : "business_owner" });
      // One welcome grant per person, however many workspaces they open.
      const [had] = await tx.select().from(s.ledger).where(eq(s.ledger.idemKey, `welcome:${user.id}`));
      if (!had) await post(tx, { walletId: ws.id, consumerId: ws.id, kind: "bonus", credits: WELCOME_CREDITS, idemKey: `welcome:${user.id}`, note: "Welcome credits", actorId: user.id });
    }
    return ws;
  });
}

route("GET /workspaces", { summary: "Workspaces you can open" }, async (c) => {
  const db = await getDb();
  const mine = await db.select({ ws: s.workspaces, role: s.memberships.role }).from(s.memberships)
    .innerJoin(s.workspaces, eq(s.workspaces.id, s.memberships.workspaceId))
    .where(and(eq(s.memberships.userId, c.user.id), sql`${s.workspaces.status} <> 'deleted'`)).orderBy(s.workspaces.name);
  const parents = mine.filter((m) => m.ws.type === "agency").map((m) => m.ws.id);
  const candidates = parents.length ? await db.select().from(s.workspaces).where(and(inArray(s.workspaces.parentId, parents), sql`${s.workspaces.status} <> 'deleted'`)).orderBy(s.workspaces.name) : [];
  const clients = [];
  for (const ws of candidates) { const role = await resolveRole(c.user.id, ws); if (role) clients.push({ ws, role }); }
  return { workspaces: [...mine, ...clients].map(({ ws, role }) => ({ id: ws.id, name: ws.name, type: ws.type, parentId: ws.parentId, status: ws.status, role, roleLabel: ROLE_LABELS[role] })) };
});

route("POST /workspaces", {
  summary: "Create a workspace", limit: [20, 3600],
  body: z.object({ name: zText(80), type: z.enum(["business", "agency"]), currency: z.enum(CURRENCIES).default("INR"), industry: z.string().max(60).optional(), city: z.string().max(80).optional(), country: z.string().length(2).optional() }),
}, async (c) => {
  if (!c.user.emailVerifiedAt) throw new AppError(403, "Confirm your email address first. Check your inbox for the link.", "unverified");
  const { industry, city, country, ...v } = c.body;
  const ws = await createWorkspace(c.user, { ...v, profile: { industry, city, country, email: c.user.email } });
  await writeAudit({ workspaceId: ws.id, actorId: c.user.id, actorLabel: c.user.email, action: "workspace.created", ip: c.ip });
  return { id: ws.id };
});

/** Client workspaces wear their agency's branding. */
async function brandFor(ws: Workspace) {
  const agency = ws.parentId ? await getWorkspace(ws.parentId) : ws.type === "agency" ? ws : null;
  const b = agency?.brand ?? {};
  return { name: b.name || (agency && b.color ? agency.name : env.platformName), color: b.color ?? null, logo: b.logoAssetId ? `/api/public/assets/${b.logoAssetId}` : null, supportEmail: b.supportEmail ?? null };
}

route("GET /w/:ws", { summary: "Workspace details", whenLocked: true }, async (c) => {
  const { ws } = c;
  return {
    id: ws.id, name: ws.name, type: ws.type, parentId: ws.parentId, status: ws.status, profile: ws.profile, currency: ws.currency, timezone: ws.timezone,
    monthlyCreditLimit: ws.monthlyCreditLimit, lowBalanceAt: ws.lowBalanceAt, deleteAfter: ws.deleteAfter, ownBrand: ws.brand, billingMode: ws.billingMode,
    role: c.role, roleLabel: ROLE_LABELS[c.role], permissions: c.permissions, brand: await brandFor(ws), balance: await balanceOf(payerId(ws)),
    user: c.user && { id: c.user.id, name: c.user.name, email: c.user.email, platformRole: c.user.platformRole }, sandbox: env.sandbox, demo: env.demo,
  };
});

route("PATCH /w/:ws", {
  perm: "settings.manage", summary: "Update profile and branding",
  body: z.object({
    name: zText(80).optional(), profile: zProfile.optional(), currency: z.enum(CURRENCIES).optional(), timezone: z.string().max(60).optional(),
    brand: z.object({ name: z.string().max(60), color: z.string().regex(/^#[0-9a-fA-F]{6}$/), logoAssetId: z.uuid().or(z.literal("")), portalHost: z.string().max(200), supportEmail: z.string().max(200) }).partial().optional(),
  }),
}, async (c) => {
  const db = await getDb();
  if (c.body.currency && c.body.currency !== c.ws.currency && !c.permissions.includes("billing.manage")) throw new AppError(403, "Only the owner can change the currency.");
  if (c.body.brand && c.ws.type !== "agency") throw badRequest("Branding belongs to agency workspaces.");
  if (c.body.brand?.portalHost) {
    const [taken] = await db.select({ id: s.workspaces.id }).from(s.workspaces).where(and(sql`${s.workspaces.brand}->>'portalHost' = ${c.body.brand.portalHost}`, sql`${s.workspaces.id} <> ${c.ws.id}`));
    if (taken) throw badRequest("Another agency already uses that portal address.");
  }
  await db.update(s.workspaces).set({
    ...c.body, profile: c.body.profile ? { ...c.ws.profile, ...c.body.profile } : undefined, brand: c.body.brand ? { ...c.ws.brand, ...c.body.brand } : undefined,
  }).where(eq(s.workspaces.id, c.ws.id));
  await c.audit("workspace.updated", undefined, { fields: Object.keys(c.body) });
});

route("DELETE /w/:ws", { demoLocked: true, perm: "workspace.delete", summary: "Schedule deletion", body: z.object({ confirmName: z.string() }) }, async (c) => {
  if (c.body.confirmName.trim() !== c.ws.name) throw badRequest("Type the workspace name exactly to confirm.");
  const db = await getDb();
  const kids = await db.select({ id: s.workspaces.id }).from(s.workspaces).where(and(eq(s.workspaces.parentId, c.ws.id), sql`${s.workspaces.status} <> 'deleted'`));
  if (kids.length) throw badRequest("Delete or hand over the client workspaces first.");
  const deleteAfter = new Date(Date.now() + 30 * 86400_000);
  await db.update(s.workspaces).set({ status: "deleting", deleteAfter }).where(eq(s.workspaces.id, c.ws.id));
  await c.audit("workspace.delete_scheduled", undefined, { deleteAfter });
  return { deleteAfter };
});
route("POST /w/:ws/restore", { perm: "workspace.delete", whenLocked: true, summary: "Cancel a scheduled deletion" }, async (c) => {
  if (c.ws.status !== "deleting") throw badRequest("This workspace is not scheduled for deletion.");
  await (await getDb()).update(s.workspaces).set({ status: "active", deleteAfter: null }).where(eq(s.workspaces.id, c.ws.id));
  await c.audit("workspace.delete_cancelled");
});
every("purge-workspaces", 60, async () => {
  const db = await getDb();
  for (const w of await db.select({ id: s.workspaces.id }).from(s.workspaces).where(and(eq(s.workspaces.status, "deleting"), sql`${s.workspaces.deleteAfter} < now()`))) await purgeWorkspace(w.id);
});

route("GET /w/:ws/export", { perm: "data.export", whenLocked: true, limit: [5, 3600], summary: "Download all workspace data" }, async (c) => {
  await c.audit("workspace.exported");
  return new Response(JSON.stringify(await exportWorkspace(c.ws), null, 2), { headers: { "content-type": "application/json", "content-disposition": `attachment; filename="workspace-${c.ws.id.slice(0, 8)}.json"` } });
});

/* ---------- Team ---------- */

route("GET /w/:ws/team", { summary: "People in the workspace" }, async (c) => {
  const db = await getDb();
  const members = await db.select({ id: s.users.id, name: s.users.name, email: s.users.email, role: s.memberships.role }).from(s.memberships)
    .innerJoin(s.users, eq(s.users.id, s.memberships.userId)).where(eq(s.memberships.workspaceId, c.ws.id)).orderBy(s.users.name);
  // Agency staff who work on this client can be assigned leads too.
  const agencyStaff = c.ws.parentId ? await db.select({ id: s.users.id, name: s.users.name, email: s.users.email, role: s.memberships.role }).from(s.memberships)
    .innerJoin(s.users, eq(s.users.id, s.memberships.userId))
    .where(and(eq(s.memberships.workspaceId, c.ws.parentId), or(inArray(s.memberships.role, ["agency_owner", "agency_admin"]), sql`exists (select 1 from client_assignments a where a.client_id = ${c.ws.id} and a.user_id = ${s.memberships.userId})`))) : [];
  const pending = c.permissions.includes("team.manage")
    ? await db.select({ id: s.invites.id, email: s.invites.email, role: s.invites.role, expiresAt: s.invites.expiresAt }).from(s.invites).where(and(eq(s.invites.workspaceId, c.ws.id), isNull(s.invites.acceptedAt), gt(s.invites.expiresAt, new Date()))) : [];
  return { members: members.map(label), agencyStaff: agencyStaff.map(label), invites: pending.map(label), roles: invitableRoles(c.ws).map((r) => ({ role: r, label: ROLE_LABELS[r], permissions: ROLE_PERMISSIONS[r].map((p) => PERMISSIONS[p]) })) };
});
const label = <T extends { role: Role }>(m: T) => ({ ...m, roleLabel: ROLE_LABELS[m.role] });

const zRole = z.enum(["agency_admin", "agency_employee", "agency_client", "business_employee"]);

route("POST /w/:ws/team/invites", { perm: "team.manage", limit: [30, 3600], summary: "Invite someone", body: z.object({ email: zEmail, role: zRole }) }, async (c) => {
  if (!invitableRoles(c.ws).includes(c.body.role)) throw badRequest("That role does not exist in this kind of workspace.");
  const token = randomToken();
  const db = await getDb();
  await db.delete(s.invites).where(and(eq(s.invites.workspaceId, c.ws.id), eq(s.invites.email, c.body.email), isNull(s.invites.acceptedAt)));
  await db.insert(s.invites).values({ ...c.body, workspaceId: c.ws.id, hash: sha256(token), expiresAt: new Date(Date.now() + 7 * 86400_000) });
  const url = `${env.appUrl}/invite?token=${token}`;
  const brand = await brandFor(c.ws);
  await sendMail(c.body.email, `Join ${c.ws.name} on ${brand.name}`, `${c.actorLabel} invited you to ${c.ws.name} as ${ROLE_LABELS[c.body.role].toLowerCase()}.\n\nAccept here within 7 days:\n${url}`);
  await c.audit("team.invited", c.body.email, { role: c.body.role });
  return { ok: true, ...(env.sandbox && !env.resendKey ? { devLink: url } : {}) };
});
route("DELETE /w/:ws/team/invites/:id", { perm: "team.manage", summary: "Withdraw an invite" }, async (c) => {
  await (await getDb()).delete(s.invites).where(and(eq(s.invites.id, c.params.id), eq(s.invites.workspaceId, c.ws.id)));
});
route("POST /invites/accept", { summary: "Accept an invite", limit: [20, 900], body: z.object({ token: z.string().max(200) }) }, async (c) => {
  const db = await getDb();
  const [inv] = await db.select().from(s.invites).where(and(eq(s.invites.hash, sha256(c.body.token)), isNull(s.invites.acceptedAt), gt(s.invites.expiresAt, new Date())));
  if (!inv) throw badRequest("This invite has expired or was already used. Ask for a new one.");
  if (inv.email !== c.user.email) throw new AppError(403, `This invite is for ${inv.email}. Sign in with that address to accept it.`);
  await db.transaction(async (tx) => {
    await tx.insert(s.memberships).values({ workspaceId: inv.workspaceId, userId: c.user.id, role: inv.role }).onConflictDoNothing();
    await tx.update(s.invites).set({ acceptedAt: new Date() }).where(eq(s.invites.id, inv.id));
    // Reaching the inbox proves the address.
    await tx.update(s.users).set({ emailVerifiedAt: sql`coalesce(email_verified_at, now())` }).where(eq(s.users.id, c.user.id));
  });
  await writeAudit({ workspaceId: inv.workspaceId, actorId: c.user.id, actorLabel: c.user.email, action: "team.joined", ip: c.ip });
  return { workspaceId: inv.workspaceId };
});

async function editableMember(wsId: string, userId: string) {
  const [m] = await (await getDb()).select().from(s.memberships).where(and(eq(s.memberships.workspaceId, wsId), eq(s.memberships.userId, userId)));
  if (!m) throw notFound("That person");
  if (m.role === "agency_owner" || m.role === "business_owner") throw badRequest("The owner's role cannot be changed.");
  return m;
}
route("PATCH /w/:ws/team/:userId", { perm: "team.manage", summary: "Change someone's role", body: z.object({ role: zRole }) }, async (c) => {
  await editableMember(c.ws.id, c.params.userId);
  if (!invitableRoles(c.ws).includes(c.body.role)) throw badRequest("That role does not exist in this kind of workspace.");
  await (await getDb()).update(s.memberships).set({ role: c.body.role }).where(and(eq(s.memberships.workspaceId, c.ws.id), eq(s.memberships.userId, c.params.userId)));
  await c.audit("team.role_changed", c.params.userId, { role: c.body.role });
});
route("DELETE /w/:ws/team/:userId", { perm: "team.manage", summary: "Remove someone" }, async (c) => {
  await editableMember(c.ws.id, c.params.userId);
  const db = await getDb();
  await db.delete(s.memberships).where(and(eq(s.memberships.workspaceId, c.ws.id), eq(s.memberships.userId, c.params.userId)));
  if (c.ws.type === "agency") await db.execute(sql`delete from client_assignments where user_id = ${c.params.userId} and client_id in (select id from workspaces where parent_id = ${c.ws.id})`);
  await c.audit("team.removed", c.params.userId);
});

/* ---------- Agency clients ---------- */

route("GET /w/:ws/clients", { perm: "clients.manage", summary: "Agency client workspaces" }, async (c) => {
  const db = await getDb();
  const clients = await db.select({
    id: s.workspaces.id, name: s.workspaces.name, status: s.workspaces.status, billingMode: s.workspaces.billingMode, markupPct: s.workspaces.markupPct, monthlyCreditLimit: s.workspaces.monthlyCreditLimit, createdAt: s.workspaces.createdAt,
    sites: sql<number>`(select count(*)::int from sites x where x.workspace_id = workspaces.id)`,
    live: sql<number>`(select count(*)::int from sites x where x.workspace_id = workspaces.id and x.live_deployment_id is not null)`,
    leads30: sql<number>`(select count(*)::int from leads x where x.workspace_id = workspaces.id and x.created_at > now() - interval '30 days')`,
    credits30: sql<number>`(select coalesce(-sum(credits),0)::int from ledger x where x.consumer_id = workspaces.id and x.feature is not null and x.created_at > now() - interval '30 days')`,
    staff: sql<string[]>`(select coalesce(json_agg(a.user_id), '[]') from client_assignments a where a.client_id = workspaces.id)`,
  }).from(s.workspaces).where(and(eq(s.workspaces.parentId, c.ws.id), sql`${s.workspaces.status} <> 'deleted'`)).orderBy(s.workspaces.name);
  return { clients };
});
route("POST /w/:ws/clients", {
  perm: "clients.manage", summary: "Add a client",
  body: z.object({ name: zText(80), industry: z.string().max(60).optional(), city: z.string().max(80).optional(), billingMode: z.enum(["self", "agency"]).default("agency"), markupPct: z.number().int().min(0).max(500).default(0) }),
}, async (c) => {
  const { industry, city, ...v } = c.body;
  const ws = await createWorkspace(c.user, { ...v, type: "business", currency: c.ws.currency, parentId: c.ws.id, profile: { industry, city, country: c.ws.profile.country } });
  await c.audit("client.created", ws.name);
  return { id: ws.id };
});
route("PATCH /w/:ws/clients/:clientId", {
  perm: "clients.manage", summary: "Change client billing, limit or assigned staff",
  body: z.object({ billingMode: z.enum(["self", "agency"]).optional(), markupPct: z.number().int().min(0).max(500).optional(), monthlyCreditLimit: z.number().int().min(0).nullable().optional(), staff: z.array(z.uuid()).max(200).optional() }),
}, async (c) => {
  const client = await getWorkspace(c.params.clientId);
  if (client?.parentId !== c.ws.id) throw notFound("That client");
  const { staff, ...v } = c.body;
  const db = await getDb();
  await db.transaction(async (tx) => {
    if (Object.keys(v).length) await tx.update(s.workspaces).set(v).where(eq(s.workspaces.id, client.id));
    if (staff) {
      const valid = staff.length ? await tx.select({ id: s.memberships.userId }).from(s.memberships).where(and(eq(s.memberships.workspaceId, c.ws.id), inArray(s.memberships.userId, staff))) : [];
      await tx.delete(s.clientAssignments).where(eq(s.clientAssignments.clientId, client.id));
      if (valid.length) await tx.insert(s.clientAssignments).values(valid.map((m) => ({ clientId: client.id, userId: m.id })));
    }
  });
  await c.audit("client.updated", client.name, c.body);
});

/* ---------- API keys, notifications, activity ---------- */

const KEY_SCOPES: Permission[] = ["site.read", "site.write", "site.publish", "lead.read", "lead.write", "lead.export", "wa.read", "wa.send", "seo.read", "ads.read", "billing.read"];
route("GET /w/:ws/api-keys", { perm: "integrations.manage", summary: "API keys" }, async (c) => ({
  scopes: KEY_SCOPES.map((k) => ({ key: k, label: PERMISSIONS[k] })),
  keys: await (await getDb()).select({ id: s.apiKeys.id, name: s.apiKeys.name, prefix: s.apiKeys.prefix, scopes: s.apiKeys.scopes, lastUsedAt: s.apiKeys.lastUsedAt }).from(s.apiKeys).where(and(eq(s.apiKeys.workspaceId, c.ws.id), isNull(s.apiKeys.revokedAt))).orderBy(desc(s.apiKeys.createdAt)),
}));
route("POST /w/:ws/api-keys", { perm: "integrations.manage", summary: "Create an API key", body: z.object({ name: zText(60), scopes: z.array(z.enum(KEY_SCOPES as [Permission, ...Permission[]])).min(1, "Choose at least one permission") }) }, async (c) => {
  // A key can never do more than the person who made it.
  const scopes = c.body.scopes.filter((x) => c.permissions.includes(x));
  const key = `sb_${randomToken(30)}`;
  await (await getDb()).insert(s.apiKeys).values({ workspaceId: c.ws.id, name: c.body.name, scopes, prefix: key.slice(0, 9), hash: sha256(key) });
  await c.audit("api_key.created", c.body.name, { scopes });
  return { key };
});
route("DELETE /w/:ws/api-keys/:id", { perm: "integrations.manage", summary: "Revoke an API key" }, async (c) => {
  await (await getDb()).update(s.apiKeys).set({ revokedAt: new Date() }).where(and(eq(s.apiKeys.id, c.params.id), eq(s.apiKeys.workspaceId, c.ws.id)));
  await c.audit("api_key.revoked", c.params.id);
});

route("GET /w/:ws/notifications", { summary: "Notifications" }, async (c) => ({
  items: await c.tenant((tx) => tx.select().from(s.notifications).where(or(isNull(s.notifications.userId), eq(s.notifications.userId, c.actorId ?? c.ws.id))).orderBy(desc(s.notifications.createdAt)).limit(30)),
}));
route("POST /w/:ws/notifications/read", { summary: "Mark notifications read", whenLocked: true }, async (c) => {
  await c.tenant((tx) => tx.update(s.notifications).set({ readAt: new Date() }).where(and(isNull(s.notifications.readAt), or(isNull(s.notifications.userId), eq(s.notifications.userId, c.actorId ?? c.ws.id)))));
});
route("GET /w/:ws/activity", { perm: "audit.read", summary: "Activity log" }, async (c) => ({
  items: await c.tenant((tx) => tx.select().from(s.auditLogs).orderBy(desc(s.auditLogs.createdAt)).limit(200)),
}));
