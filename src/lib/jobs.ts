import { eq, sql } from "drizzle-orm";
import { getDb, rows, schema as s } from "@/db";
import { captureError } from "./errors";

type Handler = (payload: Record<string, string>) => Promise<void>;
const handlers = new Map<string, Handler>();
const recurring: { name: string; everyMinutes: number; run: () => Promise<void> }[] = [];

export const onJob = (type: string, h: Handler) => void handlers.set(type, h);
export const every = (name: string, everyMinutes: number, run: () => Promise<void>) => void recurring.push({ name, everyMinutes, run });

export async function enqueue(type: string, payload: Record<string, string>, runAt = new Date()) {
  await (await getDb()).insert(s.jobs).values({ type, payload, runAt });
}

const MAX_ATTEMPTS = 5;

/** Run everything that is due. Safe to call from several places at once. */
export async function tick(limit = 50) {
  const db = await getDb();
  let done = 0, failed = 0;

  for (const r of recurring) {
    const now = Date.now();
    // Claiming is a single atomic statement, so only one instance runs each interval.
    const claimed = rows(await db.execute(sql`
      insert into counters (name, value) values (${"schedule:" + r.name}, ${now})
      on conflict (name) do update set value = excluded.value where counters.value <= ${now - r.everyMinutes * 60_000}
      returning name`));
    if (!claimed.length) continue;
    try { await r.run(); done++; } catch (e) { failed++; await captureError(`schedule ${r.name}`, e); }
  }

  for (let i = 0; i < limit; i++) {
    const [job] = rows<{ id: string; type: string; payload: Record<string, string>; attempts: number }>(await db.execute(sql`
      update jobs set status = 'running', locked_at = now(), attempts = attempts + 1
      where id = (
        select id from jobs
        where (status = 'queued' and run_at <= now()) or (status = 'running' and locked_at < now() - interval '10 minutes')
        order by run_at limit 1 for update skip locked)
      returning id, type, payload, attempts`));
    if (!job) break;
    try {
      const h = handlers.get(job.type);
      if (!h) throw new Error(`No handler for job type ${job.type}`);
      await h(job.payload);
      await db.update(s.jobs).set({ status: "done" }).where(eq(s.jobs.id, job.id));
      done++;
    } catch (e) {
      failed++;
      const final = job.attempts >= MAX_ATTEMPTS;
      await db.update(s.jobs).set({
        status: final ? "failed" : "queued",
        lastError: (e as Error).message,
        runAt: new Date(Date.now() + 2 ** job.attempts * 30_000),
      }).where(eq(s.jobs.id, job.id));
      if (final) await captureError(`job ${job.type}`, e, job.payload);
    }
  }
  return { done, failed };
}
