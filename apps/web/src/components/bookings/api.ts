"use client";
import type { getBoard, getBookingDetail, listBookings, quoteStay } from "@resovia/db";

/** Response shapes, taken from the repository functions (types only, nothing from @resovia/db is bundled). */
export type Board = Awaited<ReturnType<typeof getBoard>>;
export type Chip = Board["chips"][number];
export type BookingList = Awaited<ReturnType<typeof listBookings>>;
export type BookingDetail = NonNullable<Awaited<ReturnType<typeof getBookingDetail>>>;
export type Quote = Awaited<ReturnType<typeof quoteStay>>;

export type ApiFailure = { code: string; message: string; details?: Record<string, unknown> };
export type ApiResult<T> =
  { ok: true; status: number; data: T } | { ok: false; status: number; error: ApiFailure };

/** Browser call to /api/v1 with the session cookie. Writes carry a fresh Idempotency-Key. */
export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<ApiResult<T>> {
  const method = init.method ?? "GET";
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers["content-type"] = "application/json";
  if (method !== "GET") headers["idempotency-key"] = crypto.randomUUID();
  try {
    const res = await fetch(`/api/v1${path}`, {
      method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      credentials: "include",
    });
    const json = (await res.json().catch(() => null)) as unknown;
    if (res.ok) return { ok: true, status: res.status, data: json as T };
    const error = (json as { error?: ApiFailure } | null)?.error;
    return {
      ok: false,
      status: res.status,
      error: error ?? { code: "http_error", message: res.statusText },
    };
  } catch {
    return { ok: false, status: 0, error: { code: "network", message: "Network error" } };
  }
}

export const toPaisa = (taka: string | number) => Math.round(Number(taka) * 100);
export const toTaka = (paisa: number) => paisa / 100;
