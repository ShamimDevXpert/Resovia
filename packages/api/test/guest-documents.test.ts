import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setObjectStorage } from "../src";
import { call, signUp, type Session } from "./helpers";

const objects = new Map<string, { size: number; contentType: string }>();
let owner: Session & { email: string };
let other: Session & { email: string };
let guestId = "";

beforeAll(async () => {
  setObjectStorage({
    presignPut: async (key, contentType) => `https://storage.test/${key}?put&type=${contentType}`,
    presignGet: async (key) => `https://storage.test/${key}?get`,
    head: async (key) => objects.get(key) ?? null,
  });
  owner = await signUp({ businessName: "Docs Hotel" });
  other = await signUp({ businessName: "Other Hotel" });
  const base = `/properties/${owner.propertyId}`;
  const type = await call(`${base}/room-types`, {
    method: "POST",
    cookie: owner.cookie,
    body: { code: "STD", name: "Standard", baseRatePaisa: 300_000 },
  });
  await call(`${base}/rooms`, {
    method: "POST",
    cookie: owner.cookie,
    body: { roomTypeId: type.json.id, number: "1" },
  });
  const created = await call(`${base}/bookings`, {
    method: "POST",
    cookie: owner.cookie,
    body: {
      guest: { fullName: "Farhana Akter" },
      source: "direct",
      rooms: [
        { roomTypeId: type.json.id, roomId: null, checkIn: "2030-01-01", checkOut: "2030-01-02" },
      ],
    },
  });
  expect(created.status).toBe(201);
  const detail = await call(`${base}/bookings/${created.json.id}`, { cookie: owner.cookie });
  guestId = detail.json.guest.id;
});

afterAll(() => setObjectStorage(null));

const docs = (s: Session) => `/properties/${s.propertyId}/guests/${guestId}/documents`;

describe("guest documents", () => {
  it("uploads to a private key, records it and serves a short-lived view URL", async () => {
    const upload = await call(`${docs(owner)}/upload-url`, {
      method: "POST",
      cookie: owner.cookie,
      body: { contentType: "image/jpeg", sizeBytes: 2048 },
    });
    expect(upload.status).toBe(200);
    expect(upload.json.key).toMatch(new RegExp(`^tenants/${owner.tenantId}/guests/${guestId}/`));

    const early = await call(docs(owner), {
      method: "POST",
      cookie: owner.cookie,
      body: { key: upload.json.key, kind: "nid" },
    });
    expect(early.json.error.code).toBe("upload_missing");

    objects.set(upload.json.key, { size: 2048, contentType: "image/jpeg" });
    const saved = await call(docs(owner), {
      method: "POST",
      cookie: owner.cookie,
      body: { key: upload.json.key, kind: "nid", numberLast4: "4321" },
    });
    expect(saved.status).toBe(201);

    const view = await call(`${docs(owner)}/${saved.json.id}/url`, { cookie: owner.cookie });
    expect(view.json).toMatchObject({ url: expect.stringContaining("?get"), expiresIn: 300 });
  });

  it("refuses a full ID number and keys outside the guest's folder", async () => {
    const full = await call(docs(owner), {
      method: "POST",
      cookie: owner.cookie,
      body: { key: "x", kind: "nid", numberLast4: "1990123456789" },
    });
    expect(full.status).toBe(422);
    const foreign = await call(docs(owner), {
      method: "POST",
      cookie: owner.cookie,
      body: { key: `tenants/${other.tenantId}/guests/${guestId}/abc`, kind: "passport" },
    });
    expect(foreign.json.error.code).toBe("bad_key");
  });

  it("another business cannot reach the guest", async () => {
    const res = await call(
      `/properties/${other.propertyId}/guests/${guestId}/documents/upload-url`,
      {
        method: "POST",
        cookie: other.cookie,
        body: { contentType: "image/png", sizeBytes: 10 },
      },
    );
    expect(res.status).toBe(404);
  });
});
