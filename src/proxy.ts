import { NextResponse, type NextRequest } from "next/server";
import { isAppHost } from "@/lib/hosts";

/**
 * One deployment serves both the dashboard and every published website. A website's host can reach
 * nothing but that website.
 */
export function proxy(req: NextRequest) {
  const host = (req.headers.get("host") ?? "").toLowerCase();
  const { pathname } = req.nextUrl;
  if (isAppHost(host)) return pathname.startsWith("/hosted") ? new NextResponse("Not found", { status: 404 }) : NextResponse.next();
  if (pathname === "/api/health" || pathname === "/api/internal/tls") return NextResponse.next(); // Called by the container network.
  if (pathname.startsWith("/api/public/") || pathname.startsWith("/fonts/")) return NextResponse.next();
  const url = req.nextUrl.clone();
  url.pathname = `/hosted/${encodeURIComponent(host)}${pathname}`;
  return NextResponse.rewrite(url);
}

export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
