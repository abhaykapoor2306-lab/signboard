/** Runs due jobs from inside the server. On Vercel the API route does this instead. Set WORKER=off when a scheduler calls /api/cron/tick. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.WORKER === "off" || process.env.VERCEL || process.env.NEXT_PHASE === "phase-production-build") return;
  await import("@/api");
  const { tick } = await import("@/lib/jobs");
  let busy = false;
  setInterval(async () => {
    if (busy) return;
    busy = true;
    try { await tick(); } catch (e) { console.error("[worker]", e); } finally { busy = false; }
  }, 5000).unref();
}
