import { expect, test, type Page } from "@playwright/test";

/** Signs up a hotel (Business plan: inventory, expenses, finance, services and meals). */
async function newHotel(page: Page) {
  const id = Date.now().toString(36);
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Store Owner");
  await page.getByLabel("Business name").fill(`Store Bay ${id}`);
  await page.getByLabel("Email").fill(`store-${id}@example.test`);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding\//);
  const me = await (await page.request.get("/api/v1/me")).json();
  const propertyId: string = me.current.properties[0].id;
  let n = 0;
  const send = async (method: "post" | "patch", path: string, data: unknown) => {
    n += 1;
    const res = await page.request[method](`/api/v1/properties/${propertyId}${path}`, {
      data,
      headers: { "idempotency-key": `e2e-ops-${id}-${n}` },
    });
    expect(res.ok()).toBeTruthy();
    return res.json();
  };
  await send("patch", "/onboarding", { step: "type", type: "hotel" });
  await send("post", "/onboarding/complete", {});
  return propertyId;
}

test("store: supplier, item, issue to the kitchen, purchase order received", async ({ page }) => {
  await newHotel(page);

  await page.goto("/inventory/suppliers");
  await page.getByRole("button", { name: "Add supplier" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Karim Traders");
  await page.getByLabel("Phone").fill("01812000101");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: "Karim Traders" })).toBeVisible();

  await page.goto("/inventory/items");
  await page.getByRole("button", { name: "Add item" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Soybean oil");
  await page.getByLabel("Unit", { exact: true }).selectOption("litre");
  await page.getByLabel("Reorder level").fill("10");
  await page.getByLabel("On hand today").fill("12");
  await page.getByLabel("Unit cost (৳)").fill("185");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: /12 litre/ })).toBeVisible();

  // Issue 4 litres to the kitchen: 8 left, below the reorder level of 10.
  await page.getByRole("button", { name: "Issue stock" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Item").selectOption({ label: "Soybean oil (12 litre)" });
  await dialog.getByLabel("litre").fill("4");
  await dialog.getByRole("button", { name: "Issue stock" }).click();
  await expect(page.getByRole("cell", { name: /8 litre/ })).toContainText("Low");

  await page.goto("/inventory/movements");
  await expect(page.getByRole("table").getByText("Kitchen")).toBeVisible();
  await expect(page.getByText("-4 litre")).toBeVisible();

  // Order 20 litres and receive them.
  await page.goto("/inventory/purchases");
  await page.getByRole("button", { name: "New purchase order" }).click();
  const po = page.getByRole("dialog");
  await po.getByLabel("Supplier").selectOption({ label: "Karim Traders" });
  await po.getByLabel("Item").selectOption({ label: "Soybean oil" });
  await po.getByLabel("litre").fill("20");
  await po.getByLabel("Unit cost (৳)").fill("180");
  await po.getByRole("button", { name: "Place order" }).click();
  await page.getByRole("button", { name: "PO-0001" }).click();
  await page.getByRole("button", { name: "Receive goods" }).click();
  await page
    .getByRole("dialog", { name: /Receive PO-0001/ })
    .getByRole("button", { name: "Receive goods" })
    .click();
  await page.keyboard.press("Escape");

  await page.goto("/inventory/items");
  await expect(page.getByRole("cell", { name: /28 litre/ })).toBeVisible();
});

test("expenses from the bank, the price list, meal plans and the P&L", async ({ page }) => {
  await newHotel(page);

  await page.goto("/expenses");
  await expect(page).toHaveURL(/\/expenses\/expenses/);
  await page.getByRole("button", { name: "Add expense" }).click();
  const add = page.getByRole("dialog");
  await add.getByLabel("Category").selectOption({ label: "Electricity, gas & water" });
  await add.getByLabel("Amount (৳)").fill("4850");
  await add.getByLabel("Description").fill("Electricity bill");
  await add.getByLabel("Bank reference").fill("BEFTN 1");
  await add.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Electricity bill")).toBeVisible();
  await expect(page.getByText("৳4,850").first()).toBeVisible();

  await page.goto("/services/services");
  await page.getByRole("button", { name: "Add service" }).click();
  await page.getByLabel("Name", { exact: true }).fill("Airport pick-up");
  await page.getByLabel("Kind").selectOption("transport");
  await page.getByLabel("Price (৳)").fill("1500");
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("cell", { name: "Airport pick-up" })).toBeVisible();

  await page.goto("/meals/plans");
  await expect(page.getByRole("cell", { name: "CP", exact: true })).toBeVisible();
  await page.goto("/meals/today");
  await expect(page.getByTestId("meal-breakfast")).toContainText("0");

  await page.goto("/finance/pnl");
  await expect(page.getByTestId("pnl-table")).toContainText("Electricity, gas & water");
  await expect(page.getByTestId("pnl-table")).toContainText("৳4,850");
});
