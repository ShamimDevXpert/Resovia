/*
 * The Staff app's HTTP client for /api/v1. The session token goes in
 * Authorization: Bearer (Better Auth's bearer plugin), the business in
 * X-Tenant-Id, and every write carries an Idempotency-Key so a retry from the
 * offline queue can never apply twice.
 */

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;
  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** No answer from the server (offline, DNS, timeout). Always worth retrying. */
export class NetworkError extends Error {
  constructor(message = "No connection") {
    super(message);
    this.name = "NetworkError";
  }
}

export type ApiConfig = {
  baseUrl: string;
  getToken: () => string | null;
  getTenantId: () => string | null;
  fetch?: typeof fetch;
  /** Called on 401 so the app can return to sign-in. */
  onUnauthorized?: () => void;
  timeoutMs?: number;
};

export type RequestOptions = {
  body?: unknown;
  idempotencyKey?: string;
  /** Override the current business (queued writes keep the one they were made in). */
  tenantId?: string | null;
  query?: Record<string, string | number | undefined | null>;
};

export type ApiResponse<T> = { status: number; data: T; replayed: boolean };

const trimSlash = (s: string) => s.replace(/\/+$/, "");

export const buildUrl = (baseUrl: string, path: string, query?: RequestOptions["query"]) => {
  const q = Object.entries(query ?? {})
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`)
    .join("&");
  return `${trimSlash(baseUrl)}/api/v1${path}${q ? `?${q}` : ""}`;
};

const parseBody = (text: string): unknown => {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

export const createApi = (config: ApiConfig) => {
  const doFetch = config.fetch ?? fetch;

  const request = async <T>(
    method: Method,
    path: string,
    opts: RequestOptions = {},
  ): Promise<ApiResponse<T>> => {
    const headers: Record<string, string> = { accept: "application/json" };
    const token = config.getToken();
    if (token) headers.authorization = `Bearer ${token}`;
    const tenantId = opts.tenantId === undefined ? config.getTenantId() : opts.tenantId;
    if (tenantId) headers["x-tenant-id"] = tenantId;
    if (opts.idempotencyKey) headers["idempotency-key"] = opts.idempotencyKey;
    if (opts.body !== undefined) headers["content-type"] = "application/json";

    let res: Response;
    try {
      res = await doFetch(buildUrl(config.baseUrl, path, opts.query), {
        method,
        headers,
        body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
        signal: AbortSignal.timeout(config.timeoutMs ?? 20_000),
      });
    } catch (err) {
      throw new NetworkError(err instanceof Error ? err.message : String(err));
    }
    const text = await res.text();
    const json = parseBody(text);
    if (!res.ok) {
      if (res.status === 401) config.onUnauthorized?.();
      const e = (json as { error?: { code?: string; message?: string; details?: unknown } })?.error;
      throw new ApiError(
        res.status,
        e?.code ?? `http_${res.status}`,
        e?.message ?? `Request failed (${res.status})`,
        e?.details,
      );
    }
    return {
      status: res.status,
      data: json as T,
      replayed: res.headers.get("idempotent-replayed") === "true",
    };
  };

  return {
    request,
    get: <T>(path: string, query?: RequestOptions["query"]) =>
      request<T>("GET", path, { query }).then((r) => r.data),
  };
};

export type Api = ReturnType<typeof createApi>;

/** Sign in with Better Auth; returns the session token for the bearer header. */
export const signIn = async (
  baseUrl: string,
  input:
    | { kind: "email"; email: string; password: string }
    | { kind: "phone"; phone: string; password: string },
  doFetch: typeof fetch = fetch,
): Promise<string> => {
  const path =
    input.kind === "email" ? "/api/auth/sign-in/email" : "/api/auth/sign-in/phone-number";
  const body =
    input.kind === "email"
      ? { email: input.email.trim(), password: input.password }
      : { phoneNumber: normalizeBdPhone(input.phone), password: input.password };
  let res: Response;
  try {
    res = await doFetch(`${trimSlash(baseUrl)}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify(body),
    });
  } catch (err) {
    throw new NetworkError(err instanceof Error ? err.message : String(err));
  }
  if (!res.ok) {
    const json = (await res.json().catch(() => null)) as { code?: string; message?: string } | null;
    throw new ApiError(
      res.status,
      json?.code ?? "sign_in_failed",
      json?.message ?? "Sign-in failed",
    );
  }
  const token = res.headers.get("set-auth-token");
  if (!token) throw new ApiError(500, "no_token", "The server did not return a session token.");
  return token;
};

/** Same rule as the server: 01XXXXXXXXX → +8801XXXXXXXXX. */
export const normalizeBdPhone = (input: string): string => {
  const digits = input.replace(/[^\d+]/g, "");
  if (/^01[3-9]\d{8}$/.test(digits)) return `+88${digits}`;
  if (/^8801[3-9]\d{8}$/.test(digits)) return `+${digits}`;
  return digits;
};
