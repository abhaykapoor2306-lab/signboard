import { after } from "next/server";
import { dispatch } from "@/api";
import { tick } from "@/lib/jobs";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

let lastTick = 0, running = false, again = false;
async function runJobs() {
  if (running) { again = true; return; }
  running = true;
  try { do { again = false; lastTick = Date.now(); await tick(20); } while (again); } catch (e) { console.error("[jobs]", e); } finally { running = false; }
}
/** Serverless functions have no background worker, so due jobs run after a response has been sent. */
async function handle(req: Request) {
  const res = await dispatch(req);
  // Every write may have queued something. Reads only pick up jobs whose waiting time has passed.
  if (process.env.VERCEL && (req.method !== "GET" || Date.now() - lastTick > 10_000)) after(runJobs);
  return res;
}
export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };

/** Only the public endpoints answer other origins. */
export function OPTIONS(req: Request) {
  const open = new URL(req.url).pathname.startsWith("/api/public/");
  return new Response(null, { status: 204, headers: open ? { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type", "access-control-max-age": "86400" } : {} });
}
