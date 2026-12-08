import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type Browser, type Page } from "@playwright/test";

/** Business date in Dhaka, as the property sees it. */
const dhakaDate = (offsetDays = 0) => {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Dhaka",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
};

type Hotel = {
  email: string;
  password: string;
  propertyId: string;
  typeId: string;
  rooms: Record<string, string>;
};

const roomOf = (hotel: Hotel, number: string) => {
  const id = hotel.rooms[number];
  if (!id) throw new Error(`room ${number} was not created`);
  return id;
};

const write = (request: APIRequestContext, method: "post" | "patch", path: string, data: unknown) =>
  request[method](`/api/v1${path}`, { data, headers: { "idempotency-key": randomUUID() } });

/** Signs up an owner in `page`'s browser context and creates one room type with the given rooms. */
async function openHotel(page: Page, roomNumbers: string[]): Promise<Hotel> {
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const email = `bookings-${id}@example.test`;
  const password = "password123";
  const request = page.context().request;
  const signUp = await request.post("/api/v1/signup", {
    data: { name: "Front Desk A", email, password, businessName: `Race Hotel ${id}` },
  });
  expect(signUp.status()).toBe(201);
  const { propertyId } = (await signUp.json()) as { propertyId: string };
  const base = `/properties/${propertyId}`;
  const step = await write(request, "patch", `${base}/onboarding`, { step: "type", type: "hotel" });
  expect(step.status()).toBe(200);
  const done = await write(request, "post", `${base}/onboarding/complete`, {});
  expect(done.ok()).toBeTruthy();

  const type = await write(request, "post", `${base}/room-types`, {
    code: "DLX",
    name: "Deluxe",
    baseRatePaisa: 500_000,
  });
  expect(type.status()).toBe(201);
  const typeId = ((await type.json()) as { id: string }).id;

  const rooms: Record<string, string> = {};
  for (const number of roomNumbers) {
    const room = await write(request, "post", `${base}/rooms`, {
      roomTypeId: typeId,
      number,
      floor: 1,
    });
    expect(room.status()).toBe(201);
    rooms[number] = ((await room.json()) as { id: string }).id;
  }
  return { email, password, propertyId, typeId, rooms };
}

/** A second person signed in to the same hotel in their own browser. */
async function secondDesk(browser: Browser, hotel: Hotel) {
  const context = await browser.newContext();
  // Sign-in is rate limited per address; back off as the server asks when the suite runs fast.
  let res = await context.request.post("/api/auth/sign-in/email", {
    data: { email: hotel.email, password: hotel.password },
  });
  for (let attempt = 0; res.status() === 429 && attempt < 5; attempt++) {
    const wait = Number(res.headers()["x-retry-after"] ?? res.headers()["retry-after"] ?? 2);
    await new Promise((r) => setTimeout(r, Math.min(wait, 10) * 1000 + 200));
    res = await context.request.post("/api/auth/sign-in/email", {
      data: { email: hotel.email, password: hotel.password },
    });
  }
  expect(res.status()).toBe(200);
  return context.newPage();
}

async function fillNewBooking(page: Page, guest: string, roomNumber: string) {
  await page.goto("/bookings/calendar");
  await expect(page.getByTestId("booking-calendar")).toBeVisible();
  await page.getByRole("button", { name: "New booking" }).click();
  const drawer = page.getByTestId("booking-drawer");
  await expect(drawer.getByTestId("quote-summary")).toContainText("1 free");
  await drawer.getByRole("radio", { name: new RegExp(roomNumber) }).click();
  await drawer.getByLabel("Full name").fill(guest);
  return drawer;
}

test.describe.configure({ mode: "serial" });

test("two desks book the last room at once: one wins, the other is told it is no longer available", async ({
  page,
  browser,
}) => {
  const hotel = await openHotel(page, ["101"]);
  const other = await secondDesk(browser, hotel);

  const drawerA = await fillNewBooking(page, "Arif Hossain", "101");
  const drawerB = await fillNewBooking(other, "Sadia Rahman", "101");

  // Both press save in the same instant.
  await Promise.all([
    drawerA.getByRole("button", { name: "Create booking" }).click(),
    drawerB.getByRole("button", { name: "Create booking" }).click(),
  ]);

  const outcome = async (p: Page) => {
    const drawer = p.getByTestId("booking-drawer");
    await expect
      .poll(async () => {
        if (await p.getByTestId("drawer-error").isVisible()) return "refused";
        if (!(await drawer.isVisible())) return "booked";
        return "pending";
      })
      .not.toBe("pending");
    return (await p.getByTestId("drawer-error").isVisible()) ? "refused" : "booked";
  };
  const results = await Promise.all([outcome(page), outcome(other)]);
  expect([...results].sort()).toEqual(["booked", "refused"]);

  const loser = results[0] === "refused" ? page : other;
  await expect(loser.getByTestId("drawer-error")).toContainText("no longer available");

  // The calendar shows exactly one booking in room 101.
  await page.goto("/bookings/calendar");
  await expect(
    page.getByTestId(`row-room:${roomOf(hotel, "101")}`).locator('[data-testid^="chip-BK-"]'),
  ).toHaveCount(1);
  await other.context().close();
});

