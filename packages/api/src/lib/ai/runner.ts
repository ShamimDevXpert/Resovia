import { randomUUID } from "node:crypto";
import type { Feature } from "@resovia/core";
import {
  contextBlock,
  detectLanguage,
  docHref,
  DRAFT_RULES,
  featureOn,
  GUEST_REPLY_TASK,
  hasPermission,
  MAX_TOOL_ROUNDS,
  matchStockItem,
  overLimit,
  parseLimit,
  parseReceipt,
  proposalAllowed,
  RECEIPT_SCHEMA,
  RECEIPT_TASK,
  receiptToExpense,
  receiptToStockIn,
  searchDocs,
  splitDocs,
  SYSTEM_PROMPT,
  toolAllowed,
  toolsFor,
  type AiLanguage,
  type DocSection,
  type ToolScope,
} from "@resovia/core/ai";
import { receiptKeyPrefix, type ReceiptContentType } from "@resovia/core/expenses";
import {
  AiError,
  appendMessage,
  callsThisMonth,
  createDraft,
  getConversation,
  listStockItems,
  listSuppliers,
  logAiCall,
  propertyFacts,
  pruneConversations,
  runReadTool,
  startConversation,
  type AiActor,
  type AiCallKind,
  type AiTraceStep,
  type DraftRow,
  type PropertyFacts,
  type Tx,
} from "@resovia/db";
import { PUBLIC_MODULE_DOCS } from "../docs";
import { getObjectStorage, storageConfigured } from "../r2";
import { rootDomain } from "../site-config";
import type { TenantState } from "../../types";
import { getAiDriver, type ChatTurn, type ModelTool, type ToolOutcome, type Usage } from "./driver";

/**
 * Runs one assistant request for one member. The model only ever sees the
 * tools this member's role and plan allow; every tool call is checked again
 * here and runs in its own tenant transaction (RLS). Nothing is held open
 * while the model thinks. Every call is logged, refused or not.
 */

export type RunnerEnv = {
  tx: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
  tenant: TenantState;
  userName: string;
};

const HISTORY_TURNS = 20;

let sections: DocSection[] | null = null;
export const docSections = () => (sections ??= splitDocs(PUBLIC_MODULE_DOCS));

export const docsSearch = (query: string) =>
  searchDocs(docSections(), query).map((h) => ({
    module: h.moduleId,
    title: h.heading && h.heading !== h.title ? `${h.title} › ${h.heading}` : h.title,
    href: docHref(h),
    excerpt: h.text.replace(/\s+/g, " ").trim().slice(0, 600),
  }));

const actorOf = (env: RunnerEnv): AiActor => ({
  tenantId: env.tenant.tenantId,
  userId: env.tenant.userId,
  permissions: env.tenant.permissions,
});

const scopeOf = (env: RunnerEnv, guestData = false): ToolScope => ({
  permissions: env.tenant.permissions,
  features: env.tenant.features,
  guestData,
});

const monthlyLimit = () => parseLimit(process.env.AI_MONTHLY_CALL_LIMIT);

/**
 * Load the property and refuse when the tenant has used its calls for the
 * month. The refusal is logged in its own transaction so it survives the error.
 */
const factsWithinLimit = async (env: RunnerEnv, propertyId: string, kind: AiCallKind) => {
  const { facts, over } = await env.tx(async (tx) => {
    const f = await propertyFacts(tx, propertyId);
    const used = await callsThisMonth(tx, env.tenant.tenantId, f.timeZone);
    return { facts: f, over: overLimit(used, monthlyLimit()) };
  });
  if (!over) return facts;
  await env.tx((tx) =>
    logAiCall(tx, {
      tenantId: env.tenant.tenantId,
      propertyId: facts.id,
      userId: env.tenant.userId,
      kind,
      provider: getAiDriver().provider,
      model: getAiDriver().model,
      outcome: "limit",
    }),
  );
  throw new AiError(
    "limit_reached",
    "This month's Resovia AI limit is used up. It resets on the 1st.",
  );
};

const errText = (err: unknown) =>
  err instanceof AiError
    ? JSON.stringify({ error: err.code, message: err.message, details: err.details ?? null })
    : JSON.stringify({ error: "failed", message: "The tool failed." });

type LoopInput = {
  propertyId: string;
  facts: PropertyFacts;
  question: string;
  language: AiLanguage;
  history: ChatTurn[];
  guestData: boolean;
  conversationId: string | null;
  onText?: (delta: string) => void;
};

