import { expect, test, type Page } from "@playwright/test";

/** Signs up a new owner and finishes onboarding through the API, landing in the app. */
async function newOwner(page: Page) {
  const id = Date.now().toString(36);
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Rooms Owner");
  await page.getByLabel("Business name").fill(`Rooms Bay ${id}`);
  await page.getByLabel("Email").fill(`rooms-${id}@example.test`);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding\//);
  const me = await (await page.request.get("/api/v1/me")).json();
  const propertyId: string = me.current.properties[0].id;
  const done = await page.request.post(`/api/v1/properties/${propertyId}/onboarding/complete`, {
    headers: { "idempotency-key": `e2e-${id}` },
  });
  expect(done.ok()).toBeTruthy();
  return propertyId;
}

test("room types, rooms, out of order and the rate calendar", async ({ page }) => {
  await newOwner(page);

  // Room type with amenities.
  await page.goto("/rooms/types");
  await expect(page.getByRole("heading", { name: "Rooms & Accommodation" })).toBeVisible();
  await page.getByRole("button", { name: "Add room type" }).click();
  const typeDialog = page.getByRole("dialog");
  await typeDialog.getByLabel("Code").fill("DLX");
  await typeDialog.getByLabel("Name").fill("Deluxe Sea View");
  await typeDialog.getByLabel("Base rate per night (৳)").fill("6500");
  await typeDialog.getByText("Wi-Fi").click();
  await typeDialog.getByText("Sea view").click();
  await typeDialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: /Deluxe Sea View/ })).toBeVisible();
  await expect(page.getByText("৳6,500")).toBeVisible();

  // A floor of rooms in one go.
  await page.getByRole("link", { name: "Rooms", exact: true }).click();
  await expect(page).toHaveURL(/\/rooms\/rooms/);
  await page.getByRole("button", { name: "Add a range" }).click();
  const rangeDialog = page.getByRole("dialog");
  await rangeDialog.getByLabel("First number").fill("301");
  await rangeDialog.getByLabel("Last number").fill("304");
  await rangeDialog.getByLabel("Floor").fill("3");
  await rangeDialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: "304" })).toBeVisible();

  // Put 302 out of order from today: status follows.
  await page.goto("/rooms/out-of-order");
  await page.getByRole("button", { name: "Put a room out of order" }).click();
  const blockDialog = page.getByRole("dialog");
  await blockDialog.getByLabel("Room number").selectOption({ label: "302" });
  await blockDialog.getByLabel("Reason").selectOption({ label: "Renovation" });
  await blockDialog.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: /302/ })).toBeVisible();
  await page.goto("/rooms/rooms");
  const row302 = page.getByRole("row", { name: /302/ });
  await expect(row302.getByText("Out of order")).toBeVisible();

  // Rate calendar: 3 of 4 free today; close two nights by clicking cells.
  await page.goto("/rates/calendar");
  const grid = page.getByRole("table");
  const typeRow = grid.getByRole("row", { name: /Deluxe Sea View/ });
  const cells = typeRow.getByRole("button");
  await expect(cells.first()).toBeVisible();
  // The calendar opens on the property's month (Asia/Dhaka), with today's cell titled by date.
  const todayLabel = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Dhaka",
  }).format(new Date());
  await expect(typeRow.locator(`button[title^="${todayLabel} "]`)).toContainText("3/4");

  const lastIndex = (await cells.count()) - 1;
  await cells.nth(lastIndex - 1).click();
  await cells.nth(lastIndex).click();
  await page.getByRole("radio", { name: "Close" }).check({ force: true });
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("Updated 2 nights.")).toBeVisible();
  await expect(cells.nth(lastIndex)).toContainText("Closed");
  await expect(cells.nth(lastIndex - 1)).toContainText("Closed");
  await expect(cells.nth(lastIndex - 2)).not.toContainText("Closed");
});

test("discount with a promo code, tested on the promo screen", async ({ page }) => {
  const propertyId = await newOwner(page);
  await page.request.post(`/api/v1/properties/${propertyId}/room-types`, {
    data: { code: "STD", name: "Standard", baseRatePaisa: 400_000 },
    headers: { "idempotency-key": `e2e-type-${Date.now()}` },
  });

  await page.goto("/rates/discounts");
  await page.getByRole("button", { name: "Add discount" }).click();
  const d = page.getByRole("dialog");
  await d.getByLabel("Name").fill("Eid special");
  await d.getByLabel("Percent off").fill("20");
  await d.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: "Eid special" })).toBeVisible();

  await page.getByRole("link", { name: "Promo codes" }).click();
  await page.getByRole("button", { name: "Add promo code" }).click();
  const c = page.getByRole("dialog");
  await c.getByLabel("Code").fill("eid2027");
  await c.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: /EID2027/ })).toBeVisible();

  const tester = page.locator("form").filter({ hasText: "Test a code" });
  await tester.getByLabel("Code").fill("Eid2027");
  await tester.getByLabel("Check-out").fill("2027-12-31");
  await tester.getByLabel("Check-in").fill("2027-12-29");
  await tester.getByLabel("Price per night (৳)").fill("10000");
  await tester.getByRole("button", { name: "Test a code" }).click();
  await expect(page.getByRole("status")).toHaveText("Takes ৳2,000 off.");
});
