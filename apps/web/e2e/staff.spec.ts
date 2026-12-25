import { expect, test, type Page } from "@playwright/test";

/** Signs up a resort (the Ultra trial, so Full HR is in the plan) and adds two people without a login. */
async function newResort(page: Page) {
  const id = Date.now().toString(36);
  await page.goto("/sign-up");
  await page.getByLabel("Your name").fill("Team Owner");
  await page.getByLabel("Business name").fill(`Palm Reach ${id}`);
  await page.getByLabel("Email").fill(`team-${id}@example.test`);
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
      headers: { "idempotency-key": `e2e-hr-${id}-${n}` },
    });
    expect(res.ok(), `${method} ${path}: ${await res.text()}`).toBeTruthy();
    return res.json();
  };
  await send("patch", "/onboarding", { step: "type", type: "resort" });
  await send("post", "/onboarding/complete", {});
  await send("post", "/staff/people", {
    name: "Selim Hossain",
    designation: "Night guard",
    salary: { basis: "monthly", basePaisa: 1_800_000 },
    weeklyOff: [],
  });
  await send("post", "/staff/people", {
    name: "Mitu Akter",
    designation: "Laundry attendant",
    salary: { basis: "daily", basePaisa: 70_000 },
    weeklyOff: [],
  });
  // The owner's record defaults to Fridays off; clear it so the counts hold every day of the week.
  const { people } = await (await page.request.get(`${base}/staff/people`)).json();
  const owner = people.find((p: { name: string }) => p.name === "Team Owner");
  await send("patch", `/staff/people/${owner.id}`, { weeklyOff: [] });
  return { base };
}

test("mark today's attendance in Easy mode, then switch to Full HR and export payroll", async ({
  page,
}) => {
  const { base } = await newResort(page);
  await page.goto("/staff/attendance");

  // Easy is the default; the daily view shows the timezone and nobody marked yet.
  const mode = page.getByTestId("hr-mode");
  await expect(mode.getByRole("radio", { name: "Easy" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByTestId("tz-chip")).toContainText("Asia/Dhaka");
  const rows = page.getByTestId("attendance-row");
  await expect(rows).toHaveCount(3);
  await expect(page.getByText("3 not marked", { exact: true })).toBeVisible();

  // Mark one person absent from the row dialog.
  const mitu = rows.filter({ hasText: "Mitu Akter" });
  await mitu.getByRole("button", { name: "Mark" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Status").selectOption("absent");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(mitu.getByText("Absent")).toBeVisible();

  // Everyone else becomes present in one go.
  page.once("dialog", (d) => void d.accept());
  await page.getByTestId("mark-all").click();
  await expect(page.getByText("2 present", { exact: true })).toBeVisible();
  await expect(page.getByText("1 absent", { exact: true })).toBeVisible();
  await expect(page.getByText("0 not marked", { exact: true })).toBeVisible();

  // Corrections and history sub-tabs render.
  await page.getByRole("link", { name: "Corrections" }).click();
  await expect(page.getByText("No corrections here")).toBeVisible();
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByTestId("history-grid")).toBeVisible();

  // Payroll is Full HR only: locked in Easy, open after switching.
  await page.goto("/staff/payroll");
  await expect(page.getByText("This is part of Full HR")).toBeVisible();
  await page.getByRole("button", { name: "Switch to Full HR" }).click();
  await expect(page.getByTestId("hr-mode").getByRole("radio", { name: "Full HR" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(page.getByText("Selim Hossain")).toBeVisible();

  const { today } = await (await page.request.get(`${base}/staff/mode`)).json();
  const csv = await page.request.get(`${base}/staff/payroll/csv?month=${today.slice(0, 7)}`);
  expect(csv.ok()).toBeTruthy();
  expect(csv.headers()["content-type"]).toContain("text/csv");
  const body = await csv.text();
  expect(body).toContain("Selim Hossain");
  expect(body).toContain("Mitu Akter");
});
