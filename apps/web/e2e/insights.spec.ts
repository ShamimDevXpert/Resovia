import { expect, test, type Page } from "@playwright/test";

/** Signs up a new owner, finishes onboarding and adds two rooms through the API. */
async function newHotel(page: Page) {
  const id = Date.now().toString(36);
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Report Owner");
  await page.getByLabel("Business name").fill(`Report Bay ${id}`);
  await page.getByLabel("Email").fill(`report-${id}@example.test`);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding\//);
  const me = await (await page.request.get("/api/v1/me")).json();
  const propertyId: string = me.current.properties[0].id;
  const base = `/api/v1/properties/${propertyId}`;
  let n = 0;
  const post = async (path: string, data: unknown) => {
    n += 1;
    const res = await page.request.post(`${base}${path}`, {
      data,
      headers: { "idempotency-key": `e2e-${id}-${n}` },
    });
    expect(res.ok()).toBeTruthy();
    return res.json();
  };
  await post("/onboarding/complete", {});
  const type = await post("/room-types", { code: "DLX", name: "Deluxe", baseRatePaisa: 500_000 });
  await post("/rooms", { roomTypeId: type.id, number: "401", floor: 4 });
  await post("/rooms", { roomTypeId: type.id, number: "402", floor: 4 });
  return propertyId;
}

test("dashboard, reports with CSV and print, and a night audit run by hand", async ({ page }) => {
  await newHotel(page);

  // Dashboard: greeting, priorities, cards, arrivals and the booking summary.
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/dashboard\/today/);
  await expect(
    page.getByRole("heading", { name: /^Good (morning|afternoon|evening), Report$/ }),
  ).toBeVisible();
  await expect(page.getByTestId("priorities")).toBeVisible();
  await expect(page.getByText("Occupancy tonight")).toBeVisible();
  await expect(page.getByText("0 of 2 rooms sold")).toBeVisible();
  await expect(page.getByTestId("arriving-today")).toContainText("No arrivals today.");
  await expect(page.getByTestId("booking-summary")).toBeVisible();
  await page.getByRole("link", { name: "This week" }).click();
  await expect(page.getByTestId("dashboard-week").locator("tbody tr")).toHaveCount(7);

  // Reports: occupancy for the last 7 days, then CSV and the print page.
  await page.goto("/reports");
  await expect(page).toHaveURL(/\/reports\/occupancy/);
  await expect(page.getByTestId("occupancy-days").locator("tbody tr")).toHaveCount(7);
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByTestId("export-csv").click(),
  ]);
  expect(download.suggestedFilename()).toMatch(
    /^resovia-occupancy-\d{4}-\d{2}-\d{2}-to-\d{4}-\d{2}-\d{2}\.csv$/,
  );
  await page.getByRole("link", { name: "Today", exact: true }).click();
  await expect(page.getByTestId("occupancy-days").locator("tbody tr")).toHaveCount(1);
  const printHref = await page.getByTestId("export-pdf").getAttribute("href");
  await page.goto(printHref!);
  await expect(page.getByTestId("report-print")).toContainText("Occupancy");
  await expect(page.getByTestId("print")).toBeVisible();

  for (const tab of ["Revenue", "Payments", "Cashbox"]) {
    await page.goto("/reports/occupancy");
    await page
      .getByRole("navigation", { name: "Sections" })
      .getByRole("link", { name: tab, exact: true })
      .click();
    await expect(page).toHaveURL(new RegExp(`/reports/${tab.toLowerCase()}`));
    await expect(page.getByTestId("report-range")).toBeVisible();
  }
  // Starter has no restaurant: the item report is locked, not broken.
  await page.goto("/reports/restaurant");
  await expect(page.getByText("Not in your plan")).toBeVisible();

  // Night audit: move the run time to midnight so yesterday can close now, then run it.
  await page.goto("/reports/night-audit");
  await expect(page.getByText("No night audit has run yet.")).toBeVisible();
  await page.getByTestId("audit-time").fill("00:00");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByTestId("audit-message")).toHaveText("Saved.");
  await page.getByTestId("run-audit").click();
  await expect(page.getByTestId("audit-message")).toContainText("is done.");
  await expect(page.getByTestId("audit-runs").locator("tbody tr")).toHaveCount(1);
  await expect(page.getByTestId("audit-runs")).toContainText("Completed");
  await expect(page.getByTestId("run-audit")).toBeDisabled();

  // Bangla.
  await page.getByTestId("locale-switch").click();
  await page.getByRole("menuitemradio", { name: "বাংলা" }).click();
  await expect(page.getByRole("heading", { name: "রিপোর্ট" })).toBeVisible();
  await page.goto("/dashboard/today");
  await expect(page.getByText("আজকের অগ্রাধিকার")).toBeVisible();
});
