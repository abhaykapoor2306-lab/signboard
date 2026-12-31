import type { AdChange } from "@/db/schema";
import { env } from "@/lib/env";
import { callProvider } from "@/lib/errors";
import { badRequest } from "@/lib/http";
import { readSecret } from "./store";

type Secret = { refreshToken: string };
export const GOOGLE_SCOPES = {
  google_ads: "https://www.googleapis.com/auth/adwords",
  search_console: "https://www.googleapis.com/auth/webmasters.readonly",
};

async function accessToken(refreshToken: string) {
  const r = await callProvider("Google", "https://oauth2.googleapis.com/token", {
    method: "POST", body: new URLSearchParams({ client_id: env.googleClientId, client_secret: env.googleClientSecret, refresh_token: refreshToken, grant_type: "refresh_token" }),
  });
  return r.access_token as string;
}
async function connect(wsId: string, provider: "google_ads" | "search_console") {
  const link = await readSecret<Secret>(wsId, provider);
  if (!link) throw badRequest("Connect the account in Settings first.");
  return { link, token: link.sandbox ? "" : await accessToken(link.secret.refreshToken) };
}

/* ---------- Search Console ---------- */

export async function searchConsoleSites(wsId: string) {
  const { token } = await connect(wsId, "search_console");
  const r = await callProvider("Search Console", "https://www.googleapis.com/webmasters/v3/sites", { headers: { authorization: `Bearer ${token}` } });
  return ((r.siteEntry ?? []) as { siteUrl: string }[]).map((x) => ({ id: x.siteUrl, name: x.siteUrl }));
}
export type SearchRow = { keys: string[]; clicks: number; impressions: number; ctr: number; position: number };
export async function searchAnalytics(wsId: string, dimension: "date" | "query" | "page", days = 28): Promise<SearchRow[]> {
  const { link, token } = await connect(wsId, "search_console");
  if (link.sandbox) return [];
  if (!link.meta.account) throw badRequest("Choose which Search Console property to use in Settings.");
  const day = (n: number) => new Date(Date.now() - n * 86400_000).toISOString().slice(0, 10);
  const r = await callProvider("Search Console", `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(link.meta.account)}/searchAnalytics/query`, {
    method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ startDate: day(days + 2), endDate: day(2), dimensions: [dimension], rowLimit: dimension === "date" ? 500 : 250 }),
  });
  return r.rows ?? [];
}

/* ---------- Google Ads ---------- */

const adsBase = () => `https://googleads.googleapis.com/${env.googleAdsVersion}`;
const adsHeaders = (token: string, login?: string) => ({
  authorization: `Bearer ${token}`, "developer-token": env.googleAdsDeveloperToken, "content-type": "application/json", ...(login ? { "login-customer-id": login } : {}),
});

export async function googleAdsAccounts(wsId: string) {
  const { token } = await connect(wsId, "google_ads");
  const r = await callProvider("Google Ads", `${adsBase()}/customers:listAccessibleCustomers`, { headers: adsHeaders(token) });
  return ((r.resourceNames ?? []) as string[]).map((n) => ({ id: n.split("/")[1], name: `Account ${n.split("/")[1]}` }));
}

export type CampaignSnapshot = { externalId: string; name: string; status: "enabled" | "paused" | "removed"; dailyBudgetMinor: number; budgetRef?: string; currency: string };
export type DailySnapshot = { externalId: string; day: string; impressions: number; clicks: number; costMinor: number; conversions: number };

export async function pullGoogleAds(wsId: string): Promise<{ campaigns: CampaignSnapshot[]; daily: DailySnapshot[] }> {
  const { link, token } = await connect(wsId, "google_ads");
  const customer = link.meta.account;
  if (!customer) throw badRequest("Choose which Google Ads account to use in Settings.");
  const run = async (query: string) => {
    const chunks = await callProvider<{ results?: any[] }[]>("Google Ads", `${adsBase()}/customers/${customer}/googleAds:searchStream`, { method: "POST", timeoutMs: 60_000, headers: adsHeaders(token, link.meta.loginCustomerId), body: JSON.stringify({ query }) });
    return chunks.flatMap((c) => c.results ?? []);
  };
  const list = await run("SELECT campaign.id, campaign.name, campaign.status, campaign_budget.resource_name, campaign_budget.amount_micros, customer.currency_code FROM campaign WHERE campaign.status != 'REMOVED'");
  const days = await run("SELECT campaign.id, segments.date, metrics.impressions, metrics.clicks, metrics.cost_micros, metrics.conversions FROM campaign WHERE segments.date DURING LAST_30_DAYS AND campaign.status != 'REMOVED'");
  return {
    campaigns: list.map((r) => ({ externalId: String(r.campaign.id), name: r.campaign.name, status: r.campaign.status === "ENABLED" ? "enabled" : "paused", dailyBudgetMinor: Math.round(Number(r.campaignBudget?.amountMicros ?? 0) / 10_000), budgetRef: r.campaignBudget?.resourceName, currency: r.customer.currencyCode })),
    daily: days.map((r) => ({ externalId: String(r.campaign.id), day: r.segments.date, impressions: Number(r.metrics.impressions ?? 0), clicks: Number(r.metrics.clicks ?? 0), costMinor: Math.round(Number(r.metrics.costMicros ?? 0) / 10_000), conversions: Number(r.metrics.conversions ?? 0) })),
  };
}

export async function applyGoogleAds(wsId: string, change: AdChange, target?: { externalId: string; budgetRef: string | null }) {
  const { link, token } = await connect(wsId, "google_ads");
  const customer = link.meta.account;
  const mutate = (what: string, operation: unknown) => callProvider("Google Ads", `${adsBase()}/customers/${customer}/${what}:mutate`, { method: "POST", headers: adsHeaders(token, link.meta.loginCustomerId), body: JSON.stringify({ operations: [operation] }) });
  if (change.kind === "create") {
    const b = await mutate("campaignBudgets", { create: { name: `${change.name} budget ${Date.now()}`, amountMicros: String(change.dailyBudgetMinor * 10_000), deliveryMethod: "STANDARD", explicitlyShared: false } });
    await mutate("campaigns", { create: { name: change.name, status: "PAUSED", advertisingChannelType: "SEARCH", campaignBudget: b.results[0].resourceName, manualCpc: {}, networkSettings: { targetGoogleSearch: true, targetSearchNetwork: false, targetContentNetwork: false }, containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING" } });
  } else if (change.kind === "status") {
    await mutate("campaigns", { update: { resourceName: `customers/${customer}/campaigns/${target!.externalId}`, status: change.status === "enabled" ? "ENABLED" : "PAUSED" }, updateMask: "status" });
  } else {
    if (!target!.budgetRef) throw badRequest("This campaign's budget cannot be changed from here.");
    await mutate("campaignBudgets", { update: { resourceName: target!.budgetRef, amountMicros: String(change.dailyBudgetMinor * 10_000) }, updateMask: "amount_micros" });
  }
}