type LoopResult = {
  text: string;
  refused: boolean;
  stopReason: string | null;
  usage: Usage;
  model: string;
  latencyMs: number;
  trace: AiTraceStep[];
  denied: string[];
  drafts: DraftRow[];
  error: string | null;
};

const runLoop = async (env: RunnerEnv, input: LoopInput): Promise<LoopResult> => {
  const scope = scopeOf(env, input.guestData);
  const actor = actorOf(env);
  const trace: AiTraceStep[] = [];
  const denied: string[] = [];
  const drafts: DraftRow[] = [];
  const tools: ModelTool[] = toolsFor(scope).map((t) => ({
    name: t.name,
    description: t.description,
    input_schema: t.input,
  }));

  const callTool = async (name: string, raw: unknown): Promise<ToolOutcome> => {
    if (!toolAllowed(scope, name)) {
      denied.push(name);
      trace.push({ tool: name, ok: false, denied: true });
      return {
        ok: false,
        content: JSON.stringify({
          error: "forbidden",
          message: "This tool isn't available to this user.",
        }),
      };
    }
    const args = (raw ?? {}) as Record<string, unknown>;
    try {
      let result: unknown;
      if (name === "search_docs") {
        result = { results: docsSearch(String(args.query ?? "")) };
      } else if (name === "propose_draft") {
        const kind = String(args.kind ?? "");
        if (!proposalAllowed(scope, kind)) {
          denied.push(`propose_draft:${kind}`);
          trace.push({ tool: name, ok: false, denied: true });
          return {
            ok: false,
            content: JSON.stringify({
              error: "forbidden",
              message: "This user can't create that kind of draft.",
            }),
          };
        }
        const draft = await env.tx((tx) =>
          createDraft(tx, actor, {
            propertyId: input.propertyId,
            kind,
            source: input.guestData ? "guest_chat" : "chat",
            summary: String(args.summary ?? ""),
            payload: args.payload,
            conversationId: input.conversationId,
            rootDomain: rootDomain(),
          }),
        );
        drafts.push(draft);
        result = {
          draftId: draft.id,
          status: draft.status,
          flags: draft.flags,
          problems: draft.problems,
        };
      } else {
        result = await env.tx((tx) =>
          runReadTool(
            tx,
            { ...actor, propertyId: input.propertyId, features: [...env.tenant.features] },
            name,
            args,
          ),
        );
      }
      trace.push({ tool: name, ok: true });
      return { ok: true, content: JSON.stringify(result) };
    } catch (err) {
      trace.push({ tool: name, ok: false });
      if (!(err instanceof AiError)) console.error("[ai] tool failed", name, err);
      return { ok: false, content: errText(err) };
    }
  };

  const driver = getAiDriver();
  const started = Date.now();
  try {
    const res = await driver.chat({
      system: SYSTEM_PROMPT,
      context: contextBlock({
        propertyName: input.facts.name,
        businessDate: input.facts.businessDate,
        timeZone: input.facts.timeZone,
        role: env.tenant.role,
        userName: env.userName,
        language: input.language,
      }),
      history: input.history,
      question: input.question,
      language: input.language,
      tools,
      effort: "low",
      maxRounds: MAX_TOOL_ROUNDS,
      callTool,
      onText: input.onText,
    });
    return {
      text: res.text,
      refused: res.refused,
      stopReason: res.stopReason,
      usage: res.usage,
      model: res.model,
      latencyMs: Date.now() - started,
      trace,
      denied,
      drafts,
      error: null,
    };
  } catch (err) {
    console.error("[ai] model call failed", err);
    const status = (err as { status?: number }).status;
    return {
      text: "",
      refused: false,
      stopReason: null,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      model: driver.model,
      latencyMs: Date.now() - started,
      trace,
      denied,
      drafts,
      error: status ? `http_${status}` : "model_error",
    };
  }
};

const logLoop = (
  tx: Tx,
  env: RunnerEnv,
  facts: PropertyFacts,
  kind: AiCallKind,
  r: LoopResult,
  conversationId: string | null,
) =>
  logAiCall(tx, {
    tenantId: env.tenant.tenantId,
    propertyId: facts.id,
    userId: env.tenant.userId,
    conversationId,
    kind,
    provider: getAiDriver().provider,
    model: r.model,
    inputTokens: r.usage.inputTokens,
    outputTokens: r.usage.outputTokens,
    cacheReadTokens: r.usage.cacheReadTokens,
    cacheWriteTokens: r.usage.cacheWriteTokens,
    latencyMs: r.latencyMs,
    stopReason: r.stopReason,
    tools: r.trace.filter((t) => !t.denied).map((t) => t.tool),
    deniedTools: r.denied,
    outcome: r.error ? "error" : r.refused ? "refused" : "ok",
    errorCode: r.error,
  });

