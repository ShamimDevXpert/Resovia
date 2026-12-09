import { CHAT_RETENTION_DAYS, type AiLanguage } from "@resovia/core/ai";
import { and, asc, desc, eq, lt, sql } from "drizzle-orm";
import type { Tx } from "../client";
import { aiConversations, aiMessages, type AiTraceStep } from "../schema/ai";
import type { AiActor } from "./common";
import { AiError } from "./errors";

/** A member's chats are their own: every read filters by user as well as tenant (RLS). */

export const startConversation = async (
  tx: Tx,
  actor: AiActor,
  input: { propertyId: string; title: string; language: AiLanguage },
) => {
  const title = input.title.replace(/\s+/g, " ").trim().slice(0, 80) || "Chat";
  const [row] = await tx
    .insert(aiConversations)
    .values({
      tenantId: actor.tenantId,
      propertyId: input.propertyId,
      userId: actor.userId,
      title,
      language: input.language,
    })
    .returning();
  return row!;
};

export const getConversation = async (
  tx: Tx,
  actor: AiActor,
  propertyId: string,
  conversationId: string,
) => {
  const [row] = await tx
    .select()
    .from(aiConversations)
    .where(
      and(
        eq(aiConversations.id, conversationId),
        eq(aiConversations.propertyId, propertyId),
        eq(aiConversations.userId, actor.userId),
      ),
    );
  if (!row) throw new AiError("not_found", "Chat not found.");
  const messages = await tx
    .select()
    .from(aiMessages)
    .where(eq(aiMessages.conversationId, row.id))
    .orderBy(asc(aiMessages.createdAt), asc(aiMessages.id));
  return { ...row, messages };
};

export const listConversations = (tx: Tx, actor: AiActor, propertyId: string) =>
  tx
    .select()
    .from(aiConversations)
    .where(
      and(eq(aiConversations.propertyId, propertyId), eq(aiConversations.userId, actor.userId)),
    )
    .orderBy(desc(aiConversations.lastUsedAt))
    .limit(50);

export const appendMessage = async (
  tx: Tx,
  actor: AiActor,
  input: {
    conversationId: string;
    role: "user" | "assistant";
    content: string;
    trace?: AiTraceStep[];
    aiCallId?: string | null;
  },
) => {
  const [row] = await tx
    .insert(aiMessages)
    .values({
      tenantId: actor.tenantId,
      conversationId: input.conversationId,
      role: input.role,
      content: input.content.slice(0, 20000),
      trace: input.trace ?? [],
      aiCallId: input.aiCallId ?? null,
    })
    .returning();
  await tx
    .update(aiConversations)
    .set({ lastUsedAt: sql`now()` })
    .where(eq(aiConversations.id, input.conversationId));
  return row!;
};

export const deleteConversation = async (
  tx: Tx,
  actor: AiActor,
  propertyId: string,
  conversationId: string,
) => {
  const gone = await tx
    .delete(aiConversations)
    .where(
      and(
        eq(aiConversations.id, conversationId),
        eq(aiConversations.propertyId, propertyId),
        eq(aiConversations.userId, actor.userId),
      ),
    )
    .returning({ id: aiConversations.id });
  if (gone.length === 0) throw new AiError("not_found", "Chat not found.");
};

/** Retention: chats unused for CHAT_RETENTION_DAYS go; ai_calls metadata stays. */
export const pruneConversations = async (tx: Tx, now = new Date()) => {
  const cutoff = new Date(now.getTime() - CHAT_RETENTION_DAYS * 86_400_000);
  const gone = await tx
    .delete(aiConversations)
    .where(lt(aiConversations.lastUsedAt, cutoff))
    .returning({ id: aiConversations.id });
  return gone.length;
};
