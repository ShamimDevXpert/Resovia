import "server-only";
import { apiFetch } from "@/lib/api-server";

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export const date = (v?: string) => (v && ISO.test(v) ? v : undefined);
export const num = (v: string | undefined, min: number, max: number, fallback: number) => {
  const n = Number(v);
  return Number.isInteger(n) && n >= min && n <= max ? n : fallback;
};

/** Whether a Resovia user is signed in (any account can book as a guest). */
export async function guestSignedIn() {
  const { status } = await apiFetch<unknown>("/guest/me");
  return status === 200;
}

/** Query string for the stay fields that are set. */
export const stayQuery = (q: {
  checkIn?: string;
  checkOut?: string;
  adults?: number;
  children?: number;
  q?: string;
  sort?: string;
}) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== "") p.set(k, String(v));
  return p.toString();
};
