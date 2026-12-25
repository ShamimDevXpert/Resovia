import { timingSafeEqual, createHash } from "node:crypto";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { featureOn, MAX_QUESTION_LENGTH, overLimit, parseLimit } from "@resovia/core/ai";
import { RECEIPT_CONTENT_TYPES, RECEIPT_MAX_BYTES } from "@resovia/core/expenses";
import {
  AiError,
  approveDraft,
  briefAccess,
  buildBriefNumbers,
  callsThisMonth,
  CashboxError,
  CommsError,
  deleteConversation,
  editDraft,
  getBrief,
  getConversation,
  getDraft,
  HkError,
  listConversations,
  listDrafts,
  OpsError,
  propertyFacts,
  rejectDraft,
  saveBrief,
  type AiActor,
} from "@resovia/db";
import { briefFor } from "@resovia/core/ai";
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { buildDueBriefs } from "../jobs/ai-brief";
import {
  askResovia,
  docsSearch,
  draftFromReceipt,
  draftGuestReply,
  type RunnerEnv,
} from "../lib/ai/runner";
import { ApiError } from "../lib/errors";
import { moduleGuard } from "../lib/module-guard";
import { body, ok, pathParam, PropertyParams, Version, View } from "../lib/ops";
import { rootDomain } from "../lib/site-config";
import { requireAuth, requireFeature, resolveTenant } from "../middleware";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

/**
 * Resovia AI. Ask, brief and drafts need `ai:use` and the plan's `ai` module;
 * approving a draft also needs the write it becomes (checked in the database
 * layer). Docs search needs only the Help module, which every plan has.
 */

const AI_STATUS: Record<AiError["code"], 403 | 404 | 409 | 422 | 429> = {
  not_found: 404,
  invalid_request: 422,
  forbidden: 403,
  transition_refused: 409,
  not_ready: 409,
  stale_version: 409,
  limit_reached: 429,
};

/** Map module errors to API errors; an approval can surface any module's refusal. */
export const runAi = async <T>(fn: () => Promise<T>): Promise<T> => {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof AiError)
      throw new ApiError(AI_STATUS[err.code], err.code, err.message, err.details);
    if (
      err instanceof OpsError ||
      err instanceof HkError ||
      err instanceof CommsError ||
      err instanceof CashboxError
    ) {
      const code = (err as { code: string }).code;
      const details = (err as { details?: unknown }).details;
      throw new ApiError(code === "not_found" ? 404 : 409, code, err.message, details);
    }
    throw err;
  }
};

const actorOf = (c: Context<AppEnv>): AiActor => ({
  tenantId: c.var.tenant.tenantId,
  userId: c.var.tenant.userId,
  permissions: c.var.tenant.permissions,
});

const envOf = (c: Context<AppEnv>): RunnerEnv => ({
  tx: c.var.tx,
  tenant: c.var.tenant,
  userName: c.var.user?.name ?? "",
});

export const aiRoutes = new OpenAPIHono<AppEnv>();

const P = "/properties/:propertyId/ai";
aiRoutes.use(`${P}/*`, ...moduleGuard({ read: "ai:use", write: "ai:use", feature: "ai" }));
aiRoutes.use("/help/docs/search", requireAuth, resolveTenant, requireFeature("help"));

const tags = ["Resovia AI"];
const DraftParams = PropertyParams.extend({ draftId: pathParam("draftId") });
const ConversationParams = PropertyParams.extend({ conversationId: pathParam("conversationId") });

/* ---------- Ask ---------- */

const AskBody = z.object({
  question: z.string().trim().min(1).max(MAX_QUESTION_LENGTH),
  conversationId: z.uuid().nullish(),
});

/**
 * POST /properties/:id/ai/ask. With `Accept: text/event-stream` the answer
 * streams as `delta` events and ends with one `done` event carrying the same
 * JSON a plain request returns (`error` instead when it fails).
 */
