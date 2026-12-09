import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const dhakaDate = (offsetDays = 0) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(Date.now() + offsetDays * 86_400_000));

const write = (request: APIRequestContext, method: "post" | "patch", path: string, data: unknown) =>
  request[method](`/api/v1${path}`, { data, headers: { "idempotency-key": randomUUID() } });

/** Owner signs up, finishes onboarding, adds Deluxe (৳5,000) rooms and a booking for tonight. */
async function hotelWithArrival(page: Page, guest: string) {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const request = page.context().request;
  const signUp = await request.post("/api/v1/signup", {
    data: {
      name: "Desk Owner",
      email: `desk-${id}@example.test`,
      password: "password123",
      businessName: `Desk Hotel ${id}`,
    },
  });
  expect(signUp.status()).toBe(201);
  const { propertyId } = (await signUp.json()) as { propertyId: string };
  const base = `/properties/${propertyId}`;
  expect(
    (await write(request, "patch", `${base}/onboarding`, { step: "type", type: "hotel" })).status(),
  ).toBe(200);
  expect((await write(request, "post", `${base}/onboarding/complete`, {})).ok()).toBeTruthy();
  const type = await write(request, "post", `${base}/room-types`, {
    code: "DLX",
    name: "Deluxe",
    baseRatePaisa: 500_000,
  });
  const typeId = ((await type.json()) as { id: string }).id;
  for (const number of ["101", "102"]) {
    expect(
      (
        await write(request, "post", `${base}/rooms`, { roomTypeId: typeId, number, floor: 1 })
      ).status(),
    ).toBe(201);
  }
  const booking = await write(request, "post", `${base}/bookings`, {
    guest: { fullName: guest, phone: "+8801711000000", email: "guest@example.test" },
    source: "phone",
    rooms: [{ roomTypeId: typeId, roomId: null, checkIn: dhakaDate(), checkOut: dhakaDate(1) }],
  });
  expect(booking.status()).toBe(201);
  const { id: bookingId } = (await booking.json()) as { id: string };
  return { propertyId, bookingId };
}

test("check-in, extras, reversal, bill to company, check-out and invoice", async ({ page }) => {
  const { bookingId } = await hotelWithArrival(page, "Nadia Chowdhury");
  await page.goto(`/bookings/${bookingId}`);

  const panel = page.getByTestId("check-in-panel");
  await panel.getByTestId("check-in-room").selectOption({ label: "101" });
  await panel.getByTestId("id-number").fill("EB0123456");
  // Before 14:00 in Dhaka the early fee shows; the owner may waive it.
  if (await panel.getByTestId("waive-early").isVisible())
    await panel.getByTestId("waive-early").click();
  // ৳5,000 + 10% service charge + 15% VAT on ৳5,500 = ৳6,325.
  await expect(panel.getByTestId("room-bill")).toHaveText("৳6,325");
  await panel.getByTestId("take-payment").click();
  await panel.getByTestId("checkin-pay-method").selectOption("bkash");
  await expect(panel.getByTestId("cash-closed")).toHaveCount(0);
  await panel.getByTestId("checkin-pay-amount").fill("1000");
  await panel.getByTestId("check-in-submit").click();

  await expect(page.getByTestId("booking-status")).toContainText("Checked in");
  const folio = page.getByTestId("folio");
  await expect(folio.getByTestId("folio-total")).toHaveText("৳6,325");
  await expect(folio.getByTestId("folio-paid")).toHaveText("৳1,000");
  await expect(folio.getByTestId("folio-balance")).toHaveText("৳5,325");

  // An extra: ৳300 → ৳379.50 with tax; then a manager reverses it.
  await folio.getByTestId("extra-desc").fill("Laundry");
  await folio.getByTestId("extra-amount").fill("300");
  await folio.getByTestId("extra-submit").click();
  await expect(folio.getByTestId("extras")).toHaveText("৳379.50");
  await expect(folio.getByTestId("folio-total")).toHaveText("৳6,705"); // 6 704.50 rounded to the taka
  await folio.getByTestId("reverse-line").last().click();
  await folio.getByTestId("reverse-reason").fill("Not used");
  await folio.getByTestId("reverse-submit").click();
  await expect(folio.getByTestId("extras")).toHaveText("৳0");

  // Check-out is blocked while a balance is due, unless billed to a company.
  const out = page.getByTestId("check-out-panel");
  await expect(out.getByTestId("check-out-blocked")).toContainText("৳5,325");
  await expect(out.getByTestId("check-out-submit")).toBeDisabled();
  await out.getByTestId("bill-to-company").click();
  await out.getByTestId("company-name").fill("Meghna Shipping Ltd");
  await out.getByTestId("check-out-submit").click();
  await expect(page.getByTestId("booking-status")).toContainText("Checked out");

  const invoicePage = await page.context().newPage();
  await invoicePage.goto(`/print/invoice/${bookingId}`);
  await expect(invoicePage.getByTestId("invoice-title")).toHaveText("Tax invoice");
  await expect(invoicePage.getByTestId("invoice-number")).toHaveText(/^INV-\d{6}$/);
  await expect(invoicePage.getByTestId("invoice-sc")).toHaveText("৳500.00");
  await expect(invoicePage.getByTestId("invoice-vat")).toHaveText("৳825.00");
  await expect(invoicePage.getByTestId("invoice-total")).toHaveText("৳6,325.00");
  await expect(invoicePage.getByTestId("invoice")).toContainText("Meghna Shipping Ltd");
  await invoicePage.close();
});

