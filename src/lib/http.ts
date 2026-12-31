import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { z, type ZodType } from "zod";
import { getDb, rows, schema as s, tenant, type Tx } from "@/db";
import type { Role } from "@/db/schema";
import { sha256, unsign } from "./crypto";
import { appHosts, env } from "./env";
import { isAppHost } from "./hosts";
import { ROLE_PERMISSIONS, type Permission } from "./permissions";
import { captureError, ProviderError } from "./errors";

/** An error whose message is safe and useful to show the person. */
export class AppError extends Error {
  constructor(public status: number, message: string, public code = "error", public extra?: Record<string, unknown>) { super(message); }
}
export const notFound = (what: string) => new AppError(404, `${what} was not found.`, "not_found");
export const badRequest = (m: string) => new AppError(400, m, "bad_request");

export type User = Pick<typeof s.users.$inferSelect, "id" | "email" | "name" | "platformRole" | "emailVerifiedAt">;
export type Workspace = typeof s.workspaces.$inferSelect;

export type Ctx<B = any, Q = any> = {
  req: Request; url: URL; ip: string;
  params: Record<string, string>; body: B; query: Q;
  user: User; ws: Workspace; role: Role; permissions: Permission[]; actorLabel: string;
  /** Set when the call was made with an API key: there is no person behind it. */
  viaApiKey: boolean;
  actorId: string | null;
  tenant: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
  audit: (action: string, target?: string, meta?: Record<string, unknown>) => Promise<void>;
};

type Auth = "public" | "user" | "workspace" | "ops" | "super";
type Options<B, Q> = {
  auth?: Auth; perm?: Permission; body?: ZodType<B>; query?: ZodType<Q>;
  /** Requests per window, per caller. */
  limit?: [count: number, seconds: number];
  /** Allowed while the workspace is suspended or scheduled for deletion. */
  whenLocked?: boolean;
  /** Webhooks and public forms: skip the same-origin check and read the raw body. */
  external?: boolean;
  /** Would spoil the shared demo for the next visitor, so it is refused there. */
  demoLocked?: boolean;
  summary: string;
};
export type Route = Options<any, any> & { method: string; path: string; pattern: RegExp; names: string[]; handler: (c: Ctx) => Promise<unknown> };

export const routes: Route[] = [];

export function route<B = undefined, Q = undefined>(spec: string, options: Options<B, Q>, handler: (c: Ctx<B, Q>) => Promise<unknown>) {
  const [method, path] = spec.split(" ");
  const names: string[] = [];
  const pattern = new RegExp("^" + path.replace(/:(\w+)/g, (_, n) => { names.push(n); return "([^/]+)"; }) + "$");
  const auth = options.auth ?? (path.startsWith("/w/:ws") ? "workspace" : "user");
  routes.push({ ...options, auth, method, path, pattern, names, handler: handler as Route["handler"] });
}

