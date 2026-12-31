import { PGlite } from "@electric-sql/pglite";
import { expect, it } from "vitest";
import { shiftDates } from "@/db/demo";

it("moves demo history forward without colliding on date keys", async () => {
  const pg = new PGlite();
  await pg.exec(`create table d (site int, day date, n int, primary key (site, day)); insert into d select 1, date '2026-01-01' + g, g from generate_series(0, 29) g;
    create table l (id int primary key, created_at timestamptz); insert into l values (1, '2026-01-10T10:00Z');
    create function no() returns trigger language plpgsql as $$ begin raise exception 'append-only'; end $$;
    create trigger t before update or delete on l for each row execute function no();`);
  await shiftDates(pg, 3);
  expect((await pg.query(`select min(day)::text a, max(day)::text b, count(*)::int n from d`)).rows[0]).toEqual({ a: "2026-01-04", b: "2026-02-02", n: 30 });
  expect((await pg.query<{ created_at: Date }>(`select created_at from l`)).rows[0].created_at.toISOString()).toBe("2026-01-13T10:00:00.000Z");
  await expect(pg.exec(`update l set id = 2`)).rejects.toThrow("append-only");
});
