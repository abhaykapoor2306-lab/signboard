export const DEFAULT_PRICES = [
  { feature: "site_generate", label: "Generate a website", credits: 50 },
  { feature: "text_generate", label: "Write or rewrite text", credits: 2 },
  { feature: "image_generate", label: "Generate an image", credits: 10 },
  { feature: "whatsapp_message", label: "Send a WhatsApp message", credits: 1 },
  { feature: "seo_audit", label: "Run an SEO audit", credits: 3 },
  { feature: "keyword_check", label: "Check a keyword position", credits: 1 },
  { feature: "ads_advice", label: "Get campaign recommendations", credits: 5 },
];
export type Feature = "site_generate" | "text_generate" | "image_generate" | "whatsapp_message" | "seo_audit" | "keyword_check" | "ads_advice";

export const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED"] as const;
export type Currency = (typeof CURRENCIES)[number];

/** Prices in minor units, before tax. */
export const PACKS: { id: string; name: string; credits: number; price: Record<Currency, number> }[] = [
  { id: "starter", name: "Starter", credits: 500, price: { INR: 49900, USD: 900, EUR: 900, GBP: 800, AED: 3300 } },
  { id: "growth", name: "Growth", credits: 2500, price: { INR: 219900, USD: 3900, EUR: 3700, GBP: 3300, AED: 14300 } },
  { id: "scale", name: "Scale", credits: 10000, price: { INR: 799900, USD: 13900, EUR: 12900, GBP: 11500, AED: 50900 } },
];

export const WELCOME_CREDITS = 100;

/** Reporting only. Customers are always charged in their own currency at the prices above. */
export const USD_PER: Record<Currency, number> = { INR: 0.0118, USD: 1, EUR: 1.16, GBP: 1.33, AED: 0.2723 };

export const formatMoney = (minor: number, currency: string) =>
  new Intl.NumberFormat(currency === "INR" ? "en-IN" : "en", { style: "currency", currency }).format(minor / 100);
