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

/** A Business-plan hotel with one room type and two rooms, signed in on `page`. */
async function openHotel(page: Page) {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const request = page.context().request;
  const signUp = await request.post("/api/v1/signup", {
    data: {
      name: "Owner W",
      email: `site-${id}@example.test`,
      password: "password123",
      businessName: `Lagoon Inn ${id}`,
    },
  });
  expect(signUp.status()).toBe(201);
  const { propertyId } = (await signUp.json()) as { propertyId: string };
  const base = `/properties/${propertyId}`;
  expect(
    (await write(request, "patch", `${base}/onboarding`, { step: "type", type: "hotel" })).ok(),
  ).toBeTruthy();
  expect((await write(request, "post", `${base}/onboarding/complete`, {})).ok()).toBeTruthy();
  const type = await write(request, "post", `${base}/room-types`, {
    code: "DLX",
    name: "Sea Deluxe",
    baseRatePaisa: 450_000,
  });
  expect(type.status()).toBe(201);
  const typeId = ((await type.json()) as { id: string }).id;
  for (const number of ["301", "302"]) {
    const room = await write(request, "post", `${base}/rooms`, {
      roomTypeId: typeId,
      number,
      floor: 3,
    });
    expect(room.status()).toBe(201);
  }
  return { propertyId, base, id };
}

test("publish the website, a guest books online, it lands in bookings and the guest chats with the desk", async ({
  page,
  browser,
}) => {
  const hotel = await openHotel(page);

  // Staff: switch on the booking confirmation, then publish the site.
  await page.goto("/communication/automations");
  const confirm = page.getByTestId("automation-booking_confirmed");
  await confirm.getByRole("button", { name: "Turn on" }).click();
  await expect(confirm.getByText("On", { exact: true })).toBeVisible();

  await page.goto("/website/site");
  const bar = page.getByTestId("publish-bar");
  await expect(bar).toContainText("Not published yet");
  await bar.getByRole("button", { name: "Publish" }).click();
  await expect(bar.getByText("Live", { exact: true })).toBeVisible();
  const admin = (await (await page.request.get(`/api/v1${hotel.base}/website`)).json()) as {
    site: { subdomain: string };
  };

  // Guest: no sign-in, on the property's site.
  const guestCtx = await browser.newContext();
  const guest = await guestCtx.newPage();
  const siteBase = `/site/subdomain/${admin.site.subdomain}`;
  await guest.goto(siteBase);
  await expect(guest.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(guest.getByText("Sea Deluxe").first()).toBeVisible();
  await guest.goto(`${siteBase}/book?checkIn=${dhakaDate(3)}&checkOut=${dhakaDate(5)}&adults=2`);
  const room = guest.locator("[data-testid^=room-]").filter({ hasText: "Sea Deluxe" });
  await expect(room).toContainText("for 2 nights");
  await room.getByRole("button", { name: "One more" }).click();
  await expect(room.getByTestId("room-count")).toHaveText("Rooms: 1");
  await guest.getByLabel("Full name").fill("Farzana Online");
  await guest.getByLabel("Mobile number").fill("01711000555");
  await guest.getByRole("button", { name: "Confirm booking" }).click();
  const done = guest.getByTestId("booking-done");
  await expect(done).toContainText("You're booked!");
  await expect(done).toContainText("Pay at the property");

  // Staff: the booking is there at once, from the website, with a confirmation queued or sent.
  const list = (await (
    await page.request.get(`/api/v1${hotel.base}/guest-profiles?q=Farzana`)
  ).json()) as { items: { fullName: string; upcoming: string | null }[] };
  expect(list.items.map((g) => g.fullName)).toEqual(["Farzana Online"]);
  expect(list.items[0]!.upcoming).toBe(dhakaDate(3));
  await page.goto("/guests/guests");
  await expect(page.getByText("Farzana Online")).toBeVisible();
  const log = (await (
    await page.request.get(`/api/v1${hotel.base}/communication/messages`)
  ).json()) as {
    items: { kind: string; channel: string }[];
  };
  expect(log.items).toContainEqual(
    expect.objectContaining({ kind: "booking_confirmed", channel: "sms" }),
  );

  // Guest writes from the stay page; the desk answers in Guests & Chat; the guest sees it live.
  await guest.getByRole("link", { name: "Open your stay page" }).click();
  await expect(guest.getByRole("heading", { name: "Hello Farzana" })).toBeVisible();
  await guest.getByLabel("Type a message…").fill("Can we check in early?");
  await guest.keyboard.press("Enter");
  await expect(guest.getByTestId("stay-chat")).toContainText("Can we check in early?");

  await page.goto("/guests/chat?filter=all");
  await page.getByRole("link", { name: /Farzana Online/ }).click();
  const thread = page.getByRole("region", { name: "Farzana Online" });
  await expect(thread.getByText("Can we check in early?")).toBeVisible();
  await page.getByPlaceholder("Type a reply…").fill("Yes, from 11:00.");
  await page.getByRole("button", { name: "Send" }).click();
  await expect(guest.getByTestId("stay-chat")).toContainText("Yes, from 11:00.", {
    timeout: 15_000,
  });
  await guestCtx.close();
});

test("edit an SMS template with a live preview and part counter", async ({ page }) => {
  await openHotel(page);
  await page.goto("/communication/templates");
  await page.getByRole("button", { name: "SMS" }).click();
  const body = page.getByLabel("Message");
  await body.fill("Hi {{guest_name}}, booking {{booking_code}} is confirmed. {{oops}}");
  await expect(page.getByText("Unknown placeholder: oops")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save" })).toBeDisabled();
  await body.fill("Hi {{guest_name}}, booking {{booking_code}} is confirmed.");
  await expect(page.getByText("Hi Nusrat Jahan, booking BK-0042 is confirmed.")).toBeVisible();
  await expect(page.getByText(/1 SMS/)).toBeVisible();
  await page.getByRole("button", { name: "Save" }).click();
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Back to the standard text" })).toBeVisible();
});
