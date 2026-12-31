import { and, eq, gt, inArray, isNull, ne } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { hashPassword, randomToken, sha256, sign, unsign, verifyPassword } from "@/lib/crypto";
import { env } from "@/lib/env";
import { callProvider } from "@/lib/errors";
import { AppError, badRequest, json, readCookie, rateLimit, route, sessionUser, writeAudit, z, zEmail, zText, clientIp } from "@/lib/http";
import { sendMail } from "@/lib/notify";

const SESSION_DAYS = 30;
const zPassword = z.string().min(10, "Use at least 10 characters").max(200);

async function startSession(req: Request, userId: string) {
  const token = env.demo ? sign({ demo: userId }, SESSION_DAYS * 86400_000) : randomToken();
  if (!env.demo) await (await getDb()).insert(s.sessions).values({
    hash: sha256(token), userId, ip: clientIp(req), userAgent: req.headers.get("user-agent")?.slice(0, 200),
    expiresAt: new Date(Date.now() + SESSION_DAYS * 86400_000),
  });
  return `sid=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86400}${env.appUrl.startsWith("https") ? "; Secure" : ""}`;
}
const endCookie = "sid=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0";

async function issueToken(userId: string, kind: "verify" | "reset", hours: number) {
  const token = randomToken();
  await (await getDb()).insert(s.authTokens).values({ hash: sha256(token), userId, kind, expiresAt: new Date(Date.now() + hours * 3600_000) });
  return token;
}
async function useToken(token: string, kind: "verify" | "reset") {
  const db = await getDb();
  const [t] = await db.update(s.authTokens).set({ usedAt: new Date() })
    .where(and(eq(s.authTokens.hash, sha256(token)), eq(s.authTokens.kind, kind), isNull(s.authTokens.usedAt), gt(s.authTokens.expiresAt, new Date()))).returning();
  if (!t) throw badRequest("This link has expired or was already used. Request a new one.");
  return t.userId;
}

/** Local development has no inbox, so the link comes back in the response. Never in production. */
const devLink = (url: string) => (env.sandbox && !env.resendKey ? { devLink: url } : {});

async function sendVerification(user: { id: string; email: string }) {
  const url = `${env.appUrl}/verify?token=${await issueToken(user.id, "verify", 48)}`;
  await sendMail(user.email, `Confirm your email for ${env.platformName}`, `Open this link to confirm your email address:\n\n${url}\n\nIt works for 48 hours.`);
  return url;
}

route("POST /auth/signup", {
  auth: "public", external: true, limit: [10, 3600], summary: "Create an account",
  body: z.object({ name: zText(80), email: zEmail, password: zPassword }),
}, async (c) => {
  const db = await getDb();
  const passwordHash = await hashPassword(c.body.password);
  const [user] = await db.insert(s.users).values({ name: c.body.name, email: c.body.email, passwordHash, emailVerifiedAt: env.demo ? new Date() : null }).onConflictDoNothing().returning();
  if (!user) throw new AppError(409, "An account with this email already exists. Sign in or reset your password.", "exists");
  if (env.demo) return json({ ok: true, ready: true }, 201, { "set-cookie": await startSession(c.req, user.id) });
  const url = await sendVerification(user);
  return json({ ok: true, ...devLink(url) }, 201, { "set-cookie": await startSession(c.req, user.id) });
});

route("POST /auth/login", {
  auth: "public", external: true, limit: [30, 900], summary: "Sign in", body: z.object({ email: zEmail, password: z.string().max(200) }),
}, async (c) => {
  await rateLimit(`login:${c.body.email}`, 10, 900);
  const db = await getDb();
  const [user] = await db.select().from(s.users).where(eq(s.users.email, c.body.email));
  // Hash even when the account is missing, so timing does not reveal which emails exist.
  const ok = user?.passwordHash ? await verifyPassword(c.body.password, user.passwordHash) : (await hashPassword(c.body.password), false);
  if (!user || !ok) throw new AppError(401, "That email and password do not match.", "bad_login");
  if (user.status !== "active") throw new AppError(403, "This account is suspended. Contact support.", "suspended");
  await writeAudit({ actorId: user.id, actorLabel: user.email, action: "auth.login", ip: c.ip });
  return json({ ok: true }, 200, { "set-cookie": await startSession(c.req, user.id) });
});

