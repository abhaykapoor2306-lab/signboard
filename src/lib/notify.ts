import { eq, and, inArray } from "drizzle-orm";
import { getDb, schema as s } from "@/db";
import { env } from "./env";
import { callProvider } from "./errors";

/** Send an email. Without a mail provider the message is held in the outbox, visible in the admin console. */
export async function sendMail(to: string, subject: string, body: string) {
  const db = await getDb();
  if (!env.resendKey) { await db.insert(s.emails).values({ to, subject, body, status: "held" }); return; }
  try {
    await callProvider("Resend", "https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${env.resendKey}`, "content-type": "application/json" },
      body: JSON.stringify({ from: env.mailFrom, to, subject, text: body }),
    });
    // Bodies can contain sign-in links, so only held messages keep them.
    await db.insert(s.emails).values({ to, subject, body: "", status: "sent" });
  } catch (e) {
    await db.insert(s.emails).values({ to, subject, body: "", status: "failed", error: (e as Error).message });
  }
}

/** In-app notification, to one person or to everyone in the workspace. */
export async function notify(workspaceId: string, n: { title: string; body: string; link?: string; userId?: string | null; email?: boolean }) {
  const db = await getDb();
  await db.insert(s.notifications).values({ workspaceId, title: n.title, body: n.body, link: n.link, userId: n.userId ?? null });
  if (!n.email) return;
  const people = n.userId
    ? await db.select({ email: s.users.email }).from(s.users).where(eq(s.users.id, n.userId))
    : await db.select({ email: s.users.email }).from(s.memberships).innerJoin(s.users, eq(s.users.id, s.memberships.userId))
        .where(and(eq(s.memberships.workspaceId, workspaceId), inArray(s.memberships.role, ["business_owner", "agency_owner", "agency_admin"])));
  for (const p of people) await sendMail(p.email, n.title, `${n.body}\n\n${n.link ? env.appUrl + n.link : env.appUrl}`);
}
