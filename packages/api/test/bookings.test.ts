import { addDays, todayIn } from "@resovia/core/rates";
import { beforeAll, describe, expect, it } from "vitest";
import { call, signUp, unique, type Session } from "./helpers";

let owner: Session & { email: string };
let base: string;
const types: Record<string, string> = {};
const roomIds: Record<string, string> = {};
const today = () => todayIn("Asia/Dhaka");
const D = (n: number) => addDays(today(), n);

const as = (method: string, path: string, body?: unknown, headers?: Record<string, string>) =>
  call(`${base}${path}`, { method, cookie: owner.cookie, body, headers });

const book = (rooms: unknown[], extra: Record<string, unknown> = {}) =>
  as("POST", "/bookings", {
    guest: { fullName: "Nusrat Jahan", phone: "+8801811000000" },
    source: "phone",
    rooms,
    ...extra,
  });

beforeAll(async () => {
  owner = await signUp({ businessName: "Bookings Test Hotel" });
  base = `/properties/${owner.propertyId}`;
  for (const [code, name, rate] of [
    ["DLX", "Deluxe", 500_000],
    ["STE", "Suite", 1_200_000],
  ] as const) {
    const res = await as("POST", "/room-types", { code, name, baseRatePaisa: rate });
    expect(res.status).toBe(201);
    types[code] = res.json.id;
  }
  for (const [number, code] of [
    ["101", "DLX"],
    ["102", "DLX"],
    ["201", "STE"],
  ] as const) {
    const res = await as("POST", "/rooms", {
      roomTypeId: types[code],
      number,
      floor: Number(number[0]),
    });
    expect(res.status).toBe(201);
    roomIds[number] = res.json.id;
  }
});