export const DEMO_EMAILS = { owner: "owner@example.com", agency: "agency@example.com", admin: "admin@example.com" } as const;
route("POST /auth/demo", { auth: "public", external: true, limit: [60, 600], summary: "Demo: sign in as a sample person", body: z.object({ as: z.enum(["owner", "agency", "admin"]) }) }, async (c) => {
  if (!env.demo) throw new AppError(404, "The demo is not available here.", "not_found");
  const [user] = await (await getDb()).select().from(s.users).where(eq(s.users.email, DEMO_EMAILS[c.body.as]));
  if (!user) throw new AppError(503, "The sample data is missing from this build. Create an account instead.", "no_demo");
  return json({ ok: true }, 200, { "set-cookie": await startSession(c.req, user.id) });
});

route("POST /auth/logout", { auth: "public", external: true, summary: "Sign out" }, async (c) => {
  const token = readCookie(c.req, "sid");
  if (token) await (await getDb()).delete(s.sessions).where(eq(s.sessions.hash, sha256(token)));
  return json({ ok: true }, 200, { "set-cookie": endCookie });
});

route("POST /auth/verify", { auth: "public", external: true, limit: [30, 900], summary: "Confirm an email address", body: z.object({ token: z.string().max(200) }) }, async (c) => {
  const userId = await useToken(c.body.token, "verify");
  await (await getDb()).update(s.users).set({ emailVerifiedAt: new Date() }).where(eq(s.users.id, userId));
});

route("POST /auth/verify/resend", { limit: [5, 3600], summary: "Send the confirmation email again" }, async (c) =>
  c.user.emailVerifiedAt ? { ok: true } : { ok: true, ...devLink(await sendVerification(c.user)) });

route("POST /auth/forgot", { auth: "public", external: true, limit: [10, 3600], summary: "Request a password reset", body: z.object({ email: zEmail }) }, async (c) => {
  const db = await getDb();
  const [user] = await db.select().from(s.users).where(and(eq(s.users.email, c.body.email), eq(s.users.status, "active")));
  if (!user) return { ok: true };
  const url = `${env.appUrl}/reset?token=${await issueToken(user.id, "reset", 1)}`;
  await sendMail(user.email, "Reset your password", `Open this link to choose a new password:\n\n${url}\n\nIt works for one hour. If you did not ask for this, ignore this email.`);
  return { ok: true, ...devLink(url) };
});

route("POST /auth/reset", { auth: "public", external: true, limit: [10, 3600], summary: "Set a new password", body: z.object({ token: z.string().max(200), password: zPassword }) }, async (c) => {
  const userId = await useToken(c.body.token, "reset");
  const db = await getDb();
  await db.update(s.users).set({ passwordHash: await hashPassword(c.body.password), emailVerifiedAt: new Date() }).where(eq(s.users.id, userId));
  await db.delete(s.sessions).where(eq(s.sessions.userId, userId));
  return json({ ok: true }, 200, { "set-cookie": await startSession(c.req, userId) });
});

/* ---------- Google sign-in ---------- */

route("GET /auth/google", { auth: "public", external: true, summary: "Start Google sign-in" }, async () => {
  if (!env.googleClientId) throw new AppError(503, "Google sign-in is not set up.", "not_configured");
  const nonce = randomToken(16);
  const q = new URLSearchParams({ client_id: env.googleClientId, redirect_uri: `${env.appUrl}/api/auth/google/callback`, response_type: "code", scope: "openid email profile", state: sign({ nonce }) });
  return new Response(null, { status: 302, headers: { location: `https://accounts.google.com/o/oauth2/v2/auth?${q}`, "set-cookie": `gnonce=${nonce}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600` } });
});