test("payments page: cash needs an open cashbox, filters, refund and receipt", async ({ page }) => {
  const { bookingId } = await hotelWithArrival(page, "Arif Mahmud");
  await page.goto("/payments/all");
  await expect(page.getByTestId("cashbox-state")).toContainText("Cashbox closed");

  // Check in with cash: refused while the drawer is closed.
  await page.goto(`/bookings/${bookingId}`);
  const panel = page.getByTestId("check-in-panel");
  await panel.getByTestId("check-in-room").selectOption({ label: "102" });
  await panel.getByTestId("id-number").fill("1987000111222");
  if (await panel.getByTestId("waive-early").isVisible())
    await panel.getByTestId("waive-early").click();
  await panel.getByTestId("take-payment").click();
  await expect(panel.getByTestId("cash-closed")).toBeVisible();
  await panel.getByTestId("checkin-pay-amount").fill("2000");
  await panel.getByTestId("check-in-submit").click();
  await expect(panel.getByTestId("check-in-error")).toContainText("cashbox");

  await page.goto("/payments/all");
  await page.getByTestId("open-cashbox").click();
  await expect(page.getByTestId("cashbox-state")).toContainText("Cashbox open");

  await page.goto(`/bookings/${bookingId}`);
  await panel.getByTestId("check-in-room").selectOption({ label: "102" });
  await panel.getByTestId("id-number").fill("1987000111222");
  if (await panel.getByTestId("waive-early").isVisible())
    await panel.getByTestId("waive-early").click();
  await panel.getByTestId("take-payment").click();
  await panel.getByTestId("checkin-pay-amount").fill("2000");
  await panel.getByTestId("check-in-submit").click();
  await expect(page.getByTestId("booking-status")).toContainText("Checked in");

  // Refund ৳500 of it from the booking page.
  await page.getByTestId("refund-open").first().click();
  await page.getByTestId("refund-amount").fill("500");
  await page.getByTestId("refund-reason").fill("Overcharged");
  await page.getByTestId("refund-submit").click();
  await expect(page.getByTestId("payments")).toContainText("-৳500");

  await page.goto("/payments/all?method=cash");
  await expect(page.getByTestId("payment-row")).toHaveCount(2);
  await page.goto("/payments/refunds");
  await expect(page.getByTestId("payment-row")).toHaveCount(1);
  await expect(page.getByTestId("payment-row")).toContainText("Overcharged");
  await page.goto("/payments/due");
  await expect(page.getByTestId("due-row")).toContainText("Arif Mahmud");

  await page.goto("/payments/all?q=Arif");
  const receiptHref = await page
    .getByTestId("payment-row")
    .last()
    .getByRole("link")
    .first()
    .getAttribute("href");
  await page.goto(receiptHref!);
  await expect(page.getByTestId("receipt-number")).toHaveText(/^RC-\d{6}$/);
  await expect(page.getByTestId("receipt-amount")).toHaveText("৳2,000.00");
});
