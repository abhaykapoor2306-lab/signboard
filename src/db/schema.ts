import { sql } from "drizzle-orm";
import {
  pgTable, uuid, text, timestamp, integer, bigint, jsonb, boolean, date, primaryKey, uniqueIndex, index, customType, real,
} from "drizzle-orm/pg-core";
import type { SiteDoc } from "@/sites/model";

const id = () => uuid("id").primaryKey().defaultRandom();
const ts = (n: string) => timestamp(n, { withTimezone: true });
const created = () => ts("created_at").notNull().defaultNow();
const money = (n: string) => bigint(n, { mode: "number" });
const bytes = customType<{ data: Uint8Array }>({ dataType: () => "bytea" });

/* ---------- Identity ---------- */

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash"),
  googleId: text("google_id").unique(),
  emailVerifiedAt: ts("email_verified_at"),
  platformRole: text("platform_role").$type<"super_admin" | "ops_admin">(),
  status: text("status").$type<"active" | "suspended" | "deleted">().notNull().default("active"),
  createdAt: created(),
});

export const sessions = pgTable("sessions", {
  hash: text("hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  userAgent: text("user_agent"),
  ip: text("ip"),
  expiresAt: ts("expires_at").notNull(),
  createdAt: created(),
}, (t) => [index("sessions_user").on(t.userId)]);

export const authTokens = pgTable("auth_tokens", {
  hash: text("hash").primaryKey(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"verify" | "reset">().notNull(),
  expiresAt: ts("expires_at").notNull(),
  usedAt: ts("used_at"),
});

/* ---------- Tenancy ---------- */

export type BusinessProfile = {
  legalName?: string; industry?: string; description?: string; email?: string; phone?: string;
  address?: string; city?: string; state?: string; country?: string; postalCode?: string; taxId?: string;
};
export type Brand = { name?: string; color?: string; logoAssetId?: string; portalHost?: string; supportEmail?: string };

export const workspaces = pgTable("workspaces", {
  id: id(),
  name: text("name").notNull(),
  type: text("type").$type<"business" | "agency">().notNull(),
  parentId: uuid("parent_id"),
  status: text("status").$type<"active" | "suspended" | "deleting" | "deleted">().notNull().default("active"),
  profile: jsonb("profile").$type<BusinessProfile>().notNull().default({}),
  brand: jsonb("brand").$type<Brand>().notNull().default({}),
  currency: text("currency").notNull().default("INR"),
  timezone: text("timezone").notNull().default("Asia/Kolkata"),
  billingMode: text("billing_mode").$type<"self" | "agency">().notNull().default("self"),
  markupPct: integer("markup_pct").notNull().default(0),
  monthlyCreditLimit: integer("monthly_credit_limit"),
  lowBalanceAt: integer("low_balance_at").notNull().default(50),
  lowNotifiedAt: ts("low_notified_at"),
  deleteAfter: ts("delete_after"),
  createdAt: created(),
}, (t) => [index("workspaces_parent").on(t.parentId)]);

const ws = () => uuid("workspace_id").notNull().references(() => workspaces.id, { onDelete: "cascade" });

export type Role = "agency_owner" | "agency_admin" | "agency_employee" | "agency_client" | "business_owner" | "business_employee";

export const memberships = pgTable("memberships", {
  workspaceId: ws(),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  role: text("role").$type<Role>().notNull(),
  createdAt: created(),
}, (t) => [primaryKey({ columns: [t.workspaceId, t.userId] }), index("memberships_user").on(t.userId)]);

/** Which agency employees may open which client workspaces. */
export const clientAssignments = pgTable("client_assignments", {
  clientId: uuid("client_id").notNull().references(() => workspaces.id, { onDelete: "cascade" }),
  userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
}, (t) => [primaryKey({ columns: [t.clientId, t.userId] })]);

export const invites = pgTable("invites", {
  id: id(), workspaceId: ws(),
  email: text("email").notNull(),
  role: text("role").$type<Role>().notNull(),
  hash: text("hash").notNull().unique(),
  expiresAt: ts("expires_at").notNull(),
  acceptedAt: ts("accepted_at"),
  createdAt: created(),
});

export const apiKeys = pgTable("api_keys", {
  id: id(), workspaceId: ws(),
  name: text("name").notNull(),
  prefix: text("prefix").notNull(),
  hash: text("hash").notNull().unique(),
  scopes: jsonb("scopes").$type<string[]>().notNull(),
  lastUsedAt: ts("last_used_at"),
  revokedAt: ts("revoked_at"),
  createdAt: created(),
});

/* ---------- Websites ---------- */

export type SiteSettings = { index?: boolean; robotsExtra?: string; notifyEmail?: string };

export const sites = pgTable("sites", {
  id: id(), workspaceId: ws(),
  name: text("name").notNull(),
  subdomain: text("subdomain").notNull().unique(),
  doc: jsonb("doc").$type<SiteDoc>().notNull(),
  rev: integer("rev").notNull().default(1),
  settings: jsonb("settings").$type<SiteSettings>().notNull().default({ index: true }),
  liveDeploymentId: uuid("live_deployment_id"),
  publishedAt: ts("published_at"),
  createdAt: created(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("sites_ws").on(t.workspaceId)]);

const site = () => uuid("site_id").notNull().references(() => sites.id, { onDelete: "cascade" });

export const siteVersions = pgTable("site_versions", {
  id: id(), workspaceId: ws(), siteId: site(),
  kind: text("kind").$type<"generated" | "saved" | "published" | "backup" | "restored">().notNull(),
  label: text("label").notNull(),
  doc: jsonb("doc").$type<SiteDoc>().notNull(),
  createdBy: uuid("created_by"),
  createdAt: created(),
}, (t) => [index("site_versions_site").on(t.siteId, t.createdAt)]);

export const deployments = pgTable("deployments", {
  id: id(), workspaceId: ws(), siteId: site(),
  target: text("target").$type<"platform" | "vercel" | "netlify">().notNull(),
  status: text("status").$type<"building" | "live" | "failed" | "superseded">().notNull(),
  url: text("url"),
  error: text("error"),
  durationMs: integer("duration_ms"),
  createdBy: uuid("created_by"),
  createdAt: created(),
}, (t) => [index("deployments_site").on(t.siteId, t.createdAt)]);

export const deploymentFiles = pgTable("deployment_files", {
  workspaceId: ws(),
  deploymentId: uuid("deployment_id").notNull().references(() => deployments.id, { onDelete: "cascade" }),
  path: text("path").notNull(),
  contentType: text("content_type").notNull(),
  body: text("body").notNull(),
}, (t) => [primaryKey({ columns: [t.deploymentId, t.path] })]);

export const domains = pgTable("domains", {
  id: id(), workspaceId: ws(), siteId: site(),
  host: text("host").notNull(),
  token: text("token").notNull(),
  status: text("status").$type<"pending" | "verified">().notNull().default("pending"),
  note: text("note"),
  verifiedAt: ts("verified_at"),
  createdAt: created(),
}, (t) => [
  // Anyone may start connecting a host; only one workspace can hold it once ownership is proven.
  uniqueIndex("domains_verified_host").on(t.host).where(sql`${t.status} = 'verified'`),
  uniqueIndex("domains_site_host").on(t.siteId, t.host),
]);

export const assets = pgTable("assets", {
  id: id(), workspaceId: ws(),
  name: text("name").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  source: text("source").$type<"upload" | "ai">().notNull(),
  prompt: text("prompt"),
  data: bytes("data").notNull(),
  createdAt: created(),
}, (t) => [index("assets_ws").on(t.workspaceId)]);

export const generations = pgTable("generations", {
  id: id(), workspaceId: ws(),
  siteId: uuid("site_id"),
  kind: text("kind").notNull(),
  prompt: text("prompt").notNull(),
  provider: text("provider").notNull(),
  status: text("status").$type<"running" | "succeeded" | "failed">().notNull(),
  error: text("error"),
  durationMs: integer("duration_ms"),
  createdAt: created(),
});

/** Daily page views and load speed, collected by a cookieless beacon on published sites. */
export const siteTraffic = pgTable("site_traffic", {
  workspaceId: ws(), siteId: site(),
  day: date("day").notNull(),
  path: text("path").notNull(),
  views: integer("views").notNull().default(0),
  lcpSum: money("lcp_sum").notNull().default(0),
  lcpCount: integer("lcp_count").notNull().default(0),
}, (t) => [primaryKey({ columns: [t.siteId, t.day, t.path] })]);

/* ---------- CRM ---------- */

export const leads = pgTable("leads", {
  id: id(), workspaceId: ws(),
  siteId: uuid("site_id").references(() => sites.id, { onDelete: "set null" }),
  name: text("name").notNull(),
  email: text("email"),
  phone: text("phone"),
  message: text("message"),
  source: text("source").notNull().default("manual"),
  category: text("category").notNull().default("General"),
  stage: text("stage").notNull().default("new"),
  score: integer("score").notNull().default(0),
  scoreReasons: jsonb("score_reasons").$type<string[]>().notNull().default([]),
  assigneeId: uuid("assignee_id"),
  valueMinor: money("value_minor").notNull().default(0),
  custom: jsonb("custom").$type<Record<string, string>>().notNull().default({}),
  createdAt: created(),
  updatedAt: ts("updated_at").notNull().defaultNow(),
}, (t) => [index("leads_ws").on(t.workspaceId, t.createdAt)]);

export const leadEvents = pgTable("lead_events", {
  id: id(), workspaceId: ws(),
  leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  body: text("body").notNull(),
  actorId: uuid("actor_id"),
  createdAt: created(),
}, (t) => [index("lead_events_lead").on(t.leadId, t.createdAt)]);

export const reminders = pgTable("reminders", {
  id: id(), workspaceId: ws(),
  leadId: uuid("lead_id").notNull().references(() => leads.id, { onDelete: "cascade" }),
  userId: uuid("user_id"),
  note: text("note").notNull(),
  dueAt: ts("due_at").notNull(),
  notifiedAt: ts("notified_at"),
  doneAt: ts("done_at"),
  createdAt: created(),
}, (t) => [index("reminders_due").on(t.dueAt)]);

/* ---------- WhatsApp ---------- */

export const waContacts = pgTable("wa_contacts", {
  id: id(), workspaceId: ws(),
  phone: text("phone").notNull(),
  name: text("name"),
  leadId: uuid("lead_id").references(() => leads.id, { onDelete: "set null" }),
  optIn: text("opt_in").$type<"none" | "in" | "out">().notNull().default("none"),
  optInSource: text("opt_in_source"),
  optInEvidence: text("opt_in_evidence"),
  optInAt: ts("opt_in_at"),
  optOutAt: ts("opt_out_at"),
  lastInboundAt: ts("last_inbound_at"),
  flow: jsonb("flow").$type<{ flowId: string; step: number; answers: Record<string, string> } | null>(),
  createdAt: created(),
}, (t) => [uniqueIndex("wa_contacts_phone").on(t.workspaceId, t.phone)]);

export const waTemplates = pgTable("wa_templates", {
  id: id(), workspaceId: ws(),
  name: text("name").notNull(),
  language: text("language").notNull().default("en"),
  category: text("category").$type<"UTILITY" | "MARKETING">().notNull(),
  body: text("body").notNull(),
  status: text("status").$type<"draft" | "pending" | "approved" | "rejected">().notNull().default("draft"),
  metaId: text("meta_id"),
  note: text("note"),
  createdAt: created(),
}, (t) => [uniqueIndex("wa_templates_name").on(t.workspaceId, t.name, t.language)]);

export const waAutomations = pgTable("wa_automations", {
  id: id(), workspaceId: ws(),
  name: text("name").notNull(),
  trigger: text("trigger").$type<"lead.created" | "lead.stage">().notNull(),
  stage: text("stage"),
  delayMinutes: integer("delay_minutes").notNull().default(0),
  templateId: uuid("template_id").notNull().references(() => waTemplates.id, { onDelete: "cascade" }),
  variables: jsonb("variables").$type<string[]>().notNull().default([]),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: created(),
});

export type FlowStep = { message: string; saveAs?: string };
export const waFlows = pgTable("wa_flows", {
  id: id(), workspaceId: ws(),
  name: text("name").notNull(),
  keywords: jsonb("keywords").$type<string[]>().notNull(),
  steps: jsonb("steps").$type<FlowStep[]>().notNull(),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: created(),
});

export const waMessages = pgTable("wa_messages", {
  id: id(), workspaceId: ws(),
  contactId: uuid("contact_id").notNull().references(() => waContacts.id, { onDelete: "cascade" }),
  direction: text("direction").$type<"in" | "out">().notNull(),
  origin: text("origin").$type<"person" | "automation" | "chatbot" | "customer">().notNull(),
  body: text("body").notNull(),
  templateId: uuid("template_id"),
  providerId: text("provider_id"),
  status: text("status").$type<"queued" | "sent" | "delivered" | "read" | "failed" | "received">().notNull(),
  error: text("error"),
  createdAt: created(),
  statusAt: ts("status_at"),
}, (t) => [index("wa_messages_contact").on(t.contactId, t.createdAt), index("wa_messages_provider").on(t.providerId)]);

/* ---------- Integrations ---------- */

export type Provider = "whatsapp" | "google_ads" | "meta_ads" | "search_console" | "vercel" | "netlify";
export const integrations = pgTable("integrations", {
  id: id(), workspaceId: ws(),
  provider: text("provider").$type<Provider>().notNull(),
  /** AES-256-GCM ciphertext. Never returned by the API. */
  secret: text("secret").notNull(),
  meta: jsonb("meta").$type<Record<string, string>>().notNull().default({}),
  sandbox: boolean("sandbox").notNull().default(false),
  lastSyncAt: ts("last_sync_at"),
  lastError: text("last_error"),
  createdAt: created(),
}, (t) => [uniqueIndex("integrations_provider").on(t.workspaceId, t.provider)]);

/* ---------- SEO ---------- */

export type AuditIssue = { id: string; severity: "error" | "warning" | "notice"; page: string; title: string; fix: string };
export const seoAudits = pgTable("seo_audits", {
  id: id(), workspaceId: ws(), siteId: site(),
  score: integer("score").notNull(),
  issues: jsonb("issues").$type<AuditIssue[]>().notNull(),
  passed: integer("passed").notNull(),
  createdAt: created(),
});

export const seoKeywords = pgTable("seo_keywords", {
  id: id(), workspaceId: ws(), siteId: site(),
  phrase: text("phrase").notNull(),
  country: text("country").notNull().default("in"),
  createdAt: created(),
}, (t) => [uniqueIndex("seo_keywords_phrase").on(t.siteId, t.phrase, t.country)]);

export const seoRanks = pgTable("seo_ranks", {
  workspaceId: ws(),
  keywordId: uuid("keyword_id").notNull().references(() => seoKeywords.id, { onDelete: "cascade" }),
  day: date("day").notNull(),
  position: real("position"),
  source: text("source").notNull(),
}, (t) => [primaryKey({ columns: [t.keywordId, t.day] })]);

export const seoDaily = pgTable("seo_daily", {
  workspaceId: ws(), siteId: site(),
  day: date("day").notNull(),
  clicks: integer("clicks").notNull(),
  impressions: integer("impressions").notNull(),
  position: real("position").notNull(),
}, (t) => [primaryKey({ columns: [t.siteId, t.day] })]);

/* ---------- Advertising ---------- */

export const adCampaigns = pgTable("ad_campaigns", {
  id: id(), workspaceId: ws(),
  provider: text("provider").$type<"google_ads" | "meta_ads">().notNull(),
  externalId: text("external_id").notNull(),
  name: text("name").notNull(),
  status: text("status").$type<"enabled" | "paused" | "removed">().notNull(),
  dailyBudgetMinor: money("daily_budget_minor").notNull().default(0),
  budgetRef: text("budget_ref"),
  currency: text("currency").notNull(),
  createdAt: created(),
}, (t) => [uniqueIndex("ad_campaigns_ext").on(t.workspaceId, t.provider, t.externalId)]);

export const adDaily = pgTable("ad_daily", {
  workspaceId: ws(),
  campaignId: uuid("campaign_id").notNull().references(() => adCampaigns.id, { onDelete: "cascade" }),
  day: date("day").notNull(),
  impressions: integer("impressions").notNull(),
  clicks: integer("clicks").notNull(),
  costMinor: money("cost_minor").notNull(),
  conversions: real("conversions").notNull(),
}, (t) => [primaryKey({ columns: [t.campaignId, t.day] })]);

export type AdChange =
  | { kind: "create"; provider: "google_ads" | "meta_ads"; name: string; dailyBudgetMinor: number; objective: string }
  | { kind: "status"; campaignId: string; status: "enabled" | "paused" }
  | { kind: "budget"; campaignId: string; dailyBudgetMinor: number };

export const adChanges = pgTable("ad_changes", {
  id: id(), workspaceId: ws(),
  change: jsonb("change").$type<AdChange>().notNull(),
  summary: text("summary").notNull(),
  rationale: text("rationale").notNull(),
  source: text("source").$type<"ai" | "person">().notNull(),
  status: text("status").$type<"pending" | "applying" | "applied" | "rejected" | "failed">().notNull().default("pending"),
  createdBy: uuid("created_by"),
  decidedBy: uuid("decided_by"),
  decidedAt: ts("decided_at"),
  error: text("error"),
  createdAt: created(),
});

/* ---------- Marketing studio ---------- */

export const contents = pgTable("contents", {
  id: id(), workspaceId: ws(),
  kind: text("kind").notNull(),
  brief: jsonb("brief").$type<Record<string, string>>().notNull(),
  output: jsonb("output").$type<{ title: string; body: string }[]>().notNull(),
  createdBy: uuid("created_by"),
  createdAt: created(),
});

/* ---------- Billing ---------- */

export const wallets = pgTable("wallets", {
  workspaceId: uuid("workspace_id").primaryKey().references(() => workspaces.id),
  balance: integer("balance").notNull().default(0),
});

/** Append-only. A database trigger rejects UPDATE and DELETE. */
export const ledger = pgTable("ledger", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  /** Workspace that used the credits; differs from workspaceId when an agency pays for a client. */
  consumerId: uuid("consumer_id").notNull(),
  kind: text("kind").$type<"purchase" | "usage" | "refund" | "adjustment" | "bonus">().notNull(),
  feature: text("feature"),
  credits: integer("credits").notNull(),
  balanceAfter: integer("balance_after").notNull(),
  costMicros: money("cost_micros").notNull().default(0),
  refId: text("ref_id"),
  idemKey: text("idem_key").unique(),
  note: text("note"),
  actorId: uuid("actor_id"),
  createdAt: created(),
}, (t) => [index("ledger_ws").on(t.workspaceId, t.createdAt), index("ledger_consumer").on(t.consumerId, t.createdAt)]);

export const providerCosts = pgTable("provider_costs", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull(),
  feature: text("feature").notNull(),
  provider: text("provider").notNull(),
  costMicros: money("cost_micros").notNull(),
  createdAt: created(),
});

export const featurePrices = pgTable("feature_prices", {
  feature: text("feature").primaryKey(),
  label: text("label").notNull(),
  credits: integer("credits").notNull(),
});

export const payments = pgTable("payments", {
  id: id(),
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  provider: text("provider").$type<"razorpay" | "stripe" | "sandbox">().notNull(),
  orderRef: text("order_ref").unique(),
  paymentRef: text("payment_ref"),
  status: text("status").$type<"created" | "paid" | "refunded">().notNull().default("created"),
  packId: text("pack_id").notNull(),
  credits: integer("credits").notNull(),
  currency: text("currency").notNull(),
  netMinor: money("net_minor").notNull(),
  taxMinor: money("tax_minor").notNull(),
  refundedMinor: money("refunded_minor").notNull().default(0),
  createdBy: uuid("created_by"),
  paidAt: ts("paid_at"),
  createdAt: created(),
});

export type InvoiceLine = { description: string; quantity: number; unitMinor: number; amountMinor: number };
export type InvoiceParty = { name: string; address?: string; taxId?: string; state?: string; country?: string; email?: string };
export const invoices = pgTable("invoices", {
  id: id(),
  /** Issuing side for agency invoices; purchasing side for platform invoices. */
  workspaceId: uuid("workspace_id").notNull().references(() => workspaces.id),
  clientId: uuid("client_id"),
  number: text("number").notNull().unique(),
  kind: text("kind").$type<"purchase" | "credit_note" | "client">().notNull(),
  seller: jsonb("seller").$type<InvoiceParty>().notNull(),
  buyer: jsonb("buyer").$type<InvoiceParty>().notNull(),
  lines: jsonb("lines").$type<InvoiceLine[]>().notNull(),
  taxes: jsonb("taxes").$type<{ label: string; amountMinor: number }[]>().notNull(),
  currency: text("currency").notNull(),
  totalMinor: money("total_minor").notNull(),
  note: text("note"),
  paymentId: uuid("payment_id"),
  createdAt: created(),
});

/* ---------- Platform plumbing ---------- */

export const counters = pgTable("counters", { name: text("name").primaryKey(), value: money("value").notNull().default(0) });

export const webhookEvents = pgTable("webhook_events", {
  key: text("key").primaryKey(), createdAt: created(),
});

export const notifications = pgTable("notifications", {
  id: id(), workspaceId: ws(),
  userId: uuid("user_id"),
  title: text("title").notNull(),
  body: text("body").notNull(),
  link: text("link"),
  readAt: ts("read_at"),
  createdAt: created(),
}, (t) => [index("notifications_ws").on(t.workspaceId, t.createdAt)]);

export const emails = pgTable("emails", {
  id: id(),
  to: text("to").notNull(),
  subject: text("subject").notNull(),
  body: text("body").notNull(),
  status: text("status").$type<"sent" | "held" | "failed">().notNull(),
  error: text("error"),
  createdAt: created(),
});

export const jobs = pgTable("jobs", {
  id: id(),
  type: text("type").notNull(),
  payload: jsonb("payload").$type<Record<string, string>>().notNull().default({}),
  runAt: ts("run_at").notNull().defaultNow(),
  attempts: integer("attempts").notNull().default(0),
  status: text("status").$type<"queued" | "running" | "done" | "failed">().notNull().default("queued"),
  lockedAt: ts("locked_at"),
  lastError: text("last_error"),
  createdAt: created(),
}, (t) => [index("jobs_due").on(t.status, t.runAt)]);

export const auditLogs = pgTable("audit_logs", {
  id: id(),
  workspaceId: uuid("workspace_id"),
  actorId: uuid("actor_id"),
  actorLabel: text("actor_label").notNull(),
  action: text("action").notNull(),
  target: text("target"),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  ip: text("ip"),
  createdAt: created(),
}, (t) => [index("audit_ws").on(t.workspaceId, t.createdAt)]);

export const errorEvents = pgTable("error_events", {
  id: id(),
  source: text("source").notNull(),
  message: text("message").notNull(),
  stack: text("stack"),
  meta: jsonb("meta").$type<Record<string, unknown>>().notNull().default({}),
  createdAt: created(),
});

export const rateLimits = pgTable("rate_limits", {
  key: text("key").primaryKey(),
  count: integer("count").notNull(),
  resetAt: ts("reset_at").notNull(),
});