export const json = (data: unknown, status = 200, headers?: HeadersInit) =>
  Response.json(data, { status, headers: { "cache-control": "no-store", ...headers } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function clientIp(req: Request) {
  // The last entry is the one our own proxy appended; earlier entries can be forged by the caller.
  return req.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "local";
}

/** Fixed-window limiter in Postgres, so it holds across server instances. */
export async function rateLimit(key: string, count: number, seconds: number) {
  const db = await getDb();
  const [row] = rows<{ count: number }>(await db.execute(sql`
    insert into rate_limits (key, count, reset_at) values (${key}, 1, now() + make_interval(secs => ${seconds}))
    on conflict (key) do update set
      count = case when rate_limits.reset_at < now() then 1 else rate_limits.count + 1 end,
      reset_at = case when rate_limits.reset_at < now() then excluded.reset_at else rate_limits.reset_at end
    returning count`));
  if (Number(row.count) > count) throw new AppError(429, "Too many requests. Wait a moment and try again.", "rate_limited");
}

export function readCookie(req: Request, name: string) {
  return req.headers.get("cookie")?.split(/;\s*/).find((c) => c.startsWith(name + "="))?.slice(name.length + 1);
}

export async function sessionUser(req: { headers: Headers }): Promise<User | null> {
  const token = readCookie(req as Request, "sid");
  if (!token) return null;
  const db = await getDb();
  if (env.demo) {
    // Demo sessions are signed rather than stored, so any server instance recognises them.
    const claim = unsign<{ demo: string }>(token);
    const [u] = claim ? await db.select().from(s.users).where(and(eq(s.users.id, claim.demo), eq(s.users.status, "active"))) : [];
    return u ? { id: u.id, email: u.email, name: u.name, platformRole: u.platformRole, emailVerifiedAt: u.emailVerifiedAt } : null;
  }
  const [row] = await db.select({ u: s.users }).from(s.sessions).innerJoin(s.users, eq(s.users.id, s.sessions.userId))
    .where(and(eq(s.sessions.hash, sha256(token)), gt(s.sessions.expiresAt, new Date()), eq(s.users.status, "active")));
  if (!row) return null;
  const { id, email, name, platformRole, emailVerifiedAt } = row.u;
  return { id, email, name, platformRole, emailVerifiedAt };
}

/**
 * Work out what a person may do in a workspace. Direct membership wins. Otherwise agency owners and
 * administrators reach every client workspace, and agency employees only the ones assigned to them.
 */
export async function resolveRole(userId: string, ws: Workspace): Promise<Role | null> {
  const db = await getDb();
  const roleIn = async (id: string) =>
    (await db.select().from(s.memberships).where(and(eq(s.memberships.workspaceId, id), eq(s.memberships.userId, userId))))[0]?.role;
  const direct = await roleIn(ws.id);
  if (direct) return direct;
  if (!ws.parentId) return null;
  const agency = await roleIn(ws.parentId);
  if (agency === "agency_owner" || agency === "agency_admin") return agency;
  if (agency === "agency_employee") {
    const [a] = await db.select().from(s.clientAssignments)
      .where(and(eq(s.clientAssignments.clientId, ws.id), eq(s.clientAssignments.userId, userId)));
    if (a) return agency;
  }
  return null;
}

export async function getWorkspace(id: string): Promise<Workspace | undefined> {
  if (!UUID.test(id)) return undefined;
  const db = await getDb();
  return (await db.select().from(s.workspaces).where(eq(s.workspaces.id, id)))[0];
}

export async function writeAudit(entry: Omit<typeof s.auditLogs.$inferInsert, "id" | "createdAt">) {
  await (await getDb()).insert(s.auditLogs).values(entry);
}

export async function dispatch(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/^\/api/, "") || "/";
  try {
    let match: RegExpMatchArray | null = null;
    const r = routes.find((x) => x.method === req.method && (match = path.match(x.pattern)));
    if (!r || !match) throw notFound("That endpoint");
    const params = Object.fromEntries(r.names.map((n, i) => [n, decodeURIComponent(match![i + 1])]));
    for (const [k, v] of Object.entries(params))
      if ((k === "ws" || k === "id" || k.endsWith("Id")) && !UUID.test(v)) throw notFound("That item");

    const ip = clientIp(req);
    const c = { req, url, ip, params, viaApiKey: false, actorId: null, permissions: [] as Permission[], actorLabel: "public" } as unknown as Ctx;

    const bearer = req.headers.get("authorization")?.match(/^Bearer (sb_\S+)$/)?.[1];
    if (r.auth === "workspace" && bearer) await authorizeKey(c, bearer);
    else if (r.auth !== "public") {
      const user = await sessionUser(req);
      if (!user) throw new AppError(401, "Sign in to continue.", "unauthenticated");
      if (!r.external && req.method !== "GET") assertSameOrigin(req);
      c.user = user; c.actorId = user.id; c.actorLabel = user.email;
    }
    if (r.demoLocked && env.demo) throw new AppError(403, "This is turned off in the shared demo. Connect a database to use it.", "demo");
    if (r.auth === "ops" && !c.user.platformRole) throw notFound("That endpoint");
    if (r.auth === "super" && c.user.platformRole !== "super_admin")
      throw new AppError(403, "Only a platform super administrator can do this.", "forbidden");
    if (r.auth === "workspace") await authorizeWorkspace(c, r);

    const [count, seconds] = r.limit ?? [600, 60];
    await rateLimit(`${r.limit ? r.method + r.path : "api"}:${c.actorId ?? c.ws?.id ?? ip}`, count, seconds);

    if (r.query) c.query = parse(r.query, Object.fromEntries(url.searchParams));
    if (r.body) {
      if (Number(req.headers.get("content-length") ?? 0) > 2_000_000) throw new AppError(413, "That request is too large.");
      c.body = parse(r.body, await req.json().catch(() => { throw badRequest("The request body is not valid JSON."); }));
    }
    c.audit = (action, target, meta) =>
      writeAudit({ workspaceId: c.ws?.id ?? null, actorId: c.actorId, actorLabel: c.actorLabel, action, target, meta: meta ?? {}, ip });

    const out = await r.handler(c);
    return out instanceof Response ? out : json(out ?? { ok: true });
  } catch (e) {
    if (e instanceof AppError) return json({ error: { code: e.code, message: e.message, ...e.extra } }, e.status);
    if (e instanceof ProviderError) return json({ error: { code: "provider", message: e.message } }, 502);
    const ref = await captureError(`api ${req.method} ${path}`, e);
    return json({ error: { code: "internal", message: `Something failed on our side. Reference ${ref}.` } }, 500);
  }
}

function parse<T>(schema: ZodType<T>, value: unknown): T {
  const r = schema.safeParse(value);
  if (r.success) return r.data;
  const i = r.error.issues[0];
  const field = i.path.join(".");
  throw new AppError(422, field ? `${field}: ${i.message}` : i.message, "invalid", { field });
}

/** Session cookies are SameSite=Lax; this closes the remaining gap for state-changing requests. */
function assertSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  // The browser sets both headers, so a page on another site cannot make them match.
  const from = origin && origin !== "null" ? new URL(origin).host : "";
  if (!from || !(appHosts().includes(from) || (isAppHost(from) && from === req.headers.get("host"))))
    throw new AppError(403, "This request came from an unexpected address.", "bad_origin");
}

