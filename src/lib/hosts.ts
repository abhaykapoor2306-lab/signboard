/** Address rules shared by the proxy and the server. No imports, so the proxy bundle stays tiny. */
const e = process.env;
const onVercel = !!e.VERCEL;
const vercelHost = e.VERCEL_ENV === "production" ? e.VERCEL_PROJECT_PRODUCTION_URL ?? e.VERCEL_URL : e.VERCEL_URL;

export const APP_URL = (e.APP_URL || (vercelHost ? `https://${vercelHost}` : "http://localhost:3000")).replace(/\/$/, "");
/** Empty means there is no wildcard domain, so published sites live at /s/<name> on the app's own host. */
export const SITES_DOMAIN = e.SITES_DOMAIN || (onVercel ? "" : "localhost:3000");
export const PORTAL_HOSTS = (e.PORTAL_HOSTS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const APP_HOSTS = new Set([new URL(APP_URL).host, ...PORTAL_HOSTS]);

export const appHosts = () => [...APP_HOSTS];
/**
 * Dashboard or customer website? Until APP_URL is set we cannot know every address the app answers on
 * (Vercel gives each deployment several), so only names under SITES_DOMAIN count as websites.
 */
export function isAppHost(host: string) {
  if (APP_HOSTS.has(host)) return true;
  if (SITES_DOMAIN && host.endsWith(`.${SITES_DOMAIN}`)) return false;
  return !e.APP_URL;
}
