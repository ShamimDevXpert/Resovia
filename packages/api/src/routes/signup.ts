import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { getDb, schema } from "@resovia/db";
import { eq } from "drizzle-orm";
import { setCookie } from "hono/cookie";
import { getAuth, isValidPhone, normalizePhone, phoneEmail } from "../auth";
import { ApiError } from "../lib/errors";
import { provisionTenant } from "../lib/provision";
import { TENANT_COOKIE } from "../middleware/tenant";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

const SignUpBody = z
  .object({
    name: z.string().trim().min(2).max(100),
    email: z.email().optional(),
    phone: z.string().optional(),
    password: z.string().min(8).max(128),
    businessName: z.string().trim().min(2).max(120),
    locale: z.enum(["en", "bn"]).optional(),
  })
  .refine((b) => b.email || b.phone, {
    message: "Give an email or a phone number",
    path: ["email"],
  })
  .openapi("SignUpRequest");

const SignUpResult = z
  .object({ userId: z.string(), tenantId: z.uuid(), propertyId: z.uuid(), otpSent: z.boolean() })
  .openapi("SignUpResult");

const route = createRoute({
  method: "post",
  path: "/signup",
  tags: ["Auth"],
  summary: "Create an account, a business (tenant), its first property and the Owner membership",
  request: { body: { content: { "application/json": { schema: SignUpBody } }, required: true } },
  responses: {
    201: {
      content: { "application/json": { schema: SignUpResult } },
      description: "Created; session cookie set",
    },
    ...errorResponses,
  },
});

export const signup = new OpenAPIHono<AppEnv>().openapi(route, async (c) => {
  const body = c.req.valid("json");
  const phone = body.phone ? normalizePhone(body.phone) : undefined;
  if (phone && !isValidPhone(phone))
    throw new ApiError(400, "bad_phone", "Enter a valid phone number.");

  const db = getDb();
  if (phone) {
    const [taken] = await db
      .select({ id: schema.user.id })
      .from(schema.user)
      .where(eq(schema.user.phoneNumber, phone));
    if (taken) throw new ApiError(409, "phone_taken", "This phone number already has an account.");
  }

  const auth = getAuth();
  const res = await auth.api.signUpEmail({
    body: {
      name: body.name,
      email: body.email ?? phoneEmail(phone!),
      password: body.password,
      locale: body.locale ?? "en",
    },
    headers: c.req.raw.headers,
    asResponse: true,
  });
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string; code?: string };
    throw new ApiError(
      res.status === 422 ? 409 : 400,
      err.code?.toLowerCase() ?? "signup_failed",
      err.message ?? "Could not create the account.",
    );
  }
  const { user } = (await res.json()) as { user: { id: string } };
  for (const cookie of res.headers.getSetCookie()) c.header("set-cookie", cookie, { append: true });

  if (phone)
    await db.update(schema.user).set({ phoneNumber: phone }).where(eq(schema.user.id, user.id));
  const { tenantId, propertyId } = await provisionTenant({
    userId: user.id,
    businessName: body.businessName,
  });

  let otpSent = false;
  if (phone) {
    await auth.api.sendPhoneNumberOTP({ body: { phoneNumber: phone } });
    otpSent = true;
  }
  setCookie(c, TENANT_COOKIE, tenantId, {
    path: "/",
    httpOnly: true,
    sameSite: "Lax",
    maxAge: 60 * 60 * 24 * 365,
  });
  return c.json({ userId: user.id, tenantId, propertyId, otpSent }, 201);
});