const REFUSED: Record<"en" | "bn", string> = {
  en: "I can't help with that request.",
  bn: "এই অনুরোধে আমি সাহায্য করতে পারছি না।",
};
const FAILED: Record<"en" | "bn", string> = {
  en: "Resovia AI couldn't answer just now. Please try again in a minute.",
  bn: "Resovia AI এই মুহূর্তে উত্তর দিতে পারেনি। এক মিনিট পরে আবার চেষ্টা করুন।",
};
const ui = (l: AiLanguage) => (l === "bn" ? "bn" : "en");

const draftView = (d: DraftRow) => ({
  id: d.id,
  kind: d.kind,
  status: d.status,
  summary: d.summary,
  flags: d.flags,
});

/* ---------- Ask Resovia ---------- */

export type AskInput = {
  propertyId: string;
  question: string;
  conversationId?: string | null;
  onText?: (delta: string) => void;
};

export const askResovia = async (env: RunnerEnv, input: AskInput) => {
  const question = input.question.trim();
  const language = detectLanguage(question);
  const actor = actorOf(env);

  const facts = await factsWithinLimit(env, input.propertyId, "ask");
  const { conversationId, history } = await env.tx(async (tx) => {
    // Retention: this business's chats unused for 90 days go (the call log stays).
    await pruneConversations(tx);
    let id = input.conversationId ?? null;
    let turns: ChatTurn[] = [];
    if (id) {
      const conv = await getConversation(tx, actor, input.propertyId, id);
      turns = conv.messages
        .filter((m) => m.content.trim())
        .slice(-HISTORY_TURNS)
        .map((m) => ({ role: m.role as ChatTurn["role"], content: m.content }));
    } else {
      id = (
        await startConversation(tx, actor, {
          propertyId: input.propertyId,
          title: question,
          language,
        })
      ).id;
    }
    await appendMessage(tx, actor, { conversationId: id, role: "user", content: question });
    return { conversationId: id, history: turns };
  });

  const r = await runLoop(env, {
    propertyId: input.propertyId,
    facts,
    question,
    language,
    history,
    guestData: false,
    conversationId,
    onText: input.onText,
  });
  const text = r.error
    ? FAILED[ui(language)]
    : r.refused && !r.text.trim()
      ? REFUSED[ui(language)]
      : r.text;

  const saved = await env.tx(async (tx) => {
    const callId = await logLoop(tx, env, facts, "ask", r, conversationId);
    return appendMessage(tx, actor, {
      conversationId,
      role: "assistant",
      content: text,
      trace: r.trace,
      aiCallId: callId,
    });
  });

  return {
    conversationId,
    messageId: saved.id,
    language,
    text,
    refused: r.refused,
    failed: Boolean(r.error),
    trace: r.trace,
    drafts: r.drafts.map(draftView),
  };
};

/* ---------- Guest reply ---------- */

export const draftGuestReply = async (
  env: RunnerEnv,
  input: { propertyId: string; bookingId: string },
) => {
  if (!hasPermission(env.tenant.permissions, DRAFT_RULES.guest_reply.permission))
    throw new AiError("forbidden", "You can't reply to guests.");
  const facts = await factsWithinLimit(env, input.propertyId, "guest_reply");
  const r = await runLoop(env, {
    propertyId: input.propertyId,
    facts,
    // The booking id is ours, not the guest's; the guest's words only arrive through guest_chat, wrapped.
    question: `${GUEST_REPLY_TASK}\nBooking: ${input.bookingId}`,
    language: "en",
    history: [],
    guestData: true,
    conversationId: null,
    onText: undefined,
  });
  await env.tx((tx) => logLoop(tx, env, facts, "guest_reply", r, null));
  if (r.error) throw new AiError("invalid_request", FAILED.en);
  const draft = r.drafts.find((d) => d.kind === "guest_reply");
  if (!draft)
    throw new AiError(
      "invalid_request",
      r.refused ? REFUSED.en : "No reply was drafted. Try again.",
    );
  return draftView(draft);
};

/* ---------- Receipts ---------- */