aiRoutes.post(`${P}/ask`, async (c) => {
  const parsed = AskBody.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success)
    throw new ApiError(422, "invalid_request", "Ask a question (up to 2,000 characters).");
  const propertyId = c.req.param("propertyId");
  const env = envOf(c);
  c.set("audit", {
    action: "ai.ask",
    entity: "ai_conversation",
    entityId: parsed.data.conversationId ?? null,
  });

  if (!(c.req.header("accept") ?? "").includes("text/event-stream")) {
    const result = await runAi(() => askResovia(env, { propertyId, ...parsed.data }));
    c.set("audit", {
      action: "ai.ask",
      entity: "ai_conversation",
      entityId: result.conversationId,
    });
    return c.json(result, 200);
  }

  c.header("cache-control", "no-store");
  c.header("x-accel-buffering", "no");
  return streamSSE(c, async (stream) => {
    try {
      const result = await runAi(() =>
        askResovia(env, {
          propertyId,
          ...parsed.data,
          onText: (delta) => {
            void stream.writeSSE({ event: "delta", data: JSON.stringify({ text: delta }) });
          },
        }),
      );
      await stream.writeSSE({ event: "done", data: JSON.stringify(result) });
    } catch (err) {
      const e =
        err instanceof ApiError
          ? err.toBody().error
          : { code: "failed", message: "Resovia AI couldn't answer just now." };
      if (!(err instanceof ApiError)) console.error("[ai] ask failed", err);
      await stream.writeSSE({ event: "error", data: JSON.stringify(e) });
    }
  });
});

/* ---------- Conversations ---------- */

aiRoutes.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/ai/conversations",
    tags,
    summary: "The member's own recent chats (kept 90 days after last use)",
    request: { params: PropertyParams },
    responses: { 200: ok(View("AiConversationList")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const list = await c.var.tx((tx) => listConversations(tx, actorOf(c), propertyId));
    return c.json({ conversations: list }, 200);
  },
);

aiRoutes.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/ai/conversations/{conversationId}",
    tags,
    summary: "One chat with its messages and which tools each answer used",
    request: { params: ConversationParams },
    responses: { 200: ok(View("AiConversation")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, conversationId } = c.req.valid("param");
    const conv = await runAi(() =>
      c.var.tx((tx) => getConversation(tx, actorOf(c), propertyId, conversationId)),
    );
    return c.json(conv, 200);
  },
);

