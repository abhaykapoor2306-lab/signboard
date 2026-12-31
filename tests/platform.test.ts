import { beforeAll, describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { getDb, rows, schema as s, tenant } from "@/db";
import { hmac, decrypt, encrypt } from "@/lib/crypto";
import { tick } from "@/lib/jobs";
import { serveHost } from "@/sites/publish";
import { Client, join, owner, person } from "./client";

const site = async (c: Client & { ws: string }, prompt = "A bakery called Crumb House in Pune selling sourdough and cakes") =>
  (await c.ok("POST", `/w/${c.ws}/sites/generate`, { prompt })).id as string;
const credit = async (ws: string, credits: number) => { const { adjust } = await import("@/billing/credits"); await adjust(ws, credits, "test", "00000000-0000-4000-8000-000000000000"); };

describe("accounts", () => {
  it("signs up, verifies, signs out, resets a password", async () => {
    const c = await person();
    expect((await c.ok("GET", "/me")).user.email).toBe(c.email);
    await c.ok("POST", "/auth/logout");
    expect((await c.ok("GET", "/me")).user).toBeNull();
    const { devLink } = await c.ok("POST", "/auth/forgot", { email: c.email });
    const token = new URL(devLink).searchParams.get("token");
    await c.ok("POST", "/auth/reset", { token, password: "another good password" });
    expect((await c.call("POST", "/auth/reset", { token, password: "third good password" })).status).toBe(400);
    expect((await new Client().call("POST", "/auth/login", { email: c.email, password: "correct horse battery" })).status).toBe(401);
    expect((await new Client().call("POST", "/auth/login", { email: c.email, password: "another good password" })).status).toBe(200);
  });
  it("needs a verified email before creating a workspace", async () => {
    const c = new Client(); await c.ok("POST", "/auth/signup", { name: "X", email: `u${Date.now()}@example.com`, password: "correct horse battery" });
    expect((await c.call("POST", "/workspaces", { name: "W", type: "business" })).data.error.code).toBe("unverified");
  });
  it("does not reveal whether an email has an account", async () => {
    expect((await new Client().call("POST", "/auth/forgot", { email: "nobody@example.com" })).data).toEqual({ ok: true });
  });
  it("slows down password guessing", async () => {
    const c = await person(); let last = 0;
    const net = Math.floor(Math.random() * 60000); for (let i = 0; i < 11; i++) last = (await new Client({ "x-forwarded-for": `net-${net}-${i}` }).call("POST", "/auth/login", { email: c.email, password: "wrong" })).status;
    expect(last).toBe(429);
  });
  it("rejects cross-site writes", async () => {
    const c = await owner();
    expect((await c.call("PATCH", `/w/${c.ws}`, { name: "Hacked" }, { origin: "http://evil.test" })).status).toBe(403);
  });
  it("ends sessions when a person is suspended, and blocks non-staff from admin", async () => {
    const admin = await person(), c = await person();
    expect((await admin.call("GET", "/admin/users")).status).toBe(404);
    const db = await getDb();
    await db.update(s.users).set({ platformRole: "ops_admin" }).where(eq(s.users.email, admin.email));
    const { users } = await admin.ok("GET", `/admin/users?q=${c.email}`);
    await admin.ok("PATCH", `/admin/users/${users[0].id}`, { status: "suspended", reason: "abuse" });
    expect((await c.ok("GET", "/me")).user).toBeNull();
    expect((await admin.call("PUT", "/admin/staff", { email: c.email, role: "super_admin" })).status).toBe(403);
  });
});

describe("tenant isolation", () => {
  it("hides one workspace's data from another at every layer", async () => {
    const a = await owner(), b = await owner();
    const id = await site(a);
    expect((await b.call("GET", `/w/${a.ws}/sites/${id}`)).status).toBe(404);
    expect((await b.call("GET", `/w/${b.ws}/sites/${id}`)).status).toBe(404);
    // Even a query with no filter only returns the tenant's own rows.
    expect(await tenant(b.ws, (tx) => tx.select().from(s.sites))).toHaveLength(0);
    await expect(tenant(b.ws, (tx) => tx.insert(s.leads).values({ workspaceId: a.ws, name: "x" }))).rejects.toThrow();
    await expect(tenant(b.ws, (tx) => tx.select().from(s.sessions))).rejects.toThrow();
    await expect(tenant(b.ws, (tx) => tx.select({ p: s.users.passwordHash }).from(s.users))).rejects.toThrow();
  });
  it("keeps the ledger append-only", async () => {
    const a = await owner(), db = await getDb();
    await expect(db.execute(sql`update ledger set credits = 999 where workspace_id = ${a.ws}`)).rejects.toThrow();
    await expect(tenant(a.ws, (tx) => tx.update(s.wallets).set({ balance: 9999 }))).rejects.toThrow();
  });
  it("covers every table that belongs to a workspace", async () => {
    const db = await getDb();
    const open = rows(await db.execute(sql`select c.relname from pg_class c join information_schema.columns i on i.table_name = c.relname and i.column_name = 'workspace_id' and i.table_schema = 'public' where c.relkind = 'r' and not c.relrowsecurity`));
    expect(open).toEqual([]);
  });
  it("binds secrets to their workspace", () => {
    const sealed = encrypt({ token: "t" }, "ws1:whatsapp");
    expect(sealed).not.toContain("token");
    expect(decrypt(sealed, "ws1:whatsapp")).toEqual({ token: "t" });
    expect(() => decrypt(sealed, "ws2:whatsapp")).toThrow();
  });
});

describe("roles", () => {
  it("gives agency staff and clients only what their role allows", async () => {
    const a = await owner("agency");
    const { id: clientWs } = await a.ok("POST", `/w/${a.ws}/clients`, { name: "Client One" });
    const { id: otherWs } = await a.ok("POST", `/w/${a.ws}/clients`, { name: "Client Two" });
    const staff = await join(a, "agency_employee");
    expect((await staff.call("GET", `/w/${clientWs}`)).status).toBe(404);
    const { members } = await a.ok("GET", `/w/${a.ws}/team`);
    await a.ok("PATCH", `/w/${a.ws}/clients/${clientWs}`, { staff: [members.find((m: any) => m.role === "agency_employee").id] });
    expect((await staff.ok("GET", `/w/${clientWs}`)).role).toBe("agency_employee");
    expect((await staff.call("GET", `/w/${otherWs}`)).status).toBe(404);
    expect((await staff.call("GET", `/w/${a.ws}/clients`)).status).toBe(403);

    await a.ok("POST", `/w/${clientWs}/leads`, { name: "Counted", phone: "+919800000002" });
    const { clients } = await a.ok("GET", `/w/${a.ws}/clients`);
    expect(clients.map((x: any) => [x.name, x.leads30, x.staff.length])).toEqual([["Client One", 1, 1], ["Client Two", 0, 0]]);

    const client = await join({ ...a, ok: a.ok.bind(a) } as any, "agency_client", clientWs);
    expect((await client.ok("GET", `/w/${clientWs}`)).role).toBe("agency_client");
    expect((await client.call("GET", `/w/${a.ws}`)).status).toBe(404);
    expect((await client.call("POST", `/w/${clientWs}/sites/generate`, { prompt: "A bakery in Pune please" })).status).toBe(403);
  });
  it("lets employees edit but not publish, export leads or see billing", async () => {
    const a = await owner(), id = await site(a), e = await join(a, "business_employee");
    const { doc, rev } = await e.ok("GET", `/w/${a.ws}/sites/${id}`);
    await e.ok("PUT", `/w/${a.ws}/sites/${id}/doc`, { doc, rev });
    for (const [m, p] of [["POST", `sites/${id}/publish`], ["GET", "leads/export"], ["GET", "billing"], ["GET", "activity"]]) expect((await e.call(m, `/w/${a.ws}/${p}`, m === "POST" ? {} : undefined)).status, p).toBe(403);
    expect((await e.call("DELETE", `/w/${a.ws}`, { confirmName: "x" })).status).toBe(403);
  });
  it("limits API keys to their scopes and workspace", async () => {
    const a = await owner(), b = await owner();
    const { key } = await a.ok("POST", `/w/${a.ws}/api-keys`, { name: "Zap", scopes: ["lead.write", "lead.read"] });
    const k = new Client({ authorization: `Bearer ${key}` });
    await k.ok("POST", `/w/${a.ws}/leads`, { name: "From API", phone: "+919812345678" });
    expect((await k.call("GET", `/w/${a.ws}/billing`)).status).toBe(403);
    expect((await k.call("GET", `/w/${b.ws}/leads`)).status).toBe(401);
  });
});

describe("websites", () => {
  it("generates, edits, publishes, serves, and restores", async () => {
    const c = await owner(), id = await site(c), base = `/w/${c.ws}/sites/${id}`;
    const v1 = await c.ok("GET", base);
    expect(v1.doc.business.name).toBe("Crumb House");
    expect(v1.doc.pages.length).toBeGreaterThanOrEqual(4);
    const doc = structuredClone(v1.doc);
    doc.pages[0].sections[0].props.heading = `Bread <script>alert(1)</script>`;
    doc.pages[0].sections[0].props.buttonLink = "javascript:alert(1)";
    await c.ok("PUT", `${base}/doc`, { doc, rev: v1.rev });
    expect((await c.call("PUT", `${base}/doc`, { doc, rev: v1.rev })).status).toBe(409);

    const host = `${v1.subdomain}.sites.test`;
    expect((await serveHost(host, "")).status).toBe(404);
    await c.ok("POST", `${base}/publish`, {});
    const html = await (await serveHost(host, "")).text();
    expect(html).toContain("Bread &lt;script&gt;alert(1)");
    expect(html).not.toContain("javascript:alert");
    expect(await (await serveHost(host, "sitemap.xml")).text()).toContain(`http://${host}/services/`);
    expect(await (await serveHost(host, "robots.txt")).text()).toContain("Sitemap:");
    expect((await serveHost(host, "nope")).status).toBe(404);

    // Draft edits stay private until the next publish.
    const v2 = await c.ok("GET", base);
    const d2 = structuredClone(v2.doc); d2.pages[0].sections[0].props.heading = "Draft only";
    await c.ok("PUT", `${base}/doc`, { doc: d2, rev: v2.rev });
    expect(await (await serveHost(host, "")).text()).not.toContain("Draft only");
    // Changing an unrelated setting re-renders the live site without leaking the draft.
    await c.ok("PATCH", base, { settings: { index: false } });
    const live = await (await serveHost(host, "")).text();
    expect(live).toContain("noindex"); expect(live).not.toContain("Draft only");

    const { versions } = await c.ok("GET", `${base}/history`);
    await c.ok("POST", `${base}/versions/${versions.find((v: any) => v.kind === "generated").id}/restore`);
    expect((await c.ok("GET", base)).doc.pages[0].sections[0].props.heading).toBe(v1.doc.pages[0].sections[0].props.heading);
  });
  it("re-renders a live site when published addresses move from paths to subdomains", async () => {
    const c = await owner(), id = await site(c), db = await getDb();
    await c.ok("POST", `/w/${c.ws}/sites/${id}/publish`, {});
    const { subdomain } = await c.ok("GET", `/w/${c.ws}/sites/${id}`);
    const [row] = await db.select().from(s.sites).where(eq(s.sites.id, id));
    // As it would have been stored before SITES_DOMAIN was set.
    await db.update(s.deployments).set({ url: `http://app.test/s/${subdomain}` }).where(eq(s.deployments.id, row.liveDeploymentId!));
    await db.update(s.deploymentFiles).set({ body: `<a href="/s/${subdomain}/about/">About</a>` }).where(eq(s.deploymentFiles.deploymentId, row.liveDeploymentId!));
    const html = await (await serveHost(`${subdomain}.sites.test`, "")).text();
    expect(html).toContain('href="/about/"'); expect(html).not.toContain("/s/");
  });
  it("exports a zip with relative links, fonts and forms that still reach the CRM", async () => {
    const { unzipSync, strFromU8 } = await import("fflate");
    const c = await owner(), id = await site(c);
    const res = await c.raw("GET", `/w/${c.ws}/sites/${id}/export`);
    const files = unzipSync(new Uint8Array(await res.arrayBuffer()));
    expect(Object.keys(files)).toEqual(expect.arrayContaining(["index.html", "services/index.html", "404.html", "robots.txt"]));
    expect(Object.keys(files).some((f) => f.startsWith("fonts/"))).toBe(true);
    const page = strFromU8(files["services/index.html"]);
    expect(page).toContain('href="../about/"'); expect(page).toContain('url("../fonts/');
    expect(strFromU8(files["index.html"])).toContain(`http://app.test/api/public/forms/${id}`);
  });
  it("refuses invalid documents, files and addresses", async () => {
    const c = await owner(), id = await site(c), { doc, rev } = await c.ok("GET", `/w/${c.ws}/sites/${id}`);
    expect((await c.call("PUT", `/w/${c.ws}/sites/${id}/doc`, { doc: { ...doc, pages: [] }, rev })).status).toBe(422);
    expect((await c.raw("POST", `/w/${c.ws}/assets`, "<svg onload=alert(1)>")).status).toBe(400);
    expect((await c.call("PATCH", `/w/${c.ws}/sites/${id}`, { subdomain: "admin" })).status).toBe(422);
    expect((await c.call("POST", `/w/${c.ws}/sites/${id}/domains`, { host: "not a domain" })).status).toBe(422);
  });
  it("does not connect a domain until its DNS proves ownership", async () => {
    const c = await owner(), id = await site(c);
    await c.ok("POST", `/w/${c.ws}/sites/${id}/domains`, { host: "https://www.crumb-house.invalid/" });
    const { domains } = await c.ok("GET", `/w/${c.ws}/sites/${id}/domains`);
    expect(domains[0].host).toBe("www.crumb-house.invalid");
    expect((await c.ok("POST", `/w/${c.ws}/sites/${id}/domains/${domains[0].id}/verify`)).status).toBe("pending");
    expect((await new Client().call("GET", "/internal/tls?domain=www.crumb-house.invalid")).status).toBe(404);
  });
});

describe("leads and WhatsApp", () => {
  let c: Awaited<ReturnType<typeof owner>>, siteId: string;
  beforeAll(async () => { c = await owner(); await credit(c.ws, 500); siteId = await site(c); await c.ok("POST", `/w/${c.ws}/integrations/whatsapp/sandbox`); });
  const submit = (body: object) => new Client({ "x-forwarded-for": `form-${Math.random()}` }).call("POST", `/public/forms/${siteId}`, body);

  it("captures an enquiry, scores it, records consent and runs the automation", async () => {
    await c.ok("POST", `/w/${c.ws}/whatsapp/templates`, { name: "welcome", category: "UTILITY", body: "Hello {{1}}, thanks for writing to {{2}}. We will reply soon." });
    const { templates } = await c.ok("GET", `/w/${c.ws}/whatsapp`);
    await c.ok("POST", `/w/${c.ws}/whatsapp/automations`, { name: "Welcome", trigger: "lead.created", delayMinutes: 0, templateId: templates[0].id, variables: ["first_name", "business"] });
    expect((await submit({ name: "Ravi Kumar", phone: "98765 43210", message: "Need a quote for a wedding cake", topic: "Cakes", whatsapp: "yes" })).status).toBe(200);
    await tick(); await tick();
    const { leads } = await c.ok("GET", `/w/${c.ws}/leads`);
    expect(leads[0]).toMatchObject({ name: "Ravi Kumar", phone: "+919876543210", category: "Cakes", source: "Website", stage: "new" });
    expect(leads[0].score).toBeGreaterThan(40);
    const wa = await c.ok("GET", `/w/${c.ws}/whatsapp`);
    expect(wa.contacts[0]).toMatchObject({ optIn: "in", optInSource: "Website" });
    expect(wa.contacts[0].last).toContain("Hello Ravi, thanks for writing to Test business");
  });
  it("drops bots, asks for contact details, and merges repeat enquiries", async () => {
    const before = (await c.ok("GET", `/w/${c.ws}/leads`)).leads.length;
    expect((await submit({ name: "Bot", email: "b@b.com", website: "http://spam" })).status).toBe(200);
    expect((await submit({ name: "No contact" })).status).toBe(400);
    await submit({ name: "Ravi Kumar", phone: "+91 98765 43210", message: "Following up" });
    const { leads } = await c.ok("GET", `/w/${c.ws}/leads`);
    expect(leads.length).toBe(before);
    expect(leads[0].scoreReasons.join()).toContain("enquired before");
  });
  it("will not message people who have not agreed, or who left", async () => {
    const { leads } = await c.ok("GET", `/w/${c.ws}/leads`);
    const wa = await c.ok("GET", `/w/${c.ws}/whatsapp`), contact = wa.contacts[0], template = wa.templates[0];
    expect(leads.length).toBeGreaterThan(0);
    expect((await c.call("POST", `/w/${c.ws}/whatsapp/contacts/${contact.id}/send`, { text: "Hi" })).data.error.code).toBe("window_closed");
    await c.ok("POST", `/w/${c.ws}/whatsapp/simulate`, { phone: contact.phone, name: "Ravi", text: "STOP" });
    expect((await c.call("POST", `/w/${c.ws}/whatsapp/contacts/${contact.id}/send`, { templateId: template.id, variables: ["Ravi", "Us"] })).data.error.code).toBe("no_opt_in");
    expect((await c.call("POST", `/w/${c.ws}/whatsapp/contacts/${contact.id}/send`, { text: "Hi" })).data.error.code).toBe("opted_out");
  });
  it("runs a chatbot and files the answers as a lead", async () => {
    await c.ok("POST", `/w/${c.ws}/whatsapp/flows`, { name: "Orders", keywords: ["cake"], steps: [{ message: "Happy to help." }, { message: "What is your name?", saveAs: "name" }, { message: "When do you need it?", saveAs: "date" }, { message: "Thank you, we will confirm shortly." }] });
    const say = (text: string) => c.ok("POST", `/w/${c.ws}/whatsapp/simulate`, { phone: "+14155550123", name: "S", text });
    await say("I want a cake"); await say("Sana"); await say("Friday");
    const { leads } = await c.ok("GET", `/w/${c.ws}/leads?q=Sana`);
    expect(leads[0]).toMatchObject({ name: "Sana", source: "WhatsApp chatbot", custom: { date: "Friday" } });
    const wa = await c.ok("GET", `/w/${c.ws}/whatsapp`), contact = wa.contacts.find((x: any) => x.phone === "+14155550123");
    const { messages } = await c.ok("GET", `/w/${c.ws}/whatsapp/contacts/${contact.id}/messages`);
    expect(messages.filter((m: any) => m.direction === "out")).toHaveLength(4);
  });
  it("accepts only signed Meta events, once each, and never moves a status backwards", async () => {
    const event = (value: object) => JSON.stringify({ entry: [{ id: "1", changes: [{ field: "messages", value: { metadata: { phone_number_id: `sandbox-${c.ws}` }, ...value } }] }] });
    const post = (raw: string, sig = `sha256=${hmac("meta-secret", raw)}`) => new Client().call("POST", "/webhooks/meta", raw, { "x-hub-signature-256": sig });
    const msg = event({ messages: [{ id: `wamid.${c.ws}`, from: "447700900123", type: "text", text: { body: "Hello there" } }] });
    expect((await post(msg, "sha256=bad")).status).toBe(401);
    await post(msg); await post(msg);
    const wa = await c.ok("GET", `/w/${c.ws}/whatsapp`), contact = wa.contacts.find((x: any) => x.phone === "+447700900123");
    const path = `/w/${c.ws}/whatsapp/contacts/${contact.id}`;
    expect((await c.ok("GET", `${path}/messages`)).messages).toHaveLength(1);
    await c.ok("POST", `${path}/send`, { text: "Hi!" });
    const id = (await c.ok("GET", `${path}/messages`)).messages.at(-1).providerId;
    await post(event({ statuses: [{ id, status: "read" }] })); await post(event({ statuses: [{ id, status: "delivered" }] }));
    expect((await c.ok("GET", `${path}/messages`)).messages.at(-1).status).toBe("read");
  });
  it("sends due reminders once, exports safe CSV, and erases on request", async () => {
    const { id } = await c.ok("POST", `/w/${c.ws}/leads`, { name: "=HYPERLINK(1)", email: "x@corp.example" });
    await c.ok("POST", `/w/${c.ws}/leads/${id}/reminders`, { note: "Call back", dueAt: new Date(Date.now() - 1000).toISOString() });
    const db = await getDb(); await db.delete(s.counters).where(eq(s.counters.name, "schedule:reminders"));
    await tick(); await tick();
    const { items } = await c.ok("GET", `/w/${c.ws}/notifications`);
    expect(items.filter((i: any) => i.title.startsWith("Follow up"))).toHaveLength(1);
    expect(await (await c.raw("GET", `/w/${c.ws}/leads/export`)).text()).toContain("'=HYPERLINK(1)");
    await c.ok("DELETE", `/w/${c.ws}/leads/${id}`);
    expect((await c.call("GET", `/w/${c.ws}/leads/${id}`)).status).toBe(404);
    expect((await c.ok("GET", `/w/${c.ws}/leads/report`)).perDay.length).toBe(30);
  });
});

describe("credits and billing", () => {
  it("charges, refuses when empty, refunds failures, and enforces the monthly limit", async () => {
    const c = await owner();
    const bal = async () => (await c.ok("GET", `/w/${c.ws}`)).balance;
    expect(await bal()).toBe(100);
    await site(c); expect(await bal()).toBe(50);
    await site(c); expect(await bal()).toBe(0);
    const poor = await c.call("POST", `/w/${c.ws}/sites/generate`, { prompt: "Another bakery in Pune" });
    expect(poor.status).toBe(402); expect(poor.data.error.code).toBe("insufficient_credits");
    await credit(c.ws, 100);
    const { charged } = await import("@/billing/credits");
    await expect(charged(c.ws, "image_generate", {}, async () => { throw new Error("provider down"); })).rejects.toThrow("provider down");
    expect(await bal()).toBe(100);
    await c.ok("PATCH", `/w/${c.ws}/billing`, { monthlyCreditLimit: 105 });
    await c.ok("POST", `/w/${c.ws}/ai/rewrite`, { text: "Fresh bread. Baked daily.", instruction: "Shorter" });
    expect((await c.call("POST", `/w/${c.ws}/assets/generate`, { prompt: "bread" })).data.error.code).toBe("limit_reached");
  });
  it("never overspends under concurrent use", async () => {
    const c = await owner(); // 100 credits, image costs 10
    const { charged, balanceOf } = await import("@/billing/credits");
    const r = await Promise.allSettled(Array.from({ length: 15 }, () => charged(c.ws, "image_generate", {}, async () => ({ value: 1 }))));
    expect(r.filter((x) => x.status === "fulfilled")).toHaveLength(10);
    expect(await balanceOf(c.ws)).toBe(0);
  });
  it("turns a payment into credits and a GST invoice exactly once, then refunds part of it", async () => {
    const c = await owner();
    await c.ok("PATCH", `/w/${c.ws}`, { profile: { state: "Maharashtra", country: "IN" } });
    const { paymentId } = await c.ok("POST", `/w/${c.ws}/billing/checkout`, { packId: "starter" });
    await c.ok("POST", `/w/${c.ws}/billing/payments/${paymentId}/sandbox`); await c.ok("POST", `/w/${c.ws}/billing/payments/${paymentId}/sandbox`);
    const b = await c.ok("GET", `/w/${c.ws}/billing`);
    expect(b.balance).toBe(600); expect(b.invoices).toHaveLength(1);
    expect(b.invoices[0].totalMinor).toBe(49900 + 8982);
    expect(await (await c.raw("GET", `/w/${c.ws}/billing/invoices/${b.invoices[0].id}`)).text()).toContain("IGST 18%");
    const { refund } = await import("@/billing/payments");
    const me = (await c.ok("GET", "/me")).user.id;
    await refund(paymentId, 250, "Goodwill", me);
    await expect(refund(paymentId, 300, "Too much", me)).rejects.toThrow("more than");
    const after = await c.ok("GET", `/w/${c.ws}/billing`);
    expect(after.balance).toBe(350); expect(after.invoices[0]).toMatchObject({ kind: "credit_note", totalMinor: -(24950 + 4491) });
  });
  it("splits GST inside the seller's state and charges none abroad", async () => {
    const { taxesFor } = await import("@/billing/payments");
    const seller = { name: "S", taxId: "07X", state: "Delhi", country: "IN" };
    expect(taxesFor(10000, seller, { name: "B", state: "delhi", country: "IN" }).map((t) => t.label)).toEqual(["CGST 9%", "SGST 9%"]);
    expect(taxesFor(10000, seller, { name: "B", country: "US" })).toEqual([]);
  });
  it("trusts only signed payment webhooks with the right amount", async () => {
    const c = await owner(), db = await getDb();
    const [p] = await db.insert(s.payments).values({ workspaceId: c.ws, provider: "razorpay", orderRef: `order_${c.ws}`, packId: "starter", credits: 500, currency: "INR", netMinor: 49900, taxMinor: 0 }).returning();
    const raw = (amount: number) => JSON.stringify({ event: "payment.captured", payload: { payment: { entity: { id: "pay_1", order_id: p.orderRef, amount } } } });
    const send = (b: string, sig: string) => new Client().call("POST", "/webhooks/razorpay", b, { "x-razorpay-signature": sig });
    expect((await send(raw(49900), "nope")).status).toBe(401);
    expect((await send(raw(100), hmac("rzp-secret", raw(100)))).status).toBe(500);
    expect((await c.ok("GET", `/w/${c.ws}`)).balance).toBe(100);
    await send(raw(49900), hmac("rzp-secret", raw(49900))); await send(raw(49900), hmac("rzp-secret", raw(49900)));
    expect((await c.ok("GET", `/w/${c.ws}`)).balance).toBe(600);

    const [q] = await db.insert(s.payments).values({ workspaceId: c.ws, provider: "stripe", orderRef: `cs_${c.ws}`, packId: "starter", credits: 500, currency: "USD", netMinor: 900, taxMinor: 0 }).returning();
    const body = JSON.stringify({ type: "checkout.session.completed", data: { object: { id: q.orderRef, payment_status: "paid", payment_intent: "pi_1", amount_total: 900 } } }), t = Math.floor(Date.now() / 1000);
    await new Client().call("POST", "/webhooks/stripe", body, { "stripe-signature": `t=${t - 9999},v1=${hmac("stripe-secret", `${t - 9999}.${body}`)}` });
    expect((await c.ok("GET", `/w/${c.ws}`)).balance).toBe(600);
    await new Client().call("POST", "/webhooks/stripe", body, { "stripe-signature": `t=${t},v1=${hmac("stripe-secret", `${t}.${body}`)}` });
    expect((await c.ok("GET", `/w/${c.ws}`)).balance).toBe(1100);
  });
  it("bills client usage to the agency and invoices it with markup", async () => {
    const a = await owner("agency"); await credit(a.ws, 400);
    const { id: cw } = await a.ok("POST", `/w/${a.ws}/clients`, { name: "Client", billingMode: "agency", markupPct: 50 });
    await a.ok("POST", `/w/${cw}/sites/generate`, { prompt: "A yoga studio called Still in Goa" });
    expect((await a.ok("GET", `/w/${a.ws}`)).balance).toBe(450);
    expect((await a.call("POST", `/w/${a.ws}/billing/client-invoices`, { clientId: cw, month: new Date().toISOString().slice(0, 7) })).status).toBe(400);
    const db = await getDb();
    await db.insert(s.ledger).values({ workspaceId: a.ws, consumerId: cw, kind: "usage", feature: "site_generate", credits: -50, balanceAfter: 0, createdAt: new Date("2026-01-15") });
    await a.ok("POST", `/w/${a.ws}/billing/client-invoices`, { clientId: cw, month: "2026-01" });
    const { invoices } = await a.ok("GET", `/w/${a.ws}/billing`);
    expect(invoices[0]).toMatchObject({ kind: "client", totalMinor: 7485 }); // 50 credits x 99.8 paise x 1.5
    expect((await a.call("POST", `/w/${a.ws}/billing/client-invoices`, { clientId: cw, month: "2026-01" })).status).toBe(400);
    const client = await join(Object.assign(a, {}), "agency_client", cw);
    expect(await client.ok("GET", `/w/${cw}/billing`)).toMatchObject({ paidByAgency: true, balance: null });
  });
  it("warns once when the balance runs low", async () => {
    const c = await owner(); await site(c);
    await c.ok("POST", `/w/${c.ws}/ai/rewrite`, { text: "Fresh bread.", instruction: "Shorter" });
    const { items } = await c.ok("GET", `/w/${c.ws}/notifications`);
    expect(items.filter((i: any) => i.title.includes("credits left"))).toHaveLength(1);
  });
});

describe("SEO, ads and studio", () => {
  it("audits, applies structured data and tracks keywords", async () => {
    const c = await owner(); await credit(c.ws, 200); const id = await site(c), base = `/w/${c.ws}/sites/${id}`;
    const first = await c.ok("POST", `${base}/seo/audit`);
    expect(first.issues.some((i: any) => i.id === "live")).toBe(true);
    const { suggestions } = await c.ok("GET", `${base}/seo/structured-data`);
    expect(JSON.parse(suggestions[0].jsonLd)["@graph"][0]["@type"]).toBe("Bakery");
    for (const x of suggestions) await c.ok("POST", `${base}/seo/structured-data`, { pageId: x.pageId });
    await c.ok("POST", `${base}/publish`, {});
    expect((await c.ok("POST", `${base}/seo/audit`)).score).toBeGreaterThan(first.score);
    await c.ok("POST", `${base}/seo/keywords`, { phrase: "Bakery Pune" });
    await c.ok("POST", `${base}/seo/keywords/check`);
    const o = await c.ok("GET", `${base}/seo`);
    expect(o.keywords[0]).toMatchObject({ phrase: "bakery pune", source: "sandbox" });
    await new Client().ok("POST", `/public/views/${id}`, { p: "/", l: 900 }); await new Client().ok("POST", `/public/views/${id}`, { p: "/", l: 1100 });
    expect((await c.ok("GET", `${base}/seo`)).traffic[0]).toMatchObject({ views: 2, lcp: 1000 });
  });
  it("changes campaigns only after a person approves", async () => {
    const c = await owner();
    await c.ok("POST", `/w/${c.ws}/integrations/meta_ads/sandbox`);
    const { added } = await c.ok("POST", `/w/${c.ws}/ads/recommend`);
    expect(added).toBeGreaterThan(0);
    const o = await c.ok("GET", `/w/${c.ws}/ads`), pause = o.changes.find((x: any) => x.change.kind === "status");
    const status = async () => (await c.ok("GET", `/w/${c.ws}/ads`)).campaigns.find((x: any) => x.id === pause.change.campaignId).status;
    expect(await status()).toBe("enabled");
    const e = await join(c, "business_employee");
    expect((await e.call("POST", `/w/${c.ws}/ads/changes/${pause.id}/approve`)).status).toBe(403);
    await c.ok("POST", `/w/${c.ws}/ads/changes/${pause.id}/approve`);
    expect(await status()).toBe("paused");
    expect((await c.call("POST", `/w/${c.ws}/ads/changes/${pause.id}/approve`)).status).toBe(409);
    await e.ok("POST", `/w/${c.ws}/ads/changes`, { change: { kind: "create", provider: "meta_ads", name: "Diwali", dailyBudgetMinor: 50000 } });
    expect((await c.ok("GET", `/w/${c.ws}/ads`)).campaigns.some((x: any) => x.name === "Diwali")).toBe(false);
  });
  it("writes and keeps marketing content", async () => {
    const c = await owner();
    const r = await c.ok("POST", `/w/${c.ws}/studio`, { kind: "social", topic: "New sourdough" });
    expect(r.output.length).toBeGreaterThan(0);
    expect((await c.ok("GET", `/w/${c.ws}/studio`)).items).toHaveLength(1);
  });
});

describe("data rights and operations", () => {
  it("exports everything, then erases the workspace after the grace period but keeps the books", async () => {
    const c = await owner(), id = await site(c); await c.ok("POST", `/w/${c.ws}/leads`, { name: "Private Person", phone: "+919800000001" });
    const dump = JSON.parse(await (await c.raw("GET", `/w/${c.ws}/export`)).text());
    expect(dump.data.leads[0].name).toBe("Private Person");
    expect(JSON.stringify(dump)).not.toContain("password_hash");
    const { name } = await c.ok("GET", `/w/${c.ws}`);
    expect((await c.call("DELETE", `/w/${c.ws}`, { confirmName: "wrong" })).status).toBe(400);
    await c.ok("DELETE", `/w/${c.ws}`, { confirmName: name });
    expect((await c.call("POST", `/w/${c.ws}/leads`, { name: "x" })).status).toBe(423);
    await c.ok("POST", `/w/${c.ws}/restore`); await c.ok("DELETE", `/w/${c.ws}`, { confirmName: name });
    const { purgeWorkspace } = await import("@/lib/privacy"); await purgeWorkspace(c.ws);
    const db = await getDb();
    expect(await db.select().from(s.sites).where(eq(s.sites.id, id))).toHaveLength(0);
    expect(await db.select().from(s.leads).where(eq(s.leads.workspaceId, c.ws))).toHaveLength(0);
    expect((await db.select().from(s.ledger).where(eq(s.ledger.workspaceId, c.ws))).length).toBeGreaterThan(0);
  });
  it("reports platform metrics, takes suspended sites offline and protects the scheduler", async () => {
    const c = await owner(), id = await site(c); await c.ok("POST", `/w/${c.ws}/sites/${id}/publish`, {});
    const { subdomain } = await c.ok("GET", `/w/${c.ws}/sites/${id}`);
    const db = await getDb(); const admin = await person();
    await db.update(s.users).set({ platformRole: "super_admin" }).where(eq(s.users.email, admin.email));
    const m = await admin.ok("GET", "/admin/metrics");
    expect(m.generation.ok).toBe(m.generation.total); expect(m.payingWorkspaces).toBeGreaterThan(0); expect(m.grossMargin).toBe(1);
    await admin.ok("PATCH", `/admin/workspaces/${c.ws}`, { status: "suspended", reason: "test" });
    expect((await serveHost(`${subdomain}.sites.test`, "")).status).toBe(503);
    expect((await c.call("POST", `/w/${c.ws}/leads`, { name: "x" })).status).toBe(423);
    await admin.ok("GET", "/admin/system"); await admin.ok("GET", "/admin/payments"); 
    const mine = (await admin.ok("GET", "/admin/workspaces?q=Test")).workspaces.find((w: any) => w.id === c.ws);
    expect(mine).toMatchObject({ owner: c.email, balance: 50, sites: 1, status: "suspended" });
    expect((await new Client().call("GET", "/cron/tick")).status).toBe(401);
    expect((await new Client().call("GET", "/cron/tick", undefined, { authorization: "Bearer cron-secret" })).status).toBe(200);
    expect(Object.keys((await new Client().ok("GET", "/openapi.json")).paths).length).toBeGreaterThan(50);
  });
});
