import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";
import { DEFAULT_PRICES } from "@/billing/catalog";
import { databaseUrl, env } from "@/lib/env";
import { hasSnapshot, openSnapshot } from "./demo";

export type DB = PgDatabase<PgQueryResultHKT, typeof schema>;
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];

const g = globalThis as unknown as { __signboardDb?: Promise<DB> };
const MIGRATIONS = join(process.cwd(), "drizzle");

/**
 * With DATABASE_URL set this is a pooled Postgres connection. Without it the app embeds PGlite, real
 * Postgres compiled to WASM: stored in .data/ on a normal machine, in memory in demo mode.
 */
async function connect(): Promise<DB> {
  if (databaseUrl) {
    const { default: postgres } = await import("postgres");
    const { drizzle } = await import("drizzle-orm/postgres-js");
    const client = postgres(databaseUrl, {
      max: Number(process.env.DATABASE_POOL ?? 10),
      prepare: process.env.DATABASE_PREPARE !== "false",
      onnotice: () => {},
    });
    return drizzle(client, { schema }) as unknown as DB;
  }
  if (process.env.NODE_ENV === "production" && process.env.SANDBOX === "false" && !env.demo)
    throw new Error("SANDBOX=false needs DATABASE_URL");
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { mkdirSync } = await import("node:fs");
  if (env.demo && hasSnapshot()) return drizzle(await openSnapshot(PGlite.create.bind(PGlite)), { schema }) as unknown as DB;
  const dir = env.demo ? "memory://" : process.env.PGLITE_DIR ?? ".data/pg";
  if (dir !== "memory://") mkdirSync(dir, { recursive: true });
  const db = drizzle(new PGlite(dir), { schema }) as unknown as DB;
  await migrate(db);
  return db;
}

export function getDb(): Promise<DB> {
  return (g.__signboardDb ??= connect().catch((e) => { g.__signboardDb = undefined; throw e; }));
}

export async function migrate(db: DB) {
  if (databaseUrl) {
    const { migrate } = await import("drizzle-orm/postgres-js/migrator");
    await migrate(db as never, { migrationsFolder: MIGRATIONS });
  } else {
    const { migrate } = await import("drizzle-orm/pglite/migrator");
    await migrate(db as never, { migrationsFolder: MIGRATIONS });
  }
  const security = readFileSync(join(process.cwd(), "src/db/security.sql"), "utf8");
  for (const statement of splitSql(security)) await db.execute(sql.raw(statement));
  await db.insert(schema.featurePrices).values(DEFAULT_PRICES).onConflictDoNothing();
}

/** Split on semicolons that sit outside $$ blocks. */
function splitSql(text: string): string[] {
  const out: string[] = [];
  let buf = "", inBody = false;
  for (const part of text.replace(/^--.*$/gm, "").split(/(\$\$|;)/)) {
    if (part === "$$") inBody = !inBody;
    if (part === ";" && !inBody) { if (buf.trim()) out.push(buf); buf = ""; }
    else buf += part;
  }
  if (buf.trim()) out.push(buf);
  return out;
}

/** Run queries as the tenant role. Row-level security limits every statement to this workspace. */
export async function tenant<T>(workspaceId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const db = await getDb();
  return db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.workspace_id', ${workspaceId}, true)`);
    await tx.execute(sql`set local role app_tenant`);
    return fn(tx);
  });
}

/** Drivers disagree on the shape of raw results. */
export function rows<T>(result: unknown): T[] {
  return (Array.isArray(result) ? result : (result as { rows: T[] }).rows) as T[];
}

export { schema };
