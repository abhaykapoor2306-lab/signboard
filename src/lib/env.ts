import { APP_URL, PORTAL_HOSTS, SITES_DOMAIN, appHosts } from "./hosts";

const e = process.env;
export const databaseUrl = e.DATABASE_URL || e.POSTGRES_URL || "";

/**
 * Demo mode: a deployment with no database. It boots from a seeded in-memory copy, signs visitors in
 * with one click, and forgets their changes when the server instance is recycled.
 */
const demo = !databaseUrl && (!!e.VERCEL || e.DEMO === "true");
/** Real providers cost money, send messages or take payments, so a demo anyone can open never uses them. */
const live = (v: string | undefined) => (demo ? "" : v ?? "");
const ai = (v: string | undefined) => (e.DEMO_AI === "true" ? v ?? "" : live(v));

export const env = {
  platformName: e.PLATFORM_NAME || "Signboard",
  appUrl: APP_URL,
  sitesDomain: SITES_DOMAIN,
  /** Extra hostnames that serve the dashboard, for white-label agency portals. */
  portalHosts: PORTAL_HOSTS,
  demo,
  /** On by default until a database is configured, and in development. SANDBOX overrides either way. */
  sandbox: demo || e.SANDBOX === "true" || (e.SANDBOX !== "false" && (!databaseUrl || e.NODE_ENV !== "production")),
  cronSecret: e.CRON_SECRET ?? "",

  anthropicKey: ai(e.ANTHROPIC_API_KEY),
  textModel: e.TEXT_MODEL ?? "claude-sonnet-5-6",
  textInputUsdPerMTok: Number(e.TEXT_INPUT_USD_PER_MTOK ?? 3),
  textOutputUsdPerMTok: Number(e.TEXT_OUTPUT_USD_PER_MTOK ?? 15),
  openaiKey: ai(e.OPENAI_API_KEY),
  imageModel: e.IMAGE_MODEL ?? "gpt-image-1",
  imageUsd: Number(e.IMAGE_USD ?? 0.05),

  googleClientId: live(e.GOOGLE_CLIENT_ID),
  googleClientSecret: live(e.GOOGLE_CLIENT_SECRET),
  googleAdsDeveloperToken: live(e.GOOGLE_ADS_DEVELOPER_TOKEN),
  googleAdsVersion: e.GOOGLE_ADS_API_VERSION ?? "v26",
  metaAppId: live(e.META_APP_ID),
  metaAppSecret: live(e.META_APP_SECRET),
  metaGraphVersion: e.META_GRAPH_VERSION ?? "v26.0",
  metaVerifyToken: live(e.META_WEBHOOK_VERIFY_TOKEN),

  razorpayKeyId: live(e.RAZORPAY_KEY_ID),
  razorpayKeySecret: live(e.RAZORPAY_KEY_SECRET),
  razorpayWebhookSecret: live(e.RAZORPAY_WEBHOOK_SECRET),
  stripeSecretKey: live(e.STRIPE_SECRET_KEY),
  stripeWebhookSecret: live(e.STRIPE_WEBHOOK_SECRET),

  dataForSeoAuth: live(e.DATAFORSEO_AUTH),
  resendKey: live(e.RESEND_API_KEY),
  mailFrom: e.MAIL_FROM ?? "Signboard <no-reply@localhost>",
  errorWebhook: e.ERROR_WEBHOOK_URL ?? "",

  vercelToken: live(e.VERCEL_TOKEN),
  vercelProjectId: e.VERCEL_PROJECT_ID ?? "",
  vercelTeamId: e.VERCEL_TEAM_ID ?? "",

  seller: {
    name: e.SELLER_NAME ?? "Signboard (set SELLER_NAME)",
    address: e.SELLER_ADDRESS ?? "",
    taxId: e.SELLER_GSTIN ?? "",
    state: e.SELLER_STATE ?? "Delhi",
    country: "IN",
  },
};

export { appHosts };
/** A published site's address: a subdomain where there is a wildcard domain, otherwise a path on this host. */
export const sitePath = (subdomain: string) => (env.sitesDomain ? "/" : `/s/${subdomain}/`);
export const siteUrl = (subdomain: string) =>
  env.sitesDomain ? `${env.appUrl.startsWith("https") ? "https" : "http"}://${subdomain}.${env.sitesDomain}` : `${env.appUrl}/s/${subdomain}`;
