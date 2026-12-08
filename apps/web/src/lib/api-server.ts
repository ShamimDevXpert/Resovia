import "server-only";
import { createApp } from "@resovia/api";
import { cookies, headers } from "next/headers";

let app: ReturnType<typeof createApp> | undefined;
export function apiApp() {
  app ??= createApp();
  return app;
}

/** Call /api/v1 in-process from a server component, forwarding the user's cookies. */
export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<{ status: number; data: T }> {
  const h = new Headers(init.headers);
  const cookieHeader = (await cookies()).toString();
  if (cookieHeader) h.set("cookie", cookieHeader);
  const ua = (await headers()).get("user-agent");
  if (ua) h.set("user-agent", ua);
  if (init.body && !h.has("content-type")) h.set("content-type", "application/json");
  const res = await apiApp().request(`http://internal/api/v1${path}`, { ...init, headers: h });
  const data = (await res.json().catch(() => null)) as T;
  return { status: res.status, data };
}
