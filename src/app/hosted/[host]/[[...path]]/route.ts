import { serveHost } from "@/sites/publish";
import { captureError } from "@/lib/errors";

export const dynamic = "force-dynamic";

/** Reached only through src/proxy.ts, which sets the host from the incoming request. */
export async function GET(_req: Request, { params }: { params: Promise<{ host: string; path?: string[] }> }) {
  const { host, path } = await params;
  try {
    return await serveHost(decodeURIComponent(host).toLowerCase(), (path ?? []).join("/"));
  } catch (e) {
    await captureError("site delivery", e);
    return new Response("This website is having trouble. Try again in a minute.", { status: 500 });
  }
}
