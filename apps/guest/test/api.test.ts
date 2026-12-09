import { describe, expect, it } from "vitest";
import {
  ApiError,
  buildUrl,
  createApi,
  loginKind,
  NetworkError,
  normalizeBdPhone,
  signIn,
  signUp,
} from "../src/lib/api";

type Call = { url: string; init: RequestInit };

const fakeFetch = (respond: (c: Call) => Response) => {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    const c = { url, init };
    calls.push(c);
    return respond(c);
  }) as unknown as typeof fetch;
  return { f, calls };
};

describe("guest API client", () => {
  it("builds /api/v1 URLs without empty params", () => {
    expect(
      buildUrl("https://x.app/", "/marketplace/search", { q: "", page: 2, sort: "rating" }),
    ).toBe("https://x.app/api/v1/marketplace/search?page=2&sort=rating");
  });

  it("sends the bearer token and idempotency key, never a tenant header", async () => {
    const { f, calls } = fakeFetch(() => Response.json({ bookingId: "b" }, { status: 201 }));
    const api = createApi({ baseUrl: "https://x.app", getToken: () => "tok", fetch: f });
    const out = await api.post<{ bookingId: string }>("/guest/bookings", { a: 1 }, "key-1");
    expect(out.bookingId).toBe("b");
    const h = calls[0]!.init.headers as Record<string, string>;
    expect(h.authorization).toBe("Bearer tok");
    expect(h["idempotency-key"]).toBe("key-1");
    expect(h["x-tenant-id"]).toBeUndefined();
  });

  it("turns error bodies into ApiError and calls onUnauthorized on 401", async () => {
    let signedOut = false;
    const { f } = fakeFetch(() =>
      Response.json({ error: { code: "unauthorized", message: "Sign in" } }, { status: 401 }),
    );
    const api = createApi({
      baseUrl: "https://x.app",
      getToken: () => null,
      fetch: f,
      onUnauthorized: () => (signedOut = true),
    });
    await expect(api.get("/guest/me")).rejects.toMatchObject({ status: 401, code: "unauthorized" });
    expect(signedOut).toBe(true);
  });

  it("reports a failed connection as NetworkError", async () => {
    const f = (async () => {
      throw new TypeError("Network request failed");
    }) as unknown as typeof fetch;
    const api = createApi({ baseUrl: "https://x.app", getToken: () => null, fetch: f });
    await expect(api.get("/marketplace/search")).rejects.toBeInstanceOf(NetworkError);
  });

  it("signs in by email or Bangladeshi mobile and returns the bearer token", async () => {
    expect(loginKind("a@b.c")).toBe("email");
    expect(normalizeBdPhone("01711-000000")).toBe("+8801711000000");
    const { f, calls } = fakeFetch(
      () => new Response("{}", { status: 200, headers: { "set-auth-token": "tok" } }),
    );
    expect(await signIn("https://x.app", { id: "01711000000", password: "pw" }, f)).toBe("tok");
    expect(calls[0]!.url).toBe("https://x.app/api/auth/sign-in/phone-number");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      phoneNumber: "+8801711000000",
      password: "pw",
    });
  });

  it("refuses a wrong password", async () => {
    const { f } = fakeFetch(() =>
      Response.json({ code: "INVALID", message: "no" }, { status: 401 }),
    );
    await expect(signIn("https://x.app", { id: "a@b.c", password: "x" }, f)).rejects.toBeInstanceOf(
      ApiError,
    );
  });

  it("signs up with a phone or an email", async () => {
    const { f, calls } = fakeFetch(() => Response.json({ token: "new" }, { status: 201 }));
    const api = createApi({ baseUrl: "https://x.app", getToken: () => null, fetch: f });
    expect(
      await signUp(api, { name: " Rina ", id: "01711000000", password: "12345678", locale: "bn" }),
    ).toBe("new");
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      name: "Rina",
      phone: "01711000000",
      password: "12345678",
      locale: "bn",
    });
  });
});
