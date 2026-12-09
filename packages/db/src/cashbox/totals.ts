import { sessionTotals, type CashCategory, type SessionTotals } from "@resovia/core/cashbox";
import { eq, inArray } from "drizzle-orm";
import type { Tx } from "../client";
import { cashboxEntries } from "../schema/cashbox";

const entriesOf = (tx: Tx, sessionIds: string[]) =>
  sessionIds.length === 0
    ? Promise.resolve([])
    : tx
        .select({
          sessionId: cashboxEntries.sessionId,
          direction: cashboxEntries.direction,
          category: cashboxEntries.category,
          amountPaisa: cashboxEntries.amountPaisa,
        })
        .from(cashboxEntries)
        .where(
          sessionIds.length === 1
            ? eq(cashboxEntries.sessionId, sessionIds[0]!)
            : inArray(cashboxEntries.sessionId, sessionIds),
        );

/** Float + in − out and the category breakdown for each session. */
export const totalsForSessions = async (
  tx: Tx,
  sessions: { id: string; openingFloatPaisa: number }[],
): Promise<Map<string, SessionTotals>> => {
  const rows = await entriesOf(
    tx,
    sessions.map((s) => s.id),
  );
  const out = new Map<string, SessionTotals>();
  for (const s of sessions) {
    const mine = rows
      .filter((r) => r.sessionId === s.id)
      .map((r) => ({ ...r, category: r.category as CashCategory }));
    out.set(s.id, sessionTotals(s.openingFloatPaisa, mine));
  }
  return out;
};

export const expectedForSession = async (
  tx: Tx,
  sessionId: string,
  openingFloatPaisa: number,
): Promise<number> =>
  (await totalsForSessions(tx, [{ id: sessionId, openingFloatPaisa }])).get(sessionId)!
    .expectedPaisa;