route("GET /auth/google/callback", { auth: "public", external: true, limit: [30, 900], summary: "Finish Google sign-in" }, async (c) => {
  const state = unsign<{ nonce: string }>(c.url.searchParams.get("state") ?? "");
  const code = c.url.searchParams.get("code");
  if (!state || !code || readCookie(c.req, "gnonce") !== state.nonce) return Response.redirect(`${env.appUrl}/login?error=google`);
  const token = await callProvider("Google", "https://oauth2.googleapis.com/token", {
    method: "POST", body: new URLSearchParams({ code, client_id: env.googleClientId, client_secret: env.googleClientSecret, redirect_uri: `${env.appUrl}/api/auth/google/callback`, grant_type: "authorization_code" }),
  });
  const me = await callProvider("Google", "https://openidconnect.googleapis.com/v1/userinfo", { headers: { authorization: `Bearer ${token.access_token}` } });
  if (!me.email_verified) return Response.redirect(`${env.appUrl}/login?error=google`);
  const db = await getDb();
  const email = String(me.email).toLowerCase();
  let [user] = await db.select().from(s.users).where(eq(s.users.googleId, me.sub));
  if (!user) {
    const [existing] = await db.select().from(s.users).where(eq(s.users.email, email));
    if (existing) {
      // An unverified password account may have been opened by someone else, so its password is dropped on linking.
      [user] = await db.update(s.users).set({ googleId: me.sub, emailVerifiedAt: existing.emailVerifiedAt ?? new Date(), passwordHash: existing.emailVerifiedAt ? existing.passwordHash : null }).where(eq(s.users.id, existing.id)).returning();
      if (!existing.emailVerifiedAt) await db.delete(s.sessions).where(eq(s.sessions.userId, existing.id));
    } else [user] = await db.insert(s.users).values({ email, name: me.name ?? email, googleId: me.sub, emailVerifiedAt: new Date() }).returning();
  }
  if (user.status !== "active") return Response.redirect(`${env.appUrl}/login?error=suspended`);
  return new Response(null, { status: 302, headers: { location: `${env.appUrl}/workspaces`, "set-cookie": await startSession(c.req, user.id) } });
});

/* ---------- Own account ---------- */

route("GET /me", { auth: "public", summary: "The signed-in person" }, async (c) => ({ user: await sessionUser(c.req), google: !!env.googleClientId, platform: env.platformName, sandbox: env.sandbox, demo: env.demo }));

route("PATCH /me", { demoLocked: true, summary: "Update name or password", limit: [20, 900], body: z.object({ name: zText(80).optional(), currentPassword: z.string().optional(), newPassword: zPassword.optional() }) }, async (c) => {
  const db = await getDb();
  if (c.body.name) await db.update(s.users).set({ name: c.body.name }).where(eq(s.users.id, c.user.id));
  if (c.body.newPassword) {
    const [u] = await db.select().from(s.users).where(eq(s.users.id, c.user.id));
    if (u.passwordHash && !(await verifyPassword(c.body.currentPassword ?? "", u.passwordHash))) throw badRequest("Your current password is not correct.");
    await db.update(s.users).set({ passwordHash: await hashPassword(c.body.newPassword) }).where(eq(s.users.id, u.id));
    await db.delete(s.sessions).where(and(eq(s.sessions.userId, u.id), ne(s.sessions.hash, sha256(readCookie(c.req, "sid")!))));
    await writeAudit({ actorId: u.id, actorLabel: u.email, action: "auth.password_changed", ip: c.ip });
  }
});

route("DELETE /me", { demoLocked: true, summary: "Delete your account", limit: [5, 3600], body: z.object({ confirmEmail: zEmail }) }, async (c) => {
  if (c.body.confirmEmail !== c.user.email) throw badRequest("Type your own email address to confirm.");
  const db = await getDb();
  const owned = await db.select({ name: s.workspaces.name }).from(s.memberships).innerJoin(s.workspaces, eq(s.workspaces.id, s.memberships.workspaceId))
    .where(and(eq(s.memberships.userId, c.user.id), eq(s.workspaces.status, "active"), inArray(s.memberships.role, ["agency_owner", "business_owner"])));
  if (owned.length) throw badRequest(`Delete the workspaces you own first: ${owned.map((o) => o.name).join(", ")}.`);
  await db.transaction(async (tx) => {
    await tx.delete(s.memberships).where(eq(s.memberships.userId, c.user.id));
    await tx.delete(s.clientAssignments).where(eq(s.clientAssignments.userId, c.user.id));
    await tx.delete(s.sessions).where(eq(s.sessions.userId, c.user.id));
    // The row stays so history still has an author, with every personal detail removed.
    await tx.update(s.users).set({ status: "deleted", name: "Deleted user", email: `deleted-${c.user.id}@invalid`, passwordHash: null, googleId: null, platformRole: null }).where(eq(s.users.id, c.user.id));
  });
  return json({ ok: true }, 200, { "set-cookie": endCookie });
});
