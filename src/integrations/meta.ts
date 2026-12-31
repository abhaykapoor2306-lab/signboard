import type { AdChange } from "@/db/schema";
import { env } from "@/lib/env";
import { callProvider } from "@/lib/errors";
import { badRequest } from "@/lib/http";
import type { CampaignSnapshot, DailySnapshot } from "./google";
import { readSecret } from "./store";

const base = () => `https://graph.facebook.com/${env.metaGraphVersion}`;
const auth = (token: string) => ({ authorization: `Bearer ${token}`, "content-type": "application/json" });

/* ---------- WhatsApp Cloud API ---------- */

export type WaSecret = { token: string };

/** Confirms the token can use this number before we accept incoming messages for it. */
export async function checkWhatsApp(token: string, phoneNumberId: string) {
  return callProvider<{ display_phone_number: string; verified_name: string }>("WhatsApp", `${base()}/${encodeURIComponent(phoneNumberId)}?fields=display_phone_number,verified_name`, { headers: auth(token) });
}
/** Ask Meta to deliver this account's events to our webhook. */
export const subscribeWaba = (token: string, wabaId: string) => callProvider("WhatsApp", `${base()}/${encodeURIComponent(wabaId)}/subscribed_apps`, { method: "POST", headers: auth(token) });

async function send(token: string, phoneNumberId: string, body: object): Promise<string> {
  const r = await callProvider("WhatsApp", `${base()}/${phoneNumberId}/messages`, { method: "POST", headers: auth(token), body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...body }) });
  return r.messages[0].id;
}
export const sendWaText = (token: string, from: string, to: string, text: string) => send(token, from, { to: to.replace("+", ""), type: "text", text: { body: text } });
export const sendWaTemplate = (token: string, from: string, to: string, name: string, language: string, vars: string[]) =>
  send(token, from, { to: to.replace("+", ""), type: "template", template: { name, language: { code: language }, ...(vars.length ? { components: [{ type: "body", parameters: vars.map((text) => ({ type: "text", text })) }] } : {}) } });

export async function submitTemplate(token: string, wabaId: string, t: { name: string; language: string; category: string; body: string }) {
  const count = new Set(t.body.match(/\{\{\d+\}\}/g) ?? []).size;
  const r = await callProvider("WhatsApp", `${base()}/${wabaId}/message_templates`, { method: "POST", headers: auth(token), body: JSON.stringify({ name: t.name, language: t.language, category: t.category, components: [{ type: "BODY", text: t.body, ...(count ? { example: { body_text: [Array.from({ length: count }, (_, i) => `Sample ${i + 1}`)] } } : {}) }] }) });
  return { id: String(r.id), status: String(r.status) };
}
export const listTemplates = async (token: string, wabaId: string) =>
  (await callProvider("WhatsApp", `${base()}/${wabaId}/message_templates?fields=id,name,language,status,rejected_reason&limit=200`, { headers: auth(token) })).data as { id: string; name: string; language: string; status: string; rejected_reason?: string }[];

/* ---------- Marketing API ---------- */

type AdsSecret = { token: string };
async function ads(wsId: string) {
  const link = await readSecret<AdsSecret>(wsId, "meta_ads");
  if (!link) throw badRequest("Connect the account in Settings first.");
  return link;
}
export async function metaAdAccounts(wsId: string) {
  const link = await ads(wsId);
  const r = await callProvider("Meta Ads", `${base()}/me/adaccounts?fields=id,name,currency&limit=100`, { headers: auth(link.secret.token) });
  return (r.data as { id: string; name: string }[]).map(({ id, name }) => ({ id, name }));
}
async function pages<T>(url: string, token: string): Promise<T[]> {
  const out: T[] = [];
  for (let next: string | undefined = url, n = 0; next && n < 20; n++) {
    const r: { data: T[]; paging?: { next?: string } } = await callProvider("Meta Ads", next, { headers: auth(token), timeoutMs: 60_000 });
    out.push(...r.data); next = r.paging?.next;
  }
  return out;
}
export async function pullMetaAds(wsId: string): Promise<{ campaigns: CampaignSnapshot[]; daily: DailySnapshot[] }> {
  const link = await ads(wsId);
  const account = link.meta.account;
  if (!account) throw badRequest("Choose which Meta ad account to use in Settings.");
  const { currency } = await callProvider("Meta Ads", `${base()}/${account}?fields=currency`, { headers: auth(link.secret.token) });
  const list = await pages<any>(`${base()}/${account}/campaigns?fields=id,name,status,daily_budget&limit=200`, link.secret.token);
  const days = await pages<any>(`${base()}/${account}/insights?level=campaign&time_increment=1&date_preset=last_30d&fields=campaign_id,impressions,clicks,spend,actions&limit=500`, link.secret.token);
  // Leads if the campaign reports them, otherwise purchases.
  const results = (a: { action_type: string; value: string }[] = []) => Number((a.find((x) => x.action_type === "lead") ?? a.find((x) => x.action_type === "purchase"))?.value ?? 0);
  return {
    campaigns: list.map((c) => ({ externalId: c.id, name: c.name, status: c.status === "ACTIVE" ? "enabled" : "paused", dailyBudgetMinor: Number(c.daily_budget ?? 0), currency })),
    daily: days.map((d) => ({ externalId: d.campaign_id, day: d.date_start, impressions: Number(d.impressions), clicks: Number(d.clicks), costMinor: Math.round(Number(d.spend) * 100), conversions: results(d.actions) })),
  };
}
export async function applyMetaAds(wsId: string, change: AdChange, target?: { externalId: string }) {
  const link = await ads(wsId);
  const post = (path: string, body: object) => callProvider("Meta Ads", `${base()}/${path}`, { method: "POST", headers: auth(link.secret.token), body: JSON.stringify(body) });
  if (change.kind === "create") await post(`${link.meta.account}/campaigns`, { name: change.name, objective: change.objective, status: "PAUSED", special_ad_categories: [], daily_budget: change.dailyBudgetMinor, bid_strategy: "LOWEST_COST_WITHOUT_CAP" });
  else if (change.kind === "status") await post(target!.externalId, { status: change.status === "enabled" ? "ACTIVE" : "PAUSED" });
  else await post(target!.externalId, { daily_budget: change.dailyBudgetMinor });
}
