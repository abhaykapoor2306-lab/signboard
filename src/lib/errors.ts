import { getDb, schema as s } from "@/db";
import { env } from "./env";

/** Record an unexpected failure and return a short reference the person can quote. */
export async function captureError(source: string, error: unknown, meta: Record<string, unknown> = {}): Promise<string> {
  const e = error instanceof Error ? error : new Error(String(error));
  const cause = e.cause instanceof Error ? ` (${e.cause.message})` : "";
  console.error(`[${source}]`, e);
  try {
    const [row] = await (await getDb()).insert(s.errorEvents)
      .values({ source, message: (e.message + cause).slice(0, 2000), stack: e.stack?.slice(0, 8000), meta }).returning({ id: s.errorEvents.id });
    if (env.errorWebhook)
      void fetch(env.errorWebhook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: `${source}: ${e.message}`, id: row.id }) }).catch(() => {});
    return row.id.slice(0, 8);
  } catch {
    return "unavailable";
  }
}

/** Fetch JSON from a provider, turning failures into messages that name the provider. */
export async function callProvider<T = any>(name: string, url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(init.timeoutMs ?? 30_000) });
  } catch (e) {
    throw new ProviderError(name, 0, `${name} could not be reached.`);
  }
  const text = await res.text();
  let data: any = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const first = Array.isArray(data) ? data[0] : data;
    const detail = first?.error?.message ?? first?.error?.description ?? first?.message ?? text.slice(0, 200);
    throw new ProviderError(name, res.status, `${name}: ${detail || `error ${res.status}`}`);
  }
  return data as T;
}

export class ProviderError extends Error {
  constructor(public provider: string, public status: number, message: string) { super(message); }
}
