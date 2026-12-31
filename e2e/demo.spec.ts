import { expect, test } from "@playwright/test";

/** The zero-configuration deployment: no environment variables, no database, no wildcard domain. */
const base = process.env.DEMO_URL ?? "http://localhost:3100";
const other = process.env.DEMO_URL_2;
test.use({ baseURL: base });

test("demo mode works from a cold start with nothing configured", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const outside: string[] = [];
  page.on("request", (r) => { const h = new URL(r.url()); if (h.protocol.startsWith("http") && h.hostname !== "localhost") outside.push(r.url()); });

  await page.goto("/");
  await expect(page.getByRole("img", { name: "Signboard" }).first()).toBeVisible();
  await page.getByRole("button", { name: /Dental clinic/ }).click();
  await page.locator("a.plate").first().click();
  await expect(page.getByText("Shared demo with sample data")).toBeVisible();
  const ws = page.url();
  for (const p of ["", "/sites", "/leads", "/whatsapp", "/seo", "/ads", "/studio", "/billing", "/team", "/settings"]) {
    await page.goto(ws + p);
    await expect(page.locator("h1 .icon, .figures, h1").first()).toBeVisible();
    await expect(page.locator(".note.bad")).toHaveCount(0);
  }
  // The recent-activity charts are never empty.
  await page.goto(`${ws}/leads`); await expect(page.locator(".lead").nth(8)).toBeVisible();

  // A published site on this host, isolated from the dashboard's session.
  await page.goto(`${ws}/sites`);
  const visit = await page.getByRole("link", { name: "Visit" }).getAttribute("href");
  expect(visit).toMatch(/^\/s\//);
  const live = await context.newPage(); await live.goto(visit!);
  await live.getByRole("link", { name: "Services" }).first().click();
  await expect(live).toHaveURL(/\/s\/[\w-]+\/services\/$/); await expect(live.locator("h1")).toBeVisible();
  expect(await live.evaluate(() => { try { return document.cookie + "readable"; } catch { return "blocked"; } })).toBe("blocked");
  expect(await live.evaluate(() => fetch("/api/me", { credentials: "include" }).then(() => "read", () => "blocked"))).toBe("blocked");
  await live.goto(`${visit}contact/`);
  await live.getByLabel("Your name").fill("Walk In"); await live.getByLabel(/^Phone/).fill("+919800011122"); await live.getByLabel(/WhatsApp/).check();
  await live.getByRole("button", { name: "Send enquiry" }).click();
  await expect(live.getByText("Thank you. Your message has been sent.")).toBeVisible();
  await page.goto(`${ws}/leads`); await expect(page.locator(".lead", { hasText: "Walk In" }).first()).toBeVisible();
  // Background jobs run after responses: the welcome automation has gone out.
  await expect(async () => { await page.goto(`${ws}/whatsapp`); await expect(page.getByText("Hello Walk").first()).toBeVisible({ timeout: 1000 }); }).toPass({ timeout: 20_000 });

  // Build, edit and publish a new one from a template.
  await page.goto(`${ws}/sites`);
  await page.getByRole("button", { name: "New website" }).click();
  await page.getByRole("tab", { name: "Start from a template" }).click();
  await page.locator(".trades label", { hasText: "Hotel or travel" }).click();
  await page.getByRole("button", { name: "Create website" }).click();
  await page.waitForURL(/\/sites\/[0-9a-f-]{36}$/);
  await page.frameLocator("iframe").locator(".hero h1").click();
  await page.screenshot({ path: "test-results/shots/demo-editor.png" });
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Published. Your changes are live.")).toBeVisible();

  // Things that would spoil the shared demo are refused.
  expect(await page.evaluate(async (id) => (await fetch(`/api/w/${id}`, { method: "DELETE", headers: { "content-type": "application/json" }, body: "{}" })).status, ws.split("/w/")[1])).toBe(403);
  // Serverless platforms move people between instances: the same session and links must work on another one.
  if (other) { await page.goto(ws.replace(base, other)); await expect(page.getByText("Shared demo with sample data")).toBeVisible(); await page.goto(other + visit); await expect(page.locator("h1")).toBeVisible(); await page.goto(base); }

  // Sign up from scratch: no email needed.
  await page.goto("/signup");
  await page.getByLabel("Your name").fill("New Person"); await page.getByLabel("Email").fill(`n${Date.now()}@example.org`); await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page.getByLabel("Business name")).toBeVisible();
  await page.goto("/login"); await page.getByRole("button", { name: /Platform admin/ }).click();
  await expect(page.getByText("Monthly revenue", { exact: true })).toBeVisible();
  await page.screenshot({ path: "test-results/shots/demo-admin.png" });
  expect(errors).toEqual([]); expect(outside).toEqual([]);
});
