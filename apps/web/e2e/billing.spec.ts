import { expect, test, type Browser, type Page } from "@playwright/test";

/** Signs up a new hotel and finishes onboarding through the API. */
async function newHotel(page: Page) {
  const id = Date.now().toString(36);
  const name = `Bill Bay ${id}`;
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Bill Owner");
  await page.getByLabel("Business name").fill(name);
  await page.getByLabel("Email").fill(`bill-${id}@example.test`);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding\//);
  const me = await (await page.request.get("/api/v1/me")).json();
  const base = `/api/v1/properties/${me.current.properties[0].id as string}`;
  let n = 0;
  for (const [path, data] of [
    ["/onboarding", { step: "type", type: "hotel" }],
    ["/onboarding/complete", {}],
  ] as const) {
    n += 1;
    const method = path === "/onboarding" ? "patch" : "post";
    const res = await page.request[method](`${base}${path}`, {
      data,
      headers: { "idempotency-key": `e2e-bill-${id}-${n}` },
    });
    expect(res.ok(), `${path}: ${await res.text()}`).toBeTruthy();
  }
  return { name };
}

/** The demo platform admin in a browser of their own. */
async function adminPage(browser: Browser) {
  const context = await browser.newContext();
  const login = () =>
    context.request.post("/api/auth/sign-in/email", {
      data: { email: "admin@resovia.test", password: "resovia-demo-123" },
    });
  let res = await login();
  // Sign-in is rate limited per address; back off as the server asks.
  for (let attempt = 0; res.status() === 429 && attempt < 5; attempt++) {
    const wait = Number(res.headers()["x-retry-after"] ?? res.headers()["retry-after"] ?? 2);
    await new Promise((r) => setTimeout(r, Math.min(wait, 10) * 1000 + 200));
    res = await login();
  }
  expect(res.status()).toBe(200);
  return context.newPage();
}

test.describe.configure({ mode: "serial" });

test("public pricing page suggests a plan and totals the cost, in English and Bangla", async ({
  page,
}) => {
  await page.goto("/pricing");
  await expect(page.getByTestId("total-cost")).toBeVisible();
  await expect(page.locator('[data-plan="ultra"]')).toBeVisible();

  await page.getByRole("radio", { name: "Restaurant" }).click();
  await expect(page.locator('[data-plan="pos"]')).toContainText("Fits your property");

  await page.getByRole("radio", { name: "12 months" }).first().click();
  await expect(page.getByTestId("total-cost")).toContainText("৳");

  await page.getByRole("button", { name: "বাং" }).click();
  await expect(page.getByText("আপনার প্রপার্টি কোন ধরনের?")).toBeVisible();
  await page.getByRole("button", { name: "EN", exact: true }).click();
});

test("an owner on trial chooses a plan and pays the first bill", async ({ page }) => {
  await newHotel(page);
  await page.goto("/billing/plan");
  await expect(page.getByTestId("current-plan")).toBeVisible();

  const change = page.getByTestId("change-plan");
  await change.getByRole("radio", { name: /Business/ }).click();
  await change.getByTestId("units-input").fill("12");
  await expect(change.getByTestId("change-preview")).toContainText("৳");
  await change.getByRole("button", { name: /Choose plan|Confirm change/ }).click();

  const open = page.getByTestId("open-invoices");
  await expect(open).toContainText("RSV-");
  await open.getByTestId("pay-bkash").first().click();

  await expect(page).toHaveURL(/\/billing\/mock-pay/);
  await page.getByRole("button", { name: "Pay (test)" }).click();
  await expect(page).toHaveURL(/\/billing\/plan\?payment=succeeded/);
  await expect(page.getByText("Payment received. Thank you!")).toBeVisible();
  await expect(page.getByTestId("current-plan")).toContainText("Business");

  await page.goto("/billing/invoices");
  await expect(page.getByText("Paid").first()).toBeVisible();
});

test("a platform admin sees MRR, finds a business and opens a read-only support view", async ({
  browser,
  page,
}) => {
  const hotel = await newHotel(page);
  const admin = await adminPage(browser);

  await admin.goto("/admin/overview");
  await expect(admin.getByTestId("mrr")).toContainText("৳");

  await admin.goto("/admin/tenants");
  await admin.getByTestId("tenant-search").fill(hotel.name);
  await admin.getByTestId("tenant-link").first().click();
  await expect(admin.getByTestId("tenant-info")).toContainText(hotel.name);

  await admin
    .getByLabel("Reason (shown in the audit log)")
    .first()
    .fill("Owner asked for help with rates");
  await admin.getByTestId("impersonate-start").click();
  await expect(admin).toHaveURL(/\/dashboard/);
  await expect(admin.getByText(`Support view of ${hotel.name}, read-only`)).toBeVisible();

  // Writes are refused while impersonating.
  const write = await admin.request.post("/api/v1/billing/pending-change/cancel", {
    headers: { "idempotency-key": `e2e-imp-${Date.now()}` },
  });
  expect(write.status()).toBe(403);

  await admin.getByTestId("end-impersonation").click();
  await expect(admin).toHaveURL(/\/admin\/tenants\//);
  await expect(admin.getByTestId("support-sessions")).toContainText(
    "Owner asked for help with rates",
  );

  await admin.goto("/admin/audit");
  await expect(admin.getByTestId("platform-audit")).toContainText("impersonation");
  await admin.context().close();
});
