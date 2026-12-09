import { getDb, schema } from "@resovia/db";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { bearer, phoneNumber } from "better-auth/plugins";
import { sendSms } from "./lib/sms";

const BD_PHONE = /^\+8801[3-9]\d{8}$/;

/** Normalise Bangladeshi numbers to E.164 (+8801XXXXXXXXX). Other E.164 numbers pass through. */
export function normalizePhone(input: string): string {
  const digits = input.replace(/[^\d+]/g, "");
  if (/^01[3-9]\d{8}$/.test(digits)) return `+88${digits}`;
  if (/^8801[3-9]\d{8}$/.test(digits)) return `+${digits}`;
  return digits;
}

export function isValidPhone(phone: string): boolean {
  return BD_PHONE.test(phone) || /^\+[1-9]\d{7,14}$/.test(phone);
}

/** Placeholder email for users who sign up with a phone number only. */
export function phoneEmail(phone: string): string {
  return `${phone.replace("+", "")}@phone.resovia.app`;
}

function createAuth() {
  return betterAuth({
    appName: "Resovia",
    baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
    secret: process.env.BETTER_AUTH_SECRET ?? "dev-only-secret-change-me-dev-only-secret",
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
      },
    }),
    emailAndPassword: { enabled: true, minPasswordLength: 8, autoSignIn: true },
    user: {
      additionalFields: {
        locale: { type: "string", required: false, defaultValue: "en", input: true },
        isPlatformAdmin: { type: "boolean", required: false, defaultValue: false, input: false },
      },
    },
    session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
    plugins: [
      // The Resovia Staff app has no cookies: sign-in returns the session token
      // in the set-auth-token header and the app sends Authorization: Bearer.
      bearer(),
      phoneNumber({
        sendOTP: async ({ phoneNumber: to, code }) => {
          await sendSms({ to, text: `Your Resovia code is ${code}. It expires in 5 minutes.` });
        },
        sendPasswordResetOTP: async ({ phoneNumber: to, code }) => {
          await sendSms({ to, text: `Your Resovia password reset code is ${code}.` });
        },
        phoneNumberValidator: (p) => isValidPhone(p),
      }),
    ],
  });
}

export type Auth = ReturnType<typeof createAuth>;

let instance: Auth | undefined;

export function getAuth(): Auth {
  instance ??= createAuth();
  return instance;
}
