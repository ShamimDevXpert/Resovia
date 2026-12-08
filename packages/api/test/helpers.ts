import { createApp } from "../src/app";

export const app = createApp();
const BASE = "http://localhost:3000/api/v1";

export type Session = { cookie: string; tenantId: string; propertyId: string; userId: string };

let counter = 0;
export function unique(prefix = "u") {
  counter += 1;
  return `${prefix}${Date.now().toString(36)}${counter}`;
}

export async function call(
  path: string,
  init: { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { ...init.headers };
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (init.cookie) headers.cookie = init.cookie;
  const res = await app.request(`${BASE}${path}`, {
    method: init.method ?? "GET",
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  const text = await res.text();
  let json: unknown;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = text;
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- tests read arbitrary JSON
  return { res, status: res.status, json: json as Record<string, any> };
}

function cookieHeader(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

export async function signUp(
  over: Partial<{ email: string; phone: string; businessName: string }> = {},
): Promise<Session & { email: string }> {
  const email = over.email ?? `${unique()}@example.test`;
  const { res, status, json } = await call("/signup", {
    method: "POST",
    body: {
      name: "Test Owner",
      email,
      password: "password123",
      businessName: over.businessName ?? "Test Resort",
      phone: over.phone,
    },
  });
  if (status !== 201) throw new Error(`signup failed ${status}: ${JSON.stringify(json)}`);
  return {
    cookie: cookieHeader(res),
    tenantId: json.tenantId,
    propertyId: json.propertyId,
    userId: json.userId,
    email,
  };
}
