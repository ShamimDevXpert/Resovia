import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";

const dhakaDate = (offsetDays = 0) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(Date.now() + offsetDays * 86_400_000));

const write = (
  request: APIRequestContext,
  method: "post" | "patch" | "put",
  path: string,
  data: unknown,
) => request[method](`/api/v1${path}`, { data, headers: { "idempotency-key": randomUUID() } });

/** A Business-plan hotel in its own made-up town, one room type at ৳4,500, two rooms. */
async function openHotel(page: Page) {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const town = `Mktown ${id}`;
  const request = page.context().request;
  const signUp = await request.post("/api/v1/signup", {
    data: {
      name: "Owner M",
      email: `mkt-${id}@example.test`,
      password: "password123",
      businessName: `Dune Lodge ${id}`,
    },
  });
  expect(signUp.status()).toBe(201);
  const { propertyId } = (await signUp.json()) as { propertyId: string };
  const base = `/properties/${propertyId}`;
  for (const step of [
    { step: "type", type: "hotel" },
    { step: "details", name: `Dune Lodge ${id}`, city: town, roomCount: 2 },
  ]) {
    expect((await write(request, "patch", `${base}/onboarding`, step)).ok()).toBeTruthy();
  }
  expect((await write(request, "post", `${base}/onboarding/complete`, {})).ok()).toBeTruthy();
  const type = await write(request, "post", `${base}/room-types`, {
    code: "DUN",
    name: "Dune Suite",
    baseRatePaisa: 450_000,
  });
  expect(type.status()).toBe(201);
  const typeId = ((await type.json()) as { id: string }).id;
  for (const number of ["11", "12"]) {
    const room = await write(request, "post", `${base}/rooms`, {
      roomTypeId: typeId,
      number,
      floor: 1,
    });
    expect(room.status()).toBe(201);
  }
  return { base, town };
}

test("list a hotel on the marketplace; a guest finds it, books with a partial payment and pays; commission is recorded", async ({
  page,
  browser,
}) => {
  const hotel = await openHotel(page);

  // Staff: publish the website, then opt in to the marketplace.
  await page.goto("/website/site");
  const bar = page.getByTestId("publish-bar");
  await bar.getByRole("button", { name: "Publish" }).click();
  await expect(bar.getByText("Live", { exact: true })).toBeVisible();
  await page.goto("/website/marketplace");
  await expect(page.getByText("Not listed")).toBeVisible();
  await page.getByTestId("mkt-listed").click();
  await page.getByLabel("Area or neighbourhood").fill("Dune Road");
  await page.getByTestId("mkt-save").click();
  await expect(page.getByText("Listed on the marketplace")).toBeVisible();

  // Guest: search by town and dates, open the place.
  const guestCtx = await browser.newContext();
  const guest = await guestCtx.newPage();
  const stay = `checkIn=${dhakaDate(3)}&checkOut=${dhakaDate(5)}&adults=2&children=0`;
  await guest.goto(`/stays?q=${encodeURIComponent(hotel.town)}&${stay}`);
  await expect(guest.getByTestId("stay-card")).toHaveCount(1);
  await guest.getByTestId("stay-card").click();
  await expect(guest.getByTestId("stay-name")).toContainText("Dune Lodge");
  const slugUrl = guest.url();

  // Booking needs an account: sign up, come back to the same dates.
  await guest.goto(
    `/stays/sign-up?next=${encodeURIComponent(new URL(slugUrl).pathname + new URL(slugUrl).search)}`,
  );
  await guest.getByLabel("Full name").fill("Tanvir Traveller");
  await guest
    .getByLabel("Mobile number")
    .fill(`017${String(Math.floor(Math.random() * 1e8)).padStart(8, "0")}`);
  await guest.getByLabel("Password").fill("travel-pass-1");
  await guest.getByRole("button", { name: "Create account" }).click();
  const panel = guest.getByTestId("booking-panel");
  await expect(panel).toBeVisible();
  await expect(panel.getByTestId("room-option").first()).toContainText("Dune Suite");
  await panel.getByTestId("pay-partial").check();
  await panel.getByTestId("book-and-pay").click();

  // Test gateway page, then back on the trip.
  await expect(guest.getByTestId("mock-pay")).toBeVisible();
  await guest.getByTestId("mock-succeed").click();
  const trip = guest.getByTestId("trip");
  await expect(trip).toContainText("Payment received. Your booking is confirmed.");
  await expect(trip).toContainText("Confirmed");
  await expect(trip.getByTestId("trip-paid")).not.toHaveText("৳0");
  await expect(trip.getByTestId("trip-chat")).toBeVisible();

  await guest.getByTestId("nav-trips").click();
  await expect(guest.getByTestId("trips")).toContainText("Dune Lodge");
  await guestCtx.close();

  // Staff: the booking's commission (Business plan, 1.5% of ৳9,000 room price) is recorded.
  const commissions = (await (
    await page.request.get(`/api/v1${hotel.base}/marketplace/commissions`)
  ).json()) as {
    items: { kind: string; basePaisa: number; amountPaisa: number }[];
    totals: { marketplaceBookings: number; otherBookings: number };
  };
  expect(commissions.items).toEqual([
    expect.objectContaining({ kind: "accrual", basePaisa: 900_000, amountPaisa: 13_500 }),
  ]);
  expect(commissions.totals.marketplaceBookings).toBe(1);
});
