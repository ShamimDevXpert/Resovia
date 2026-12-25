import { expect, test } from "@playwright/test";

test("home page: choices carry from property type to prices to the demo request", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Less chasing.More hosting.");

  const plan = (code: string) => page.locator(`[data-plan="${code}"]`);
  const request = page.getByLabel("Your request");

  // Hotel and 20 rooms by default.
  await expect(plan("business").getByText("Fits your property")).toBeVisible();
  await expect(plan("ultra").getByText("Fits your property")).toBeHidden();
  await expect(plan("business")).toContainText("৳1,500 /month");

  await page.getByRole("button", { name: "Resort", exact: true }).click();
  await expect(plan("ultra").getByText("Fits your property")).toBeVisible();
  await expect(page.getByLabel("Property type").and(page.locator("select"))).toHaveValue("resort");

  await page.getByRole("button", { name: "One more room" }).click();
  await page.getByRole("button", { name: /12 months/ }).click();
  await expect(plan("ultra")).toContainText("৳24,570 for 12 months (25% off)");
  await expect(request).toHaveValue(/Property type: Resort · Rooms: 21/);

  // Plan limits are the ones billing enforces: Starter stops at 30, Business bills at least 5.
  await page.getByLabel("Number of rooms").fill("40");
  await expect(plan("starter")).toContainText("Up to 30 rooms");
  await page.getByLabel("Number of rooms").fill("1");
  await expect(plan("business")).toContainText("for 5 rooms, the smallest bill");

  await page.getByRole("button", { name: "Copy demo request" }).click();
  await expect(page.getByText(/^Copied/)).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Rooms: 1");

  await page.getByRole("button", { name: "The old way" }).click();
  await expect(page.getByRole("heading", { name: "The day, scattered" })).toBeVisible();

  await page.getByRole("banner").getByRole("link", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/sign-in/);
});

test("home page in Bangla on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("button", { name: "বাংলা" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("আতিথেয়তা বেশি");
  await expect(page.locator('[data-plan="business"]')).toContainText("৳১,৫০০");
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBe(0);
});

test("logo and favicon load without signing in", async ({ page, request }) => {
  await page.goto("/");
  const logo = page.getByRole("banner").getByRole("img", { name: "Resovia" });
  await expect(logo).toBeVisible();
  await expect
    .poll(() => logo.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  for (const icon of await page.locator('link[rel="icon"], link[rel="apple-touch-icon"]').all()) {
    const res = await request.get((await icon.getAttribute("href"))!);
    expect(res.headers()["content-type"]).toMatch(/^image\//);
  }
  await expect(page.locator('link[rel="icon"]')).not.toHaveCount(0);
  await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveCount(1);
});
