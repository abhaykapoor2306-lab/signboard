/** A demo agency with three clients, a dental clinic with history, and a platform administrator. */
export const PASSWORD = "signboard demo 2026";

export async function seedDemo() {
const { dispatch } = await import("../src/api");
const { getDb, schema: s } = await import("../src/db");
const { eq } = await import("drizzle-orm");
const { tick } = await import("../src/lib/jobs");
const { env } = await import("../src/lib/env");

const base = env.appUrl;
let ipN = 0;
async function person(name: string, email: string) {
  let cookie = ""; const ip = `10.1.0.${++ipN}`;
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await dispatch(new Request(`${base}/api${path}`, { method, headers: { origin: base, "content-type": "application/json", cookie, "x-forwarded-for": ip }, body: body === undefined ? undefined : JSON.stringify(body) }));
    cookie = res.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    const data: any = await res.json();
    if (!res.ok) throw new Error(`${method} ${path}: ${data.error?.message}`);
    return data;
  };
  const { devLink } = await call("POST", "/auth/signup", { name, email, password: PASSWORD });
  if (devLink) await call("POST", "/auth/verify", { token: new URL(devLink).searchParams.get("token") });
  return call;
}
const db = await getDb();
if ((await db.select().from(s.users).where(eq(s.users.email, "owner@example.com"))).length) return false;

await person("Platform Admin", "admin@example.com");
await db.update(s.users).set({ platformRole: "super_admin" }).where(eq(s.users.email, "admin@example.com"));

const owner = await person("Meera Joshi", "owner@example.com");
const { id: biz } = await owner("POST", "/workspaces", { name: "Bright Smile Dental", type: "business", currency: "INR", city: "Pune", country: "IN", industry: "Dental clinic" });
await owner("PATCH", `/w/${biz}`, { profile: { phone: "+919812300011", address: "12 Baner Road, Pune", state: "Maharashtra", email: "hello@example.com", description: "Family dental clinic offering implants, braces and children's dentistry." } });
const pay = async (call: typeof owner, ws: string, packId: string) => { const { paymentId } = await call("POST", `/w/${ws}/billing/checkout`, { packId, provider: "sandbox" }); await call("POST", `/w/${ws}/billing/payments/${paymentId}/sandbox`, {}); };
await pay(owner, biz, "growth");
const { id: site } = await owner("POST", `/w/${biz}/sites/generate`, { prompt: "A family dental clinic called Bright Smile Dental in Pune. Implants, braces and children's dentistry.", phone: "+919812300011" });
await owner("POST", `/w/${biz}/sites/${site}/publish`, {});
for (const p of ["whatsapp", "google_ads", "meta_ads", "search_console"]) await owner("POST", `/w/${biz}/integrations/${p}/sandbox`, {});
await owner("POST", `/w/${biz}/whatsapp/templates`, { name: "welcome_message", category: "UTILITY", body: "Hello {{1}}, thank you for contacting {{2}}. We have your message and will reply soon." });
const { templates } = await owner("GET", `/w/${biz}/whatsapp`);
await owner("POST", `/w/${biz}/whatsapp/automations`, { name: "Thank new leads", trigger: "lead.created", delayMinutes: 0, templateId: templates[0].id, variables: ["first_name", "business"] });
await owner("POST", `/w/${biz}/whatsapp/flows`, { name: "Book a visit", keywords: ["book", "appointment"], steps: [{ message: "Happy to help you book." }, { message: "What is your name?", saveAs: "name" }, { message: "Which day suits you?", saveAs: "day" }, { message: "Thank you. The clinic will confirm a time shortly." }] });