test("drag a booking to another room; a refusal from the server rolls it back", async ({
  page,
  browser,
}) => {
  const hotel = await openHotel(page, ["101", "102", "103"]);
  const base = `/properties/${hotel.propertyId}`;
  const request = page.context().request;
  const today = dhakaDate();
  const created = await write(request, "post", `${base}/bookings`, {
    guest: { fullName: "Tanvir Ahmed" },
    source: "phone",
    rooms: [
      {
        roomTypeId: hotel.typeId,
        roomId: roomOf(hotel, "101"),
        checkIn: today,
        checkOut: dhakaDate(2),
      },
    ],
  });
  expect(created.status()).toBe(201);
  const { code } = (await created.json()) as { code: string };

  await page.goto("/bookings/calendar");
  const chip = page.getByTestId(`chip-${code}`);
  await expect(chip).toHaveAttribute("data-room", roomOf(hotel, "101"));

  const dragTo = async (roomId: string) => {
    const from = await chip.boundingBox();
    const row = await page.getByTestId(`row-room:${roomId}`).boundingBox();
    if (!from || !row) throw new Error("calendar not laid out");
    const x = from.x + Math.min(20, from.width / 2);
    await page.mouse.move(x, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(x + 3, from.y + from.height / 2 + 3, { steps: 3 });
    await page.mouse.move(x, row.y + row.height / 2, { steps: 12 });
    await page.mouse.up();
  };

  // A free room: the move is kept, and survives a reload.
  await dragTo(roomOf(hotel, "102"));
  await expect(page.getByTestId("toast").filter({ hasText: `Moved ${code}` })).toBeVisible();
  await expect(chip).toHaveAttribute("data-room", roomOf(hotel, "102"));
  await page.reload();
  await expect(page.getByTestId(`chip-${code}`)).toHaveAttribute("data-room", roomOf(hotel, "102"));

  // Cut this screen off from live updates, then let another desk fill room 103.
  await page.route("**/api/v1/properties/*/events", (route) => route.abort());
  await page.reload();
  await expect(chip).toBeVisible();
  const other = await secondDesk(browser, hotel);
  const taken = await write(other.context().request, "post", `${base}/bookings`, {
    guest: { fullName: "Mitu Akter" },
    source: "walk_in",
    rooms: [
      {
        roomTypeId: hotel.typeId,
        roomId: roomOf(hotel, "103"),
        checkIn: today,
        checkOut: dhakaDate(1),
      },
    ],
  });
  expect(taken.status()).toBe(201);

  // This screen still thinks 103 is free, so it moves at once; the server refuses and it springs back.
  await dragTo(roomOf(hotel, "103"));
  await expect(page.getByTestId("toast").filter({ hasText: "already taken" })).toBeVisible();
  await expect(chip).toHaveAttribute("data-room", roomOf(hotel, "102"));
  await other.context().close();
});

test("walk-in opens the check-in panel and checks the guest in", async ({ page }) => {
  await openHotel(page, ["201"]);
  await page.goto("/bookings/board");
  await page.getByRole("button", { name: "Walk-in" }).click();
  const drawer = page.getByTestId("booking-drawer");
  await expect(drawer.getByTestId("quote-summary")).toContainText("1 free");
  await drawer.getByLabel("Full name").fill("Rafiq Islam");
  await drawer.getByRole("button", { name: "Continue to check-in" }).click();

  await expect(page).toHaveURL(/\/bookings\/[0-9a-f-]+\?walkIn=1/);
  const panel = page.getByTestId("check-in-panel");
  await expect(panel).toContainText("Record the guest's ID");
  await panel.getByTestId("id-number").fill("1990123456789");
  if (await panel.getByTestId("waive-early").isVisible())
    await panel.getByTestId("waive-early").click();
  await panel.getByTestId("check-in-submit").click();
  await expect(page.getByTestId("booking-status")).toContainText("Checked in");
  await expect(page.getByTestId("timeline")).toContainText("Created a walk-in");
  await expect(page.getByTestId("timeline")).toContainText("Checked in");
});
