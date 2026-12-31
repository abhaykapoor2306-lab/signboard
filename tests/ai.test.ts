import { describe, expect, it } from "vitest";
import { extractJson } from "@/lib/ai";
import { fromAi } from "@/sites/generate";
import { INDUSTRIES, buildFromTemplate, readPrompt } from "@/sites/templates";
import { THEMES, zSiteDoc } from "@/sites/model";
import { contrast, inkOn, readable } from "@/sites/color";
import { auditDoc } from "@/seo/service";
import { ruleAdvice, type CampaignStats } from "@/ads/service";

const biz = { name: "Acme", phone: "", email: "", city: "Pune", type: "Store" };

describe("AI output handling", () => {
  it("finds JSON inside chatter and turns it into a valid site", () => {
    const text = 'Sure!\n```json\n{"theme":"garden","primary":"#112233","pages":[{"slug":"home","title":"Home","sections":[{"type":"hero","variant":"nonsense","tone":"loud","props":{"heading":"Hi","buttonLink":"#contact","extra":1}},{"type":"iframe","props":{}}]}]}\n```';
    const doc = fromAi(JSON.parse(extractJson(text)), biz);
    expect(doc.theme.primary).toBe("#112233");
    expect(doc.pages[0]).toMatchObject({ slug: "", sections: [{ type: "hero", variant: "split", tone: "plain" }] });
  });
  it("rejects output without a home page or with duplicate addresses", () => {
    expect(() => fromAi({ pages: [{ slug: "about", title: "About", sections: [] }] }, biz)).toThrow();
    expect(() => fromAi({ pages: [{ slug: "", title: "A", sections: [] }, { slug: "", title: "B", sections: [] }] }, biz)).toThrow();
    expect(() => fromAi({ nope: 1 }, biz)).toThrow();
  });
  it("reads names and cities from a prompt", () => {
    expect(readPrompt("A dental clinic called Bright Smile Dental in Navi Mumbai")).toEqual({ name: "Bright Smile Dental", city: "Navi Mumbai" });
  });
});

describe("templates", () => {
  it.each(INDUSTRIES.map((i) => [i.key, i] as const))("%s builds a valid site with no search errors beyond publishing", (_, industry) => {
    const doc = zSiteDoc.parse(buildFromTemplate({ name: "Acme House", city: "Pune", industry, phone: "+919876543210" }));
    const r = auditDoc(doc, { published: true, index: true, customDomain: true });
    expect(r.issues.filter((i) => i.severity === "error")).toEqual([]);
  });
  it("keeps every theme readable", () => {
    for (const t of Object.values(THEMES)) {
      expect(contrast(t.text, t.bg), t.preset).toBeGreaterThan(7);
      expect(contrast(inkOn(t.primary), t.primary), t.preset).toBeGreaterThan(4.5);
      expect(contrast(readable(t.primary, t.bg), t.bg)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

it("ad rules pause waste, trim the expensive and grow the efficient", () => {
  const c = (id: string, costMinor: number, conversions: number): CampaignStats => ({ id, name: id, provider: "google_ads", status: "enabled", currency: "INR", dailyBudgetMinor: 100000, impressions: 1000, clicks: 100, costMinor, conversions, ctr: 0.1, cpcMinor: 1, cpaMinor: conversions ? costMinor / conversions : null });
  const a = Object.fromEntries(ruleAdvice([c("waste", 500000, 0), c("pricey", 300000, 5), c("good", 200000, 40)]).map((x) => [(x.change as any).campaignId, x.change]));
  expect(a.waste).toMatchObject({ kind: "status", status: "paused" });
  expect((a.pricey as any).dailyBudgetMinor).toBe(75000);
  expect((a.good as any).dailyBudgetMinor).toBe(120000);
});
