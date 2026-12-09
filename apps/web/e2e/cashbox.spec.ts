import { expect, test, type Page } from "@playwright/test";

/** Signs up a new owner and finishes onboarding through the API, landing in the app. */
async function newOwner(page: Page) {
  const id = Date.now().toString(36);
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Cash Owner");
  await page.getByLabel("Business name").fill(`Cash Bay ${id}`);
  await page.getByLabel("Email").fill(`cash-${id}@example.test`);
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

test("open the drawer, move cash, reverse an entry and close the day with a manager PIN", async ({
  page,
}) => {
  await newOwner(page);

  // The owner sets an approval PIN on the Closed days tab.
  await page.goto("/cashbox/closed");
  await expect(page.getByText("No days closed yet.")).toBeVisible();
  await page.getByRole("button", { name: "My approval PIN" }).click();
  await page.getByRole("dialog").getByLabel("Manager PIN").fill("1357");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("PIN saved.")).toBeVisible();

  // First visit: create the drawers, then open with a float.
  await page.getByRole("link", { name: "Today" }).click();
  await page.getByRole("button", { name: "Set up cashboxes" }).click();
  await page.getByRole("button", { name: "Open cashbox" }).click();
  await page.getByRole("dialog").getByLabel("Opening float (৳)").fill("5000");
  await page.getByRole("dialog").getByRole("button", { name: "Open cashbox" }).click();
  await expect(page.getByText(/opened by Cash Owner with ৳5,000/)).toBeVisible();
  await expect(page.getByTestId("expected")).toHaveText("৳5,000");

  // Cash in and cash out by category.
  await page.getByRole("button", { name: "Cash in" }).click();
  let dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount (৳)").fill("2500");
  await dialog.getByLabel("Category").selectOption({ label: "Other services" });
  await dialog.getByLabel("Note").fill("Airport pickup");
  await dialog.getByRole("button", { name: "Cash in" }).click();
  await expect(page.getByTestId("expected")).toHaveText("৳7,500");

  await page.getByRole("button", { name: "Cash out" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount (৳)").fill("850");
  await dialog.getByLabel("Category").selectOption({ label: "Petty cash expense" });
  await dialog.getByRole("button", { name: "Cash out" }).click();
  await expect(page.getByTestId("expected")).toHaveText("৳6,650");
  await expect(page.getByText("Where cash went")).toBeVisible();
  await expect(page.getByText("2 entries · entries can't be edited, only reversed")).toBeVisible();

  // Paying out more than the drawer holds is refused.
  await page.getByRole("button", { name: "Cash out" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Amount (৳)").fill("9000");
  await dialog.getByRole("button", { name: "Cash out" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("There is not that much cash in the drawer.");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  // Entries are reversed, not edited.
  await page
    .getByRole("row", { name: /Petty cash expense/ })
    .getByRole("button", { name: "Reverse" })
    .click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("Why is it reversed?").fill("Paid from the owner's pocket");
  await dialog.getByRole("button", { name: "Reverse" }).click();
  await expect(page.getByTestId("expected")).toHaveText("৳7,500");
  await expect(page.getByText("Reversed", { exact: true })).toBeVisible();

  // Close: ৳5,000 counted against ৳7,500 expected needs a manager PIN and a note.
  await page.getByRole("button", { name: "Close day" }).click();
  dialog = page.getByRole("dialog");
  await dialog.getByLabel("৳1000").fill("5");
  await expect(dialog.getByTestId("counted")).toHaveText("৳5,000");
  await expect(dialog.getByTestId("variance")).toHaveText("−৳2,500");
  await expect(dialog.getByText(/more than the property limit of ৳500/)).toBeVisible();
  await dialog.getByLabel("Approving manager").selectOption({ label: "Cash Owner" });
  await dialog.getByLabel("Manager PIN").fill("0000");
  await dialog.getByLabel("Note").fill("Float counted short at handover");
  await dialog.getByRole("button", { name: "Close day" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("Wrong PIN.");
  await dialog.getByLabel("Manager PIN").fill("1357");
  await dialog.getByRole("button", { name: "Close day" }).click();
  await expect(page.getByText(/Day closed\. Counted ৳5,000, variance −৳2,500\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Open cashbox" })).toBeVisible();

  // Closed days shows counted vs expected, the variance and the approver.
  await page.getByRole("link", { name: "Closed days" }).click();
  const row = page.getByRole("row", { name: /Front desk/ });
  await expect(row.getByText("৳7,500")).toBeVisible();
  await expect(row.getByText("−৳2,500")).toBeVisible();
  await expect(row.getByText("Approved by Cash Owner")).toBeVisible();

  // Movements keeps every entry, with filters.
  await page.getByRole("link", { name: "Movements" }).click();
  await expect(page.getByText("3 entries")).toBeVisible();
  await page.getByLabel("Direction").selectOption({ label: "Out" });
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/direction=out/);
  await expect(page.getByText("1 entries")).toBeVisible();
});
