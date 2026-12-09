/*
 * The guest app's HTTP client for /api/v1. The session token goes in
 * Authorization: Bearer (Better Auth's bearer plugin). Guest writes carry an
 * Idempotency-Key, kept for the whole attempt so a retry never books twice.
 * Guests belong to no business, so there is no X-Tenant-Id.
 */

export type Method = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

/** No answer from the server (offline, DNS, timeout). */
export class NetworkError extends Error {
  constructor(message = "No connection") {
    super(message);
    this.name = "NetworkError";
  }
}

export type Query = Record<string, string | number | undefined | null>;

export type ApiConfig = {
  baseUrl: string;
  getToken: () => string | null;
  fetch?: typeof fetch;
  onUnauthorized?: () => void;
  timeoutMs?: number;
};

const trimSlash = (s: string) => s.replace(/\/+$/, "");

export const buildUrl = (baseUrl: string, path: string, query?: Query) => {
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

const errorOf = (status: number, json: unknown) => {
  const e = (json as { error?: { code?: string; message?: string } } | null)?.error;
  return new ApiError(
    status,
    e?.code ?? `http_${status}`,
    e?.message ?? `Request failed (${status})`,
  );
};

export const createApi = (config: ApiConfig) => {
  const doFetch = config.fetch ?? fetch;

  const request = async <T>(
    method: Method,
    path: string,
    opts: { body?: unknown; idempotencyKey?: string; query?: Query } = {},
  ): Promise<T> => {
    const headers: Record<string, string> = { accept: "application/json" };
    const token = config.getToken();
    if (token) headers.authorization = `Bearer ${token}`;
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
    const json = parseBody(await res.text());
    if (!res.ok) {
      if (res.status === 401) config.onUnauthorized?.();
      throw errorOf(res.status, json);
    }
    return json as T;
  };

  return {
    request,
    get: <T>(path: string, query?: Query) => request<T>("GET", path, { query }),
    post: <T>(path: string, body: unknown, idempotencyKey?: string) =>
      request<T>("POST", path, { body, idempotencyKey }),
    patch: <T>(path: string, body: unknown) => request<T>("PATCH", path, { body }),
  };
};

export type Api = ReturnType<typeof createApi>;

/** Same rule as the server: 01XXXXXXXXX → +8801XXXXXXXXX. */
export const normalizeBdPhone = (input: string): string => {
  const digits = input.replace(/[^\d+]/g, "");
  if (/^01[3-9]\d{8}$/.test(digits)) return `+88${digits}`;
  if (/^8801[3-9]\d{8}$/.test(digits)) return `+${digits}`;
  return digits;
};

/** Email or phone? A phone has no "@" and mostly digits. */
export const loginKind = (id: string): "email" | "phone" => (id.includes("@") ? "email" : "phone");

/** Sign in with Better Auth; returns the session token for the bearer header. */
export const signIn = async (
  baseUrl: string,
  input: { id: string; password: string },
  doFetch: typeof fetch = fetch,
): Promise<string> => {
  const kind = loginKind(input.id.trim());
  const path = kind === "email" ? "/api/auth/sign-in/email" : "/api/auth/sign-in/phone-number";
  const body =
    kind === "email"
      ? { email: input.id.trim(), password: input.password }
      : { phoneNumber: normalizeBdPhone(input.id), password: input.password };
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

/** Create a guest account; the server answers with the bearer token. */
export const signUp = async (
  api: Api,
  input: { name: string; id: string; password: string; locale: "en" | "bn" },
): Promise<string> => {
  const id = input.id.trim();
  const out = await api.post<{ token: string | null }>("/guest/signup", {
    name: input.name.trim(),
    ...(loginKind(id) === "email" ? { email: id } : { phone: id }),
    password: input.password,
    locale: input.locale,
  });
  if (!out.token) throw new ApiError(500, "no_token", "The server did not return a session token.");
  return out.token;
};
