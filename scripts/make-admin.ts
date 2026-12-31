/** Makes an existing account the first platform super administrator: npm run make-admin -- you@example.com */
import { eq, sql } from "drizzle-orm";
import { getDb, schema as s } from "../src/db";

const email = process.argv[2]?.toLowerCase();
if (!email) { console.error("Usage: npm run make-admin -- you@example.com"); process.exit(1); }
const [u] = await (await getDb()).update(s.users).set({ platformRole: "super_admin", emailVerifiedAt: sql`coalesce(email_verified_at, now())` }).where(eq(s.users.email, email)).returning();
console.log(u ? `${email} is now a platform super administrator.` : `No account uses ${email}. Sign up first.`);
process.exit(u ? 0 : 1);