async function authorizeKey(c: Ctx, key: string) {
  const db = await getDb();
  const [k] = await db.select().from(s.apiKeys).where(and(eq(s.apiKeys.hash, sha256(key)), isNull(s.apiKeys.revokedAt)));
  if (!k || k.workspaceId !== c.params.ws) throw new AppError(401, "This API key is not valid for the workspace.", "unauthenticated");
  await db.update(s.apiKeys).set({ lastUsedAt: new Date() }).where(eq(s.apiKeys.id, k.id));
  c.viaApiKey = true; c.actorLabel = `API key ${k.name}`; c.permissions = k.scopes as Permission[];
}

async function authorizeWorkspace(c: Ctx, r: Route) {
  const ws = await getWorkspace(c.params.ws);
  if (!ws || ws.status === "deleted") throw notFound("That workspace");
  if (!c.viaApiKey) {
    const role = await resolveRole(c.user.id, ws);
    if (!role) throw notFound("That workspace");
    c.role = role;
    c.permissions = ROLE_PERMISSIONS[role].filter((p) => p !== "clients.manage" || ws.type === "agency");
  }
  c.ws = ws;
  if (r.perm && !c.permissions.includes(r.perm)) throw new AppError(403, "Your role does not allow this.", "forbidden", { needs: r.perm });
  if (ws.status !== "active" && c.req.method !== "GET" && !r.whenLocked)
    throw new AppError(423, ws.status === "suspended" ? "This workspace is suspended. Contact support." : "This workspace is scheduled for deletion. Cancel the deletion to make changes.", "locked");
  c.tenant = (fn) => tenant(ws.id, fn);
}

/* Shared validators */
export const zText = (max: number) => z.string().trim().min(1, "Required").max(max);
export const zPhone = z.string().trim().transform((v) => v.replace(/[\s()-]/g, "")).pipe(z.string().regex(/^\+[1-9]\d{7,14}$/, "Use the international format, for example +919876543210"));
export const zEmail = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address"));
export { z, env };
