import { randomUUID } from "node:crypto";
import type { Tx } from "../client";

/**
 * TEMPORARY STUB of the Cashbox module's seam (thread "Build Cashbox module",
 * migration 0006). The names and signatures match what that module exports;
 * its branch replaces this file with the real implementation over
 * cashboxes / cashbox_sessions / cashbox_entries.
 *
 * Until then a property's front-desk cashbox is "open" only after
 * stubOpenCashbox(propertyId) (tests, dev seed), and entries are kept in
 * memory, so the cash rule is enforced end to end.
 */

export type CashboxErrorCode = "CASHBOX_NOT_OPEN";

export class CashboxError extends Error {
  readonly code: CashboxErrorCode;
  constructor(code: CashboxErrorCode, message: string) {
    super(message);
    this.name = "CashboxError";
    this.code = code;
  }
}

type Session = { sessionId: string; cashboxId: string };
const open = new Map<string, Session>();
const entries: {
  sessionId: string;
  direction: "in" | "out";
  amountPaisa: number;
  sourceId: string;
}[] = [];

export const requireOpenCashboxSession = async (
  _tx: Tx,
  input: { propertyId: string },
): Promise<Session> => {
  const session = open.get(input.propertyId);
  if (!session) {
    throw new CashboxError(
      "CASHBOX_NOT_OPEN",
      "Open the front-desk cashbox before taking or refunding cash.",
    );
  }
  return session;
};

export const postCashboxEntry = async (
  _tx: Tx,
  input: {
    sessionId: string;
    direction: "in" | "out";
    category: "room_payment" | "refund";
    amountPaisa: number;
    sourceType: "payment";
    sourceId: string;
    note?: string | null;
  },
  _ctx: { tenantId: string; userId: string },
): Promise<{ entryId: string }> => {
  if (!Number.isInteger(input.amountPaisa) || input.amountPaisa <= 0) {
    throw new Error("cashbox entry amount must be positive paisa");
  }
  entries.push(input);
  return { entryId: randomUUID() };
};

/** Stub only: open / close a property's front-desk cashbox. */
export const stubOpenCashbox = (propertyId: string) => {
  const session = open.get(propertyId) ?? { sessionId: randomUUID(), cashboxId: randomUUID() };
  open.set(propertyId, session);
  return session;
};
export const stubCloseCashbox = (propertyId: string) => open.delete(propertyId);
export const stubCashboxEntries = () => entries as readonly (typeof entries)[number][];
