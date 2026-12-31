/**
 * Runs before every build.
 * With a database on Vercel production: check the settings, then migrate.
 * Without a database: write the seeded snapshot that demo mode boots from.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (url) {
  if (process.env.VERCEL_ENV === "production") {
    if (!process.env.ENCRYPTION_KEY) { console.error("A database is connected, so ENCRYPTION_KEY is required. Create one with: openssl rand -base64 32"); process.exit(1); }
    const { getDb, migrate } = await import("../src/db");
    await migrate(await getDb());
    console.log("Database is up to date.");
  }
  process.exit(0);
}
try {
  // Demo rules apply while seeding, so no real provider is ever called from a build.
  process.env.DEMO = "true"; delete process.env.DEMO_AI;
  rmSync("demo", { recursive: true, force: true });
  const { getDb, schema: s } = await import("../src/db");
  const { seedDemo } = await import("./demo-data");
  const db = await getDb();
  await seedDemo();
  await db.insert(s.counters).values({ name: "demo:built", value: Date.now() });
  await db.delete(s.rateLimits); await db.delete(s.sessions); await db.delete(s.authTokens); await db.delete(s.emails);
  const pg = (db as unknown as { $client: import("@electric-sql/pglite").PGlite }).$client;
  await pg.exec("vacuum full");
  const file = Buffer.from(await (await pg.dumpDataDir("gzip")).arrayBuffer());
  mkdirSync("demo", { recursive: true });
  writeFileSync("demo/snapshot.tar.gz", file);
  console.log(`Demo data ready (${(file.length / 1e6).toFixed(1)} MB).`);
} catch (e) {
  // A demo without sample data still works: visitors create their own account.
  console.warn("Demo data was not built:", e);
}
process.exit(0);
export {};
