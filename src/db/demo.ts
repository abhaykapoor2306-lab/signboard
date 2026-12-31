import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { PGlite } from "@electric-sql/pglite";

const SNAPSHOT = join(process.cwd(), "demo/snapshot.tar.gz");
export const hasSnapshot = () => existsSync(SNAPSHOT);

/**
 * Open the demo database that the build prepared. Every server instance loads the same file, so ids,
 * links and sign-ins agree between them; changes live in memory until the instance is recycled.
 */
export async function openSnapshot(create: typeof PGlite.create): Promise<PGlite> {
  const pg = await create({ dataDir: "memory://", loadDataDir: new Blob([readFileSync(SNAPSHOT)]) });
  const { rows } = await pg.query<{ value: string }>("select value::text as value from counters where name = 'demo:built'");
  const days = rows[0] ? Math.floor((Date.now() - Number(rows[0].value)) / 86400_000) : 0;
  if (days > 0) await shiftDates(pg, days);
  return pg;
}

/** Move the whole history forward, so "the last 30 days" is never empty however old the build is. */
export async function shiftDates(pg: Pick<PGlite, "query" | "exec">, days: number) {
  const { rows } = await pg.query<{ t: string; c: string; kind: string }>(`
    select c.table_name as t, c.column_name as c, c.data_type as kind from information_schema.columns c
    join information_schema.tables i using (table_schema, table_name)
    where c.table_schema = 'public' and i.table_type = 'BASE TABLE' and (c.data_type = 'date' or c.data_type like 'timestamp%')`);
  const tables = Map.groupBy(rows, (r) => r.t);
  const by = Math.floor(days);
  // Replica mode pauses the append-only triggers and cascades for this session only.
  let sql = "begin; set local session_replication_role = replica;";
  for (const [t, cols] of tables) {
    const set = cols.map(({ c, kind }) => `"${c}" = "${c}" + ${kind === "date" ? by : `interval '${by} days'`}`).join(", ");
    // Dates sit inside primary keys, where a row-by-row shift would collide with the next day's row.
    if (cols.some((c) => c.kind === "date")) sql += `create temp table moved as select * from "${t}"; update moved set ${set}; delete from "${t}"; insert into "${t}" select * from moved; drop table moved;`;
    else sql += `update "${t}" set ${set};`;
  }
  await pg.exec(`${sql} commit;`);
}