const PEOPLE: [string, string, string, string, string, number, number][] = [
  ["Rohan Deshmukh", "+919812301001", "Consultation", "Looking for a quote for two implants. Can I visit this week?", "new", 0, 0], ["Anita Kulkarni", "+919812301002", "Routine check-ups", "Check-up for my two children, ages 6 and 9.", "new", 0, 1],
  ["Farhan Sheikh", "+919812301003", "Treatment plans", "Need braces. What is the total cost and can I pay monthly?", "contacted", 4500000, 3], ["Lena Fernandes", "+919812301004", "Consultation", "Tooth pain since yesterday, urgent appointment please.", "qualified", 800000, 4],
  ["Vikram Patil", "+919812301005", "Treatment plans", "Second opinion on a root canal.", "proposal", 1200000, 8], ["Sunita Rao", "+919812301006", "Follow-up care", "Cleaning and polishing for myself and my husband.", "won", 350000, 12],
  ["Dev Malhotra", "+919812301007", "Something else", "Do you accept corporate insurance for 40 employees?", "qualified", 9000000, 15], ["Pooja Nair", "+919812301008", "Routine check-ups", "Annual check-up", "won", 150000, 20], ["Imran Qureshi", "+919812301009", "Consultation", "Whitening price?", "lost", 0, 24],
];
const { captureLead } = await import("../src/crm/service");
for (const [name, phone, category, message, stage, valueMinor, age] of PEOPLE) {
  const lead = await captureLead(biz, { name, phone, category, message, valueMinor, source: "Website", siteId: site, whatsapp: age % 2 === 0 });
  if (stage !== "new") await owner("PATCH", `/w/${biz}/leads/${lead.id}`, { stage });
  await db.update(s.leads).set({ createdAt: new Date(Date.now() - age * 86400_000 - 3600_000) }).where(eq(s.leads.id, lead.id));
  if (stage === "contacted") await owner("POST", `/w/${biz}/leads/${lead.id}/reminders`, { note: "Call with the payment plan", dueAt: new Date(Date.now() + 86400_000).toISOString() });
}
await tick(); await tick();
await owner("POST", `/w/${biz}/whatsapp/simulate`, { phone: "+919812301001", name: "Rohan Deshmukh", text: "Thanks! Is Thursday evening possible?" });
await owner("POST", `/w/${biz}/sites/${site}/seo/audit`, {});
for (const phrase of ["dentist in pune", "dental implants baner", "braces cost pune"]) await owner("POST", `/w/${biz}/sites/${site}/seo/keywords`, { phrase });
await owner("POST", `/w/${biz}/sites/${site}/seo/keywords/check`, {});
await owner("POST", `/w/${biz}/ads/recommend`, {});
await owner("POST", `/w/${biz}/studio`, { kind: "social", topic: "Free dental check-up camp for school children", audience: "Parents nearby", tone: "Friendly", language: "English" });
await db.insert(s.siteTraffic).values(Array.from({ length: 30 }, (_, i) => ({ workspaceId: biz, siteId: site, day: new Date(Date.now() - (29 - i) * 86400_000).toISOString().slice(0, 10), path: "/", views: 30 + i + ((i * 11) % 17), lcpSum: 1150 * 20, lcpCount: 20 })));

const agency = await person("Kabir Sethi", "agency@example.com");
const { id: ag } = await agency("POST", "/workspaces", { name: "Northlight Studio", type: "agency", currency: "INR", city: "Delhi", country: "IN" });
await agency("PATCH", `/w/${ag}`, { brand: { name: "Northlight Studio", color: "#5b2a6e" }, profile: { state: "Delhi" } });
await pay(agency, ag, "growth");
for (const [name, prompt] of [["Still Point Yoga", "A yoga studio called Still Point Yoga in Goa"], ["Tapfix", "A plumbing service called Tapfix in Jaipur"], ["Kesar House", "A restaurant called Kesar House in Udaipur"]]) {
  const { id } = await agency("POST", `/w/${ag}/clients`, { name, markupPct: 40, billingMode: "agency" });
  const r = await agency("POST", `/w/${id}/sites/generate`, { prompt });
  await agency("POST", `/w/${id}/sites/${r.id}/publish`, {});
}
return true;
}
