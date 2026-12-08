import { expect, test, type Page } from "@playwright/test";

/** Signs up a new owner, finishes onboarding and adds one room through the API. */
async function newHotel(page: Page) {
  const id = Date.now().toString(36);
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Clean Owner");
  await page.getByLabel("Business name").fill(`Clean Bay ${id}`);
  await page.getByLabel("Email").fill(`clean-${id}@example.test`);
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
  await post("/rooms", { roomTypeId: type.id, number: "301", floor: 3 });
  await post("/rooms", { roomTypeId: type.id, number: "302", floor: 3 });
  return propertyId;
}

test("clean a room through a failed and a passed inspection, then block and fix another", async ({
  page,
}) => {
  await newHotel(page);
  await page.goto("/housekeeping/tasks");
  await expect(page.getByText("No tasks right now")).toBeVisible();
  await expect(page.getByText("Ready rooms")).toBeVisible();

  // Add a deep clean for 301.
  await page.getByRole("button", { name: "Add task" }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Room").selectOption({ label: "301 · Deluxe" });
  await dialog.getByLabel("Task").selectOption({ label: "Deep cleaning" });
  await dialog.getByRole("button", { name: "Add task" }).click();
  const card = page.getByTestId("task-301");
  await expect(card.getByText("Pending")).toBeVisible();
  await expect(card.getByText("0/6 done")).toBeVisible();

  // Start, tick the whole checklist and finish.
  await card.getByRole("button", { name: "Start cleaning" }).click();
  await expect(card.getByText("Cleaning", { exact: true })).toBeVisible();
  await card.getByRole("button", { name: "Checklist" }).click();
  dialog = page.getByRole("dialog");
  const boxes = dialog.getByTestId("checklist").getByRole("checkbox");
  await expect(boxes).toHaveCount(6);
  for (let i = 0; i < 6; i += 1) {
    await boxes.nth(i).click();
    await expect(boxes.nth(i)).toBeChecked();
  }
  await dialog.getByRole("button", { name: "Finish cleaning" }).click();
  await expect(card.getByText("Awaiting inspection")).toBeVisible();

  // Fail: back to cleaning with the note on the card.
  await card.getByRole("button", { name: "Inspect" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByRole("checkbox").first().click();
  await dialog.getByLabel("Note for the housekeeper").fill("Mattress not turned");
  await dialog.getByRole("button", { name: "Fail: back to cleaning" }).click();
  await expect(card.getByText("Redo: Mattress not turned")).toBeVisible();
  await expect(card.getByText("5/6 done")).toBeVisible();

  // Redo the item, finish, pass: the room is Ready.
  await card.getByRole("button", { name: "Checklist" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByTestId("checklist").getByRole("checkbox").first().click();
  await expect(dialog.getByTestId("checklist").getByRole("checkbox").first()).toBeChecked();
  await dialog.getByRole("button", { name: "Finish cleaning" }).click();
  await card.getByRole("button", { name: "Inspect" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Pass: room ready" }).click();
  await expect(card.getByText("Ready", { exact: true })).toBeVisible();

  // History lists it.
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByTestId("history").getByText("301")).toBeVisible();

  // Maintenance: block 302, then resolve it into a touch-up task.
  await page.goto("/housekeeping/maintenance");
  await page.getByRole("button", { name: "Report a problem" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Room").selectOption({ label: "302 · Deluxe" });
  await dialog.getByLabel("Problem").fill("Shower leaking");
  await dialog.getByLabel("Category").selectOption({ label: "Plumbing" });
  await dialog.getByLabel("Priority").selectOption({ label: "Urgent" });
  await dialog.getByText("Block the room").click();
  await dialog.getByRole("button", { name: "Report a problem" }).click();
  const row = page.getByTestId("ticket-MT-0001");
  await expect(row.getByText("Room out of order")).toBeVisible();
  await expect(row.getByText("Urgent")).toBeVisible();

  await row.getByRole("button", { name: "Resolve" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("What was done?").fill("New washer fitted");
  await dialog.getByRole("button", { name: "Resolve" }).click();
  await expect(page.getByText("No open tickets")).toBeVisible();

  await page.getByRole("link", { name: "Tasks" }).click();
  const touchUp = page.getByTestId("task-302");
  await expect(touchUp.getByText("Touch-up")).toBeVisible();
  await expect(touchUp.getByText("Pending")).toBeVisible();
});

test("checklists tab shows the default lists and saves an edit", async ({ page }) => {
  await newHotel(page);
  await page.goto("/housekeeping/checklists");
  const checkout = page.getByTestId("checklist-checkout");
  await expect(checkout.getByText("8 items")).toBeVisible();
  await checkout.getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Add item" }).click();
  await dialog.getByLabel("9", { exact: true }).fill("Leave a welcome note");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(checkout.getByText("9 items")).toBeVisible();
  await expect(checkout.getByText("Leave a welcome note")).toBeVisible();
});
