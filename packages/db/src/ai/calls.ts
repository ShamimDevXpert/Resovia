import { monthStart } from "@resovia/core/ai";
import { and, count, desc, eq, gte, ne } from "drizzle-orm";
import type { Tx } from "../client";
import { aiCalls, type AiCallKind, type AiCallOutcome } from "../schema/ai";

/** One append-only row per model call: who, what, tokens, time, outcome. */
export type AiCallLog = {
  tenantId: string;
  propertyId: string | null;
  userId: string | null;
  conversationId?: string | null;
  kind: AiCallKind;
  provider: string;
  model: string;
  inputTokens?: number;
  outputTokens?: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
  latencyMs?: number;
  stopReason?: string | null;
  tools?: string[];
  deniedTools?: string[];
  outcome: AiCallOutcome;
  errorCode?: string | null;
};

export const logAiCall = async (tx: Tx, log: AiCallLog) => {
  const [row] = await tx
    .insert(aiCalls)
    .values({
      ...log,
      inputTokens: log.inputTokens ?? 0,
      outputTokens: log.outputTokens ?? 0,
      cacheReadTokens: log.cacheReadTokens ?? 0,
      cacheWriteTokens: log.cacheWriteTokens ?? 0,
      latencyMs: Math.max(0, Math.round(log.latencyMs ?? 0)),
      tools: log.tools ?? [],
      deniedTools: log.deniedTools ?? [],
    })
    .returning({ id: aiCalls.id });
  return row!.id;
};

/** Calls this tenant made this calendar month (property time zone), for the cap. */
export const callsThisMonth = async (
  tx: Tx,
  tenantId: string,
  timeZone: string,
  now = new Date(),
) => {
  const [r] = await tx
    .select({ c: count() })
    .from(aiCalls)
    .where(
      and(
        eq(aiCalls.tenantId, tenantId),
        gte(aiCalls.createdAt, monthStart(now, timeZone)),
        // Calls refused by the cap itself don't count against it.
        ne(aiCalls.outcome, "limit"),
      ),
    );
  return r?.c ?? 0;
};

export const recentCalls = (tx: Tx, tenantId: string, limit = 50) =>
  tx
    .select()
    .from(aiCalls)
    .where(eq(aiCalls.tenantId, tenantId))
    .orderBy(desc(aiCalls.createdAt))
    .limit(limit);