export type ReceiptInput = {
  propertyId: string;
  target: "expense" | "stock_in";
  contentType: ReceiptContentType;
  data: Uint8Array;
};

const receiptFeature = (t: ReceiptInput["target"]): Feature => DRAFT_RULES[t].feature;

export const draftFromReceipt = async (env: RunnerEnv, input: ReceiptInput) => {
  const rule = DRAFT_RULES[input.target];
  if (!hasPermission(env.tenant.permissions, rule.permission))
    throw new AiError("forbidden", "Your role can't record this.");
  if (!featureOn(env.tenant.features, receiptFeature(input.target)))
    throw new AiError("forbidden", "Your plan doesn't include this module.");
  const actor = actorOf(env);

  const facts = await factsWithinLimit(env, input.propertyId, "receipt");
  const { items, suppliers } = await env.tx(async (tx) => {
    const stock =
      input.target === "stock_in" ? (await listStockItems(tx, input.propertyId)).items : [];
    const sup = await listSuppliers(tx, input.propertyId);
    return { items: stock, suppliers: sup.filter((s) => s.isActive) };
  });

  const driver = getAiDriver();
  const started = Date.now();
  let result: Awaited<ReturnType<typeof driver.readReceipt>> | null = null;
  let error: string | null = null;
  try {
    result = await driver.readReceipt({
      instructions: RECEIPT_TASK,
      mediaType: input.contentType,
      dataBase64: Buffer.from(input.data).toString("base64"),
      schema: RECEIPT_SCHEMA,
    });
  } catch (err) {
    console.error("[ai] receipt read failed", err);
    const status = (err as { status?: number }).status;
    error = status ? `http_${status}` : "model_error";
  }

  // Keep the photo with the draft when storage is set up; the draft works without it.
  let receiptKey: string | null = null;
  const store = result?.receipt && storageConfigured() ? getObjectStorage() : null;
  if (store?.put) {
    receiptKey = `${receiptKeyPrefix(env.tenant.tenantId, input.propertyId)}${randomUUID()}`;
    await store.put(receiptKey, input.data, input.contentType);
  }

  return env.tx(async (tx) => {
    const callId = await logAiCall(tx, {
      tenantId: env.tenant.tenantId,
      propertyId: facts.id,
      userId: env.tenant.userId,
      kind: "receipt",
      provider: driver.provider,
      model: result?.model ?? driver.model,
      inputTokens: result?.usage.inputTokens,
      outputTokens: result?.usage.outputTokens,
      cacheReadTokens: result?.usage.cacheReadTokens,
      cacheWriteTokens: result?.usage.cacheWriteTokens,
      latencyMs: Date.now() - started,
      outcome: error ? "error" : result?.refused ? "refused" : "ok",
      errorCode: error ?? (result && !result.receipt && !result.refused ? "unreadable" : null),
    });
    if (error) throw new AiError("invalid_request", FAILED.en);
    if (!result?.receipt)
      throw new AiError("invalid_request", "The receipt couldn't be read. Try a clearer photo.");

    const parsed = parseReceipt(result.receipt);
    const ref = receiptKey ? { key: receiptKey, contentType: input.contentType } : null;
    const supplier = parsed.merchant ? matchStockItem(parsed.merchant, suppliers) : null;
    const payload =
      input.target === "expense"
        ? {
            ...receiptToExpense(parsed, {
              receipt: ref!,
              today: facts.businessDate,
              supplierId: supplier?.id,
            }),
            receipt: ref,
          }
        : {
            ...receiptToStockIn(parsed, {
              receipt: ref!,
              items: items.map((i) => ({ id: i.id, name: i.name, nameBn: i.nameBn })),
              supplierId: supplier?.id,
            }),
            receipt: ref,
          };
    const summary =
      input.target === "expense"
        ? `Expense: ${parsed.merchant ?? "receipt"}`
        : `Stock in: ${parsed.lines.length} line${parsed.lines.length === 1 ? "" : "s"}${parsed.merchant ? ` from ${parsed.merchant}` : ""}`;
    const draft = await createDraft(tx, actor, {
      propertyId: input.propertyId,
      kind: input.target,
      source: "receipt",
      summary,
      payload,
      extracted: { ...parsed },
      aiCallId: callId,
      receiptKey,
      rootDomain: rootDomain(),
    });
    return {
      ...draftView(draft),
      receiptStored: Boolean(receiptKey),
      totalsMatch: parsed.totalsMatch,
      readProblems: parsed.problems,
    };
  });
};