aiRoutes.openapi(
  createRoute({
    method: "delete",
    path: "/properties/{propertyId}/ai/conversations/{conversationId}",
    tags,
    summary: "Delete one of your chats (the call log stays)",
    request: { params: ConversationParams },
    responses: { 200: ok(View("Deleted")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, conversationId } = c.req.valid("param");
    await runAi(() =>
      c.var.tx((tx) => deleteConversation(tx, actorOf(c), propertyId, conversationId)),
    );
    c.set("audit", {
      action: "ai.chat_delete",
      entity: "ai_conversation",
      entityId: conversationId,
    });
    return c.json({ deleted: true }, 200);
  },
);

/* ---------- Usage ---------- */

aiRoutes.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/ai/usage",
    tags,
    summary: "Calls used this month against the monthly limit",
    request: { params: PropertyParams },
    responses: { 200: ok(View("AiUsage")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const used = await c.var.tx(async (tx) => {
      const f = await propertyFacts(tx, propertyId);
      return callsThisMonth(tx, c.var.tenant.tenantId, f.timeZone);
    });
    const limit = parseLimit(process.env.AI_MONTHLY_CALL_LIMIT);
    return c.json({ used, limit, reached: overLimit(used, limit) }, 200);
  },
);

/* ---------- Daily brief ---------- */

const briefView = async (c: Context<AppEnv>, propertyId: string, rebuild: boolean) => {
  const t = c.var.tenant;
  const access = briefAccess({ permissions: t.permissions, features: [...t.features] });
  return c.var.tx(async (tx) => {
    const f = await propertyFacts(tx, propertyId);
    const stored = rebuild
      ? await saveBrief(tx, {
          tenantId: t.tenantId,
          propertyId,
          userId: t.userId,
          builtBy: t.userId,
        })
      : await getBrief(tx, propertyId, f.businessDate);
    const numbers =
      stored?.numbers ??
      (await buildBriefNumbers(tx, { tenantId: t.tenantId, propertyId, userId: t.userId }));
    return {
      businessDate: numbers.businessDate,
      builtAt: stored?.builtAt ?? null,
      live: !stored,
      numbers: briefFor(numbers, access),
    };
  });
};

aiRoutes.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/ai/brief",
    tags,
    summary:
      "Today's brief: arrivals, departures, dirty rooms, low stock, attendance and money (only the parts your role may see)",
    request: { params: PropertyParams },
    responses: { 200: ok(View("AiBrief")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    return c.json(await runAi(() => briefView(c, propertyId, false)), 200);
  },
);

aiRoutes.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/ai/brief/refresh",
    tags,
    summary: "Rebuild today's brief from current numbers",
    request: { params: PropertyParams },
    responses: { 200: ok(View("AiBrief")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const brief = await runAi(() => briefView(c, propertyId, true));
    c.set("audit", {
      action: "ai.brief_refresh",
      entity: "ai_brief",
      entityId: null,
      after: { businessDate: brief.businessDate },
    });
    return c.json(brief, 200);
  },
);

/* ---------- Drafts ---------- */

aiRoutes.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/ai/drafts",
    tags,
    summary: "Drafts you made or could approve; pending first",
    request: {
      params: PropertyParams,
      query: z.object({ status: z.enum(["pending", "decided", "all"]).optional() }),
    },
    responses: { 200: ok(View("AiDraftList")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { status } = c.req.valid("query");
    const data = await c.var.tx((tx) =>
      listDrafts(tx, actorOf(c), propertyId, {
        status: status === "all" ? undefined : (status ?? "pending"),
      }),
    );
    return c.json(data, 200);
  },
);

aiRoutes.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/ai/drafts/{draftId}",
    tags,
    summary: "One draft with its history",
    request: { params: DraftParams },
    responses: { 200: ok(View("AiDraft")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, draftId } = c.req.valid("param");
    const d = await runAi(() => c.var.tx((tx) => getDraft(tx, actorOf(c), propertyId, draftId)));
    return c.json(d, 200);
  },
);

aiRoutes.openapi(
  createRoute({
    method: "patch",
    path: "/properties/{propertyId}/ai/drafts/{draftId}",
    tags,
    summary: "Edit a pending draft before approving it",
    request: {
      params: DraftParams,
      ...body(
        z
          .object({
            payload: z.record(z.string(), z.unknown()),
            summary: z.string().trim().max(200).optional(),
            version: Version,
          })
          .openapi("AiDraftEdit"),
      ),
    },
    responses: { 200: ok(View("AiDraft")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, draftId } = c.req.valid("param");
    const input = c.req.valid("json");
    const d = await runAi(() =>
      c.var.tx((tx) =>
        editDraft(tx, actorOf(c), { propertyId, draftId, ...input, rootDomain: rootDomain() }),
      ),
    );
    c.set("audit", {
      action: "ai.draft_edit",
      entity: "ai_draft",
      entityId: draftId,
      after: input,
    });
    return c.json(d, 200);
  },
);

aiRoutes.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/ai/drafts/{draftId}/approve",
    tags,
    summary: "Approve a draft: the change it describes is made now, as you, with your permissions",
    request: {
      params: DraftParams,
      ...body(
        z.object({ version: Version, cashboxId: z.uuid().optional() }).openapi("AiDraftApprove"),
      ),
    },
    responses: { 200: ok(View("AiDraftApproved")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, draftId } = c.req.valid("param");
    const input = c.req.valid("json");
    const r = await runAi(() =>
      c.var.tx((tx) => approveDraft(tx, actorOf(c), { propertyId, draftId, ...input })),
    );
    c.set("audit", {
      action: "ai.draft_approve",
      entity: "ai_draft",
      entityId: draftId,
      after: { kind: r.draft.kind, result: r.result },
    });
    return c.json(r, 200);
  },
);

aiRoutes.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/ai/drafts/{draftId}/reject",
    tags,
    summary: "Reject a draft; nothing changes",
    request: {
      params: DraftParams,
      ...body(
        z
          .object({ version: Version, note: z.string().trim().max(300).nullish() })
          .openapi("AiDraftReject"),
      ),
    },
    responses: { 200: ok(View("AiDraft")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, draftId } = c.req.valid("param");
    const input = c.req.valid("json");
    const d = await runAi(() =>
      c.var.tx((tx) => rejectDraft(tx, actorOf(c), { propertyId, draftId, ...input })),
    );
    c.set("audit", {
      action: "ai.draft_reject",
      entity: "ai_draft",
      entityId: draftId,
      after: input,
    });
    return c.json(d, 200);
  },
);

/* ---------- Guest reply and receipts ---------- */

aiRoutes.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/ai/guest-reply",
    tags,
    summary:
      "Draft a reply to a booking's guest chat. The guest's text is data only; the reply waits for approval",
    request: {
      params: PropertyParams,
      ...body(z.object({ bookingId: z.uuid() }).openapi("AiGuestReplyRequest")),
    },
    responses: { 201: ok(View("AiDraftSummary"), "Drafted"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { bookingId } = c.req.valid("json");
    if (!featureOn(c.var.tenant.features, "guests"))
      throw new ApiError(403, "feature_not_in_plan", "Guests & Chat isn't on this plan.");
    const d = await runAi(() => draftGuestReply(envOf(c), { propertyId, bookingId }));
    c.set("audit", {
      action: "ai.guest_reply_draft",
      entity: "ai_draft",
      entityId: d.id,
      after: { bookingId },
    });
    return c.json(d, 201);
  },
);

const MAX_B64 = Math.ceil((RECEIPT_MAX_BYTES * 4) / 3) + 4;

aiRoutes.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/ai/receipts",
    tags,
    summary:
      "Read a receipt photo into an expense or stock-in draft. Nothing is recorded until someone approves it",
    request: {
      params: PropertyParams,
      ...body(
        z
          .object({
            target: z.enum(["expense", "stock_in"]),
            contentType: z.enum(RECEIPT_CONTENT_TYPES),
            dataBase64: z.string().min(16).max(MAX_B64),
          })
          .openapi("AiReceiptUpload"),
      ),
    },
    responses: { 201: ok(View("AiReceiptDraft"), "Drafted"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const data = Uint8Array.from(Buffer.from(input.dataBase64, "base64"));
    if (data.byteLength === 0 || data.byteLength > RECEIPT_MAX_BYTES)
      throw new ApiError(422, "invalid_request", "The file must be under 10 MB.");
    const d = await runAi(() =>
      draftFromReceipt(envOf(c), {
        propertyId,
        target: input.target,
        contentType: input.contentType,
        data,
      }),
    );
    c.set("audit", {
      action: "ai.receipt_draft",
      entity: "ai_draft",
      entityId: d.id,
      after: { target: input.target, bytes: data.byteLength },
    });
    return c.json(d, 201);
  },
);

/* ---------- Docs search (every plan) ---------- */

aiRoutes.openapi(
  createRoute({
    method: "get",
    path: "/help/docs/search",
    tags: ["Help"],
    summary: "Search the how-to guides (the same text as /llms-full.txt)",
    request: { query: z.object({ q: z.string().trim().min(2).max(200) }) },
    responses: { 200: ok(View("DocSearch")), ...errorResponses },
  }),
  (c) => c.json({ results: docsSearch(c.req.valid("query").q) }, 200),
);

/* ---------- Brief schedule without Inngest ---------- */

const digest = (v: string) => createHash("sha256").update(v).digest();

/** POST /cron/ai-brief with x-cron-secret = AI_BRIEF_CRON_SECRET (or as a platform admin). */
export const aiCron = new OpenAPIHono<AppEnv>();
aiCron.post("/cron/ai-brief", async (c) => {
  const secret = process.env.AI_BRIEF_CRON_SECRET;
  const given = c.req.header("x-cron-secret");
  const byCron = Boolean(secret && given) && timingSafeEqual(digest(given!), digest(secret!));
  if (!byCron && !c.get("user")?.isPlatformAdmin)
    throw new ApiError(404, "not_found", "No such endpoint.");
  return c.json(await buildDueBriefs(), 200);
});
