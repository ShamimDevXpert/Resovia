import { expect, test } from "@playwright/test";

test("sign up → onboarding → dashboard", async ({ page }) => {
  const id = Date.now().toString(36);
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Smoke Owner");
  await page.getByLabel("Business name").fill(`Smoke Bay ${id}`);
  await page.getByLabel("Email").fill(`smoke-${id}@example.test`);
  await page.getByLabel("Password").fill("password123");
  await page.getByRole("button", { name: "Create account" }).click();

  // Step 1: property type suggests a plan.
  await expect(page).toHaveURL(/\/onboarding\/type/);
  await page.getByRole("radio", { name: /Resort/ }).click();
  await expect(page.getByTestId("suggested-plan")).toHaveText(/Ultra/);
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 2: details.
  await expect(page).toHaveURL(/\/onboarding\/details/);
  await page.getByLabel("Property name").fill(`Smoke Bay Resort ${id}`);
  await page.getByLabel("City").fill("Cox's Bazar");
  await page.getByLabel("Number of rooms").fill("18");
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 3: timezone, currency, VAT, service charge (defaults 15% / 10%).
  await expect(page).toHaveURL(/\/onboarding\/settings/);
  await expect(page.getByLabel("VAT %")).toHaveValue("15");
  await expect(page.getByLabel("Service charge %")).toHaveValue("10");
  await page.getByRole("button", { name: "Continue" }).click();

  // Step 4: invite one staff member, then finish.
  await expect(page).toHaveURL(/\/onboarding\/invite/);
  await page.getByLabel("Phone or email").fill("01812345678");
  await page.getByLabel("Role").selectOption("housekeeping");
  await page.getByRole("button", { name: "Send invite" }).click();
  await expect(page.getByText("Invited")).toBeVisible();
  await page.getByRole("button", { name: "Go to dashboard" }).click();

  // Dashboard inside the app shell.
  await expect(page).toHaveURL(/\/dashboard\/today/);
  await expect(
    page.getByRole("heading", { name: /^Good (morning|afternoon|evening), / }),
  ).toBeVisible();
  await expect(page.getByTestId("priorities")).toBeVisible();
  await expect(page.getByTestId("property-switcher")).toContainText(`Smoke Bay Resort ${id}`);
  const nav = page.getByRole("navigation", { name: "Modules" }).first();
  await expect(nav.getByRole("link", { name: "Bookings" })).toBeVisible();
  // Ultra (suggested for resorts) unlocks AI: no lock badge.
  await expect(nav.getByRole("link", { name: "Resovia AI" })).not.toHaveAttribute(
    "data-locked",
    "true",
  );

  // Every module route exists: open one from the sidebar.
  await nav.getByRole("link", { name: "Housekeeping" }).click();
  await expect(page).toHaveURL(/\/housekeeping\/tasks/);
  await expect(page.getByRole("link", { name: "Maintenance" })).toBeVisible();

  // Language switch to Bangla.
  await page.getByTestId("locale-switch").click();
  await page.getByRole("menuitemradio", { name: "বাংলা" }).click();
  await expect(page.getByRole("heading", { name: "হাউসকিপিং" })).toBeVisible();
});
