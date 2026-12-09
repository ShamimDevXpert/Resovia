import { expect, test, type Page } from "@playwright/test";

/**
 * Signs up a restaurant (the POS plan, no hotel modules) and sets up a small
 * menu and two tables through the API.
 */
async function newRestaurant(page: Page) {
  const id = Date.now().toString(36);
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Cafe Owner");
  await page.getByLabel("Business name").fill(`Spice Lane ${id}`);
  await page.getByLabel("Email").fill(`spice-${id}@example.test`);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Create account" }).click();
  await expect(page).toHaveURL(/\/onboarding\//);
  const me = await (await page.request.get("/api/v1/me")).json();
  const propertyId: string = me.current.properties[0].id;
  const base = `/api/v1/properties/${propertyId}`;
  let n = 0;
  const send = async (method: "post" | "patch", path: string, data: unknown) => {
    n += 1;
    const res = await page.request[method](`${base}${path}`, {
      data,
      headers: { "idempotency-key": `e2e-rb-${id}-${n}` },
    });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  await send("patch", "/onboarding", { step: "type", type: "restaurant" });
  await send("post", "/onboarding/complete", {});
  const [outlet] = await (await page.request.get(`${base}/restaurant/outlets`)).json();
  const mains = await send("post", `/restaurant/outlets/${outlet.id}/categories`, {
    name: "Mains",
    nameBn: "প্রধান খাবার",
  });
  await send("post", "/restaurant/menu-items", {
    categoryId: mains.id,
    name: "Chicken biryani",
    nameBn: "চিকেন বিরিয়ানি",
    pricePaisa: 32_000,
    modifiers: [{ name: "Extra egg", priceDeltaPaisa: 3_000 }],
  });
  await send("post", "/restaurant/menu-items", {
    categoryId: mains.id,
    name: "Lemon soda",
    pricePaisa: 8_000,
    station: "bar",
  });
  await send("post", `/restaurant/outlets/${outlet.id}/tables`, { name: "T1", seats: 2 });
  await send("post", `/restaurant/outlets/${outlet.id}/tables`, { name: "T2", seats: 4 });
  const tables = await (
    await page.request.get(`${base}/restaurant/outlets/${outlet.id}/tables`)
  ).json();
  return { propertyId, tables: tables as { name: string; qrToken: string }[] };
}

test("a standalone restaurant takes a dine-in order from table to paid", async ({ page }) => {
  await newRestaurant(page);
  await page.goto("/restaurant/pos");

  // The POS plan shows Restaurant & Bar and none of the hotel modules.
  const sidebar = page.getByRole("navigation", { name: "Modules" });
  await expect(sidebar.getByRole("link", { name: "Restaurant & Bar" })).toBeVisible();
  await expect(sidebar.getByRole("link", { name: "Bookings" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "New room service" })).toHaveCount(0);

  // Pick T1, add two dishes from the menu (one with an add-on) and send them.
  await page.getByTestId("table-T1").click();
  await page.getByRole("tab", { name: "Menu" }).click();
  await page.getByRole("button", { name: /Chicken biryani/ }).click();
  const addOns = page.getByRole("dialog");
  await addOns.getByLabel("Extra egg").check();
  await addOns.getByRole("button", { name: "Add" }).click();
  await page.getByRole("button", { name: /Lemon soda/ }).click();
  const panel = page.getByTestId("order-panel");
  await expect(panel.getByTestId("cart").getByRole("listitem")).toHaveCount(2);
  // ৳350 + ৳80 = ৳430, +10% service charge = ৳473, +15% VAT = ৳543.95
  await expect(panel.getByTestId("order-total")).toContainText("৳543.95");
  await panel.getByRole("button", { name: "Send to kitchen" }).click();
  await expect(page.getByText(/Order RB-0001 sent to the kitchen/)).toBeVisible();
  await expect(panel.getByRole("heading", { name: "T1 · RB-0001" })).toBeVisible();

  // The kitchen starts, finishes and hands over both items.
  await page.goto("/restaurant/kitchen");
  const queued = page.getByTestId("kds-queued");
  await expect(queued.getByText("Chicken biryani")).toBeVisible();
  await queued.getByRole("button", { name: "Bump Chicken biryani" }).click();
  await queued.getByRole("button", { name: "Bump Lemon soda" }).click();
  const preparing = page.getByTestId("kds-preparing");
  await preparing.getByRole("button", { name: "Bump Chicken biryani" }).click();
  await preparing.getByRole("button", { name: "Bump Lemon soda" }).click();
  await expect(page.getByTestId("kds-ready").getByText("Lemon soda")).toBeVisible();

  // Bar-only view shows just the drink.
  await page
    .getByRole("navigation", { name: "Station" })
    .getByRole("link", { name: "Bar" })
    .click();
  await expect(page.getByTestId("kds-ready").getByText("Lemon soda")).toBeVisible();
  await expect(page.getByText("Chicken biryani")).toHaveCount(0);

  // Back on the floor: serve, then take payment by card (rounded to ৳544).
  await page.goto("/restaurant/pos");
  await page.getByTestId("table-T1").click();
  await panel.getByRole("button", { name: "Serve 2 ready" }).click();
  await expect(page.getByTestId("table-T1").getByText("Served")).toBeVisible();
  await panel.getByRole("button", { name: "Take payment" }).click();
  const settle = page.getByRole("dialog");
  await settle.getByRole("radio", { name: "Card" }).click();
  await settle.getByRole("button", { name: "Take ৳544" }).click();
  await expect(page.getByText("RB-0001 paid.")).toBeVisible();
  await expect(page.getByTestId("table-T1").getByText("Free")).toBeVisible();

  // It shows on the Orders tab and in today's sales.
  await page.goto("/restaurant/orders?status=settled");
  await expect(page.getByRole("cell", { name: "RB-0001" })).toBeVisible();
  await page.goto("/restaurant/overview");
  await expect(page.getByText("৳544").first()).toBeVisible();
});

test("a guest orders from the table QR and a waiter accepts it", async ({ page, browser }) => {
  const { tables } = await newRestaurant(page);
  const t2 = tables.find((t) => t.name === "T2")!;

  // The guest's phone: no sign-in.
  const guest = await browser.newContext();
  const phone = await guest.newPage();
  await phone.goto(`/qr/${t2.qrToken}`);
  await expect(phone.getByText("Table T2")).toBeVisible();
  await phone.getByRole("button", { name: "Add Chicken biryani" }).click();
  await phone.getByRole("button", { name: "Add Chicken biryani" }).click();
  await phone.getByPlaceholder("Your name (optional)").fill("Nadia");
  await phone.getByRole("button", { name: /Send order/ }).click();
  await expect(phone.getByText("A waiter will confirm your order")).toBeVisible();
  await expect(phone.getByText("Waiting for a waiter")).toBeVisible();

  // Staff see T2 waiting for approval; the kitchen does not see it yet.
  await page.goto("/restaurant/kitchen");
  await expect(page.getByText("Chicken biryani")).toHaveCount(0);
  await page.goto("/restaurant/pos");
  const table = page.getByTestId("table-T2");
  await expect(table.getByText("Needs approval")).toBeVisible();
  await table.click();
  const panel = page.getByTestId("order-panel");
  await expect(panel.getByText(/ordered 1 item\(s\) from the table QR/)).toBeVisible();
  await panel.getByRole("button", { name: "Accept" }).click();
  await expect(table.getByText("Queued")).toBeVisible();

  await page.goto("/restaurant/kitchen");
  await expect(page.getByTestId("kds-queued").getByText("Chicken biryani")).toBeVisible();
  await phone.reload();
  await expect(phone.getByText("Queued")).toBeVisible();
  await guest.close();
});
