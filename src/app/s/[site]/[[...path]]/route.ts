import { servePath } from "@/sites/publish";
import { captureError } from "@/lib/errors";

export const dynamic = "force-dynamic";

/** Published websites when there is no wildcard domain, as on a fresh Vercel deployment. */
export async function GET(_req: Request, { params }: { params: Promise<{ site: string; path?: string[] }> }) {
  const { site, path } = await params;
  try {
    return await servePath(site.toLowerCase(), (path ?? []).join("/"));
  } catch (e) {
    await captureError("site delivery", e);
    return new Response("This website is having trouble. Try again in a minute.", { status: 500 });
  }
}
