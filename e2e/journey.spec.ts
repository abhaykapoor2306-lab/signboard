import { expect, test } from "@playwright/test";

const shot = (name: string) => ({ path: `test-results/shots/${name}.png` });

test("a new business goes from sign-up to a live website, a lead and a payment", async ({ page, context }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/40[0-9]|favicon/.test(m.text())) errors.push(m.text()); });

  await page.goto("/");
  await page.getByLabel("What is your business?").fill("A bakery called Crumb House in Mumbai selling sourdough");
  await expect(page.locator(".bigsign b")).toHaveText("Crumb House");
  await page.screenshot(shot("landing"));
  await page.getByRole("button", { name: "Build my website" }).click();

  await page.getByLabel("Your name").fill("Asha Rao");
  await page.getByLabel("Email").fill(`asha.${Date.now()}@example.com`);
  await page.getByLabel("Password").fill("correct horse battery");
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByRole("link", { name: "Open it" }).click();
  await page.waitForURL("**/workspaces");
  await page.getByLabel("Business name").fill("Crumb House");
  await page.getByLabel("City").fill("Mumbai");
  await page.getByRole("button", { name: "Create workspace" }).click();

  // The sentence typed on the landing page is waiting here.
  await expect(page.getByLabel("What is the business, and what should the website do?")).toHaveValue(/sourdough/);
  await page.getByRole("button", { name: "Build website" }).click();
  await page.waitForURL(/\/sites\/[0-9a-f-]{36}$/);
  const frame = page.frameLocator("iframe");
  const heading = frame.locator(".hero h1");
  await expect(heading).toBeVisible();

  // Edit text on the page itself.
  await heading.click(); await page.keyboard.press("ControlOrMeta+A"); await page.keyboard.type("Bread worth waking up for");
  await expect(page.getByLabel("Heading", { exact: true })).toHaveValue("Bread worth waking up for");
  await page.keyboard.press("Escape");
  // Edit from the panel, and see it on the page.
  await page.getByLabel("Heading", { exact: true }).fill("Bread worth the queue");
  await expect(heading).toHaveText("Bread worth the queue");
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(heading).toHaveText("Bread worth waking up for");

  // Drag a new section from the palette onto the page.
  const count = await frame.locator("[data-s]").count();
  await page.getByRole("tab", { name: "Add" }).click();
  const stage = (await page.locator("iframe").boundingBox())!;
  await page.getByRole("button", { name: /^Questions/ }).hover(); await page.mouse.down();
  await page.mouse.move(stage.x + 200, stage.y + 200, { steps: 5 });
  await expect(page.locator(".catch")).toBeVisible();
  await page.mouse.move(stage.x + 300, stage.y + 90, { steps: 5 }); await page.mouse.up();
  await expect(frame.locator("[data-s]")).toHaveCount(count + 1);
  await expect(frame.locator("[data-s]").first()).toHaveClass(/faq/);
  // Drag it down by its handle inside the page.
  const grip = frame.locator('[data-act="drag"]'); const box = (await grip.boundingBox())!; const f = (await page.locator("iframe").boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 10); await page.mouse.down(); await page.mouse.move(f.x + 300, f.y + f.height * 0.55, { steps: 6 }); await page.mouse.move(f.x + 300, f.y + f.height - 20, { steps: 6 });
  await page.waitForTimeout(700); // Holding still at the edge keeps the page scrolling.
  await page.mouse.up();
  await expect(frame.locator("[data-s]").first()).toHaveClass(/hero/);
  await page.getByRole("tab", { name: "Design" }).click();
  await page.getByRole("button", { name: "Garden" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Saved" })).toBeVisible();
  await page.screenshot(shot("editor"));

  await page.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Published. Your changes are live.")).toBeVisible();
  const editorUrl = page.url();
  await page.getByRole("link", { name: "Manage" }).click();
  const visit = await page.getByRole("link", { name: "Visit" }).getAttribute("href");
  const live = await context.newPage();
  await live.goto(visit!);
  await expect(live.locator("h1")).toHaveText("Bread worth waking up for");
  expect(await live.evaluate(async () => [(await fetch("/login")).status, (await fetch("/api/me")).status])).toEqual([404, 404]); // The dashboard is not reachable here.
  await live.getByLabel("Your name").fill("Ravi Kumar");
  await live.getByLabel(/^Phone/).fill("+919876543210");
  await live.getByLabel("Message").fill("How much is a cake for 20 people this Friday?");
  await live.getByRole("button", { name: "Send enquiry" }).click();
  await expect(live.getByText("Thank you. Your message has been sent.")).toBeVisible();
  await live.screenshot({ ...shot("published"), fullPage: true });
  await live.setViewportSize({ width: 390, height: 844 }); await live.goto(visit!); await live.screenshot(shot("published-phone"));
  expect(await live.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await live.close();

  const ws = editorUrl.split("/sites")[0];
  await page.goto(`${ws}/leads`);
  await page.locator(".lead", { hasText: "Ravi Kumar" }).dragTo(page.locator(".lane").nth(1));
  await expect(page.locator(".lane").nth(1).getByText("Ravi Kumar")).toBeVisible();
  await page.locator(".lead", { hasText: "Ravi Kumar" }).click();
  await expect(page.getByText("Moved from New to Contacted")).toBeVisible();

  await page.goto(`${ws}/billing`);
  await page.getByRole("row", { name: /Starter/ }).getByRole("button", { name: "Buy" }).click();
  await page.getByRole("button", { name: "Complete test payment" }).click();
  await expect(page.getByText("Credits added")).toBeVisible();
  await expect(page.locator(".figures dd").first()).toHaveText("550");

  for (const p of ["", "/sites", "/whatsapp", "/seo", "/ads", "/studio", "/team", "/settings"]) { await page.goto(ws + p); await expect(page.locator("h1")).toBeVisible(); await expect(page.locator(".note.bad")).toHaveCount(0); }
  expect(errors).toEqual([]);
});