describe("bookings API", () => {
  it("needs a session", async () => {
    const { status } = await call(`${base}/board`);
    expect(status).toBe(401);
  });

  it("creates a booking with a deposit and audits it on the timeline", async () => {
    const created = await book(
      [{ roomTypeId: types.DLX, roomId: "auto", checkIn: D(5), checkOut: D(7) }],
      {
        deposit: { amount: 200_000, method: "bkash", reference: "TX123" },
        depositDue: 200_000,
      },
    );
    expect(created.status).toBe(201);
    expect(created.json).toMatchObject({
      code: expect.stringMatching(/^BK-\d{4}$/),
      total: 1_000_000,
    });

    const detail = await as("GET", `/bookings/${created.json.id}`);
    expect(detail.status).toBe(200);
    expect(detail.json).toMatchObject({
      status: "confirmed",
      source: "phone",
      guest: { fullName: "Nusrat Jahan" },
      totals: { total: 1_000_000, paid: 200_000, balance: 800_000, paymentState: "deposit_paid" },
      rooms: [{ roomNumber: "101", nights: 2 }],
    });
    expect(detail.json.timeline).toEqual([
      expect.objectContaining({ action: "booking.create", actorName: "Test Owner" }),
    ]);
  });

  it("replays an idempotent create instead of booking twice", async () => {
    const key = unique("idem");
    const payload = [{ roomTypeId: types.DLX, roomId: null, checkIn: D(9), checkOut: D(10) }];
    const first = await as(
      "POST",
      "/bookings",
      { guest: { fullName: "Repeat" }, source: "direct", rooms: payload },
      { "idempotency-key": key },
    );
    const again = await as(
      "POST",
      "/bookings",
      { guest: { fullName: "Repeat" }, source: "direct", rooms: payload },
      { "idempotency-key": key },
    );
    expect(again.json.code).toBe(first.json.code);
  });

  it("returns 409 no longer available for the last room", async () => {
    const first = await book([
      { roomTypeId: types.STE, roomId: roomIds["201"], checkIn: D(20), checkOut: D(22) },
    ]);
    expect(first.status).toBe(201);
    const second = await book([
      { roomTypeId: types.STE, roomId: null, checkIn: D(21), checkOut: D(23) },
    ]);
    expect(second.status).toBe(409);
    expect(second.json.error.code).toBe("no_availability");
  });

  it("serves the board with chips, prices and free counts", async () => {
    const { status, json } = await as("GET", `/board?from=${D(4)}&days=7`);
    expect(status).toBe(200);
    expect(
      json.roomTypes.map((t: { name: string; rooms: unknown[] }) => [t.name, t.rooms.length]),
    ).toEqual([
      ["Deluxe", 2],
      ["Suite", 1],
    ]);
    expect(json.roomTypes[0].days[1]).toMatchObject({ date: D(5), free: 1, total: 2 });
    expect(json.chips).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ guestName: "Nusrat Jahan", tone: "booked", source: "phone" }),
      ]),
    );
  });

  it("moves a booking by drag, asks about price across types, and refuses a stale screen", async () => {
    const created = await book([
      { roomTypeId: types.DLX, roomId: roomIds["102"], checkIn: D(30), checkOut: D(31) },
    ]);
    const detail = await as("GET", `/bookings/${created.json.id}`);
    const lineId = detail.json.rooms[0].lineId;

    const ask = await as("PATCH", `/booking-rooms/${lineId}/move`, {
      roomId: roomIds["201"],
      checkIn: D(30),
      expectedVersion: detail.json.version,
    });
    expect(ask.status).toBe(200);
    expect(ask.json).toMatchObject({
      kind: "needs_pricing_decision",
      keep: { total: 500_000 },
      reprice: { total: 1_200_000 },
    });

    const moved = await as("PATCH", `/booking-rooms/${lineId}/move`, {
      roomId: roomIds["201"],
      checkIn: D(30),
      pricing: "keep",
      expectedVersion: detail.json.version,
    });
    expect(moved.json).toMatchObject({ kind: "ok", total: 500_000, line: { priceMode: "deal" } });

    const stale = await as("PATCH", `/booking-rooms/${lineId}/move`, {
      roomId: roomIds["101"],
      checkIn: D(30),
      expectedVersion: detail.json.version,
    });
    expect(stale.status).toBe(409);
    expect(stale.json.error.code).toBe("stale_version");

    const after = await as("GET", `/bookings/${created.json.id}`);
    expect(after.json.timeline.map((t: { action: string }) => t.action)).toEqual([
      "booking.create",
      "booking.move",
    ]);
  });

  it("refuses moving a checked-in stay's arrival", async () => {
    const walkIn = await book(
      [{ roomTypeId: types.DLX, roomId: roomIds["102"], checkIn: D(0), checkOut: D(2) }],
      {
        source: "walk_in",
        status: "checked_in",
      },
    );
    expect(walkIn.status).toBe(201);
    const detail = await as("GET", `/bookings/${walkIn.json.id}`);
    const res = await as("PATCH", `/booking-rooms/${detail.json.rooms[0].lineId}/move`, {
      roomId: roomIds["102"],
      checkIn: D(1),
      expectedVersion: detail.json.version,
    });
    expect(res.status).toBe(409);
    expect(res.json.error).toMatchObject({
      code: "move_refused",
      details: { reason: "arrival_locked" },
    });
  });

  it("changes status, takes payments and lists with search", async () => {
    const created = await book(
      [{ roomTypeId: types.DLX, roomId: null, checkIn: D(40), checkOut: D(41) }],
      {
        guest: { fullName: "Tanvir Hasan" },
      },
    );
    await as("POST", "/payments/cashbox/open", { floatPaisa: 0 });
    const paid = await as("POST", `/bookings/${created.json.id}/payments`, {
      amount: 500_000,
      method: "cash",
    });
    expect(paid.status).toBe(201);
    const cancel = await as("POST", `/bookings/${created.json.id}/status`, {
      status: "cancelled",
      expectedVersion: created.json.version + 1,
    });
    expect(cancel.json).toMatchObject({ status: "cancelled" });

    const list = await as("GET", "/bookings?q=tanvir&status=cancelled");
    expect(list.json).toMatchObject({
      total: 1,
      items: [{ guestName: "Tanvir Hasan", paid: 500_000, balance: 0 }],
    });
  });

  it("quotes a stay with room suggestions and finds guests", async () => {
    const quote = await as(
      "GET",
      `/quote?roomTypeId=${types.DLX}&checkIn=${D(50)}&checkOut=${D(52)}`,
    );
    expect(quote.json).toMatchObject({ nights: 2, subtotal: 1_000_000, free: 2 });
    expect(quote.json.rooms.map((r: { number: string }) => r.number)).toEqual(["101", "102"]);
    const guests = await as("GET", "/guests?q=nusrat");
    expect(guests.json[0]).toMatchObject({ fullName: "Nusrat Jahan" });
  });

  it("validates input", async () => {
    const res = await book([
      { roomTypeId: types.DLX, roomId: null, checkIn: D(3), checkOut: D(3) },
    ]);
    expect(res.status).toBe(422);
  });
});

describe("live board events", () => {
  it("streams booking events after Last-Event-ID", async () => {
    const res = await fetchStream(`${base}/events`, { "last-event-id": "0" });
    expect(res.headers.get("content-type")).toContain("text/event-stream");
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let text = "";
    while (!text.includes("booking.created")) {
      const { value, done } = await reader.read();
      if (done) break;
      text += decoder.decode(value);
    }
    await reader.cancel();
    expect(text).toMatch(/event: ready/);
    expect(text).toMatch(/event: booking\ndata: \{"topic":"booking.created".*\nid: \d+/);
  });
});

async function fetchStream(path: string, headers: Record<string, string>) {
  const { app } = await import("./helpers");
  return app.request(`http://localhost:3000/api/v1${path}`, {
    headers: { cookie: owner.cookie, ...headers },
  });
}
