import Anthropic from "@anthropic-ai/sdk";
import type {
  BetaContentBlockParam,
  BetaMessage,
  BetaMessageParam,
  BetaTextBlockParam,
  BetaToolResultBlockParam,
  BetaToolUnion,
} from "@anthropic-ai/sdk/resources/beta/messages/messages";
import type { RawReceipt } from "@resovia/core/ai";
import type {
  AiDriver,
  ChatRequest,
  ChatResult,
  ReceiptRequest,
  ReceiptResult,
  Usage,
} from "./driver";
import { zeroUsage } from "./driver";

/**
 * Claude driver. Our own tool loop (not a hosted agent): every tool call comes
 * back to `callTool`, which runs inside the member's tenant transaction with
 * their permissions, so the model never touches data the member can't see.
 */

const BETAS = ["server-side-fallback-2026-07-01"];
const CHAT_MAX_TOKENS = 16000;
const RECEIPT_MAX_TOKENS = 8000;

let client: Anthropic | null = null;
const getClient = () => {
  client ??= new Anthropic();
  return client;
};

const addUsage = (u: Usage, m: BetaMessage) => {
  u.inputTokens += m.usage.input_tokens ?? 0;
  u.outputTokens += m.usage.output_tokens ?? 0;
  u.cacheReadTokens += m.usage.cache_read_input_tokens ?? 0;
  u.cacheWriteTokens += m.usage.cache_creation_input_tokens ?? 0;
};

const textOf = (m: BetaMessage) =>
  m.content
    .filter((b) => b.type === "text")
    .map((b) => (b as { text: string }).text)
    .join("");

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const chat = (model: string) =>
  async function chat(req: ChatRequest): Promise<ChatResult> {
    const usage = zeroUsage();
    // The fixed instructions are cached; tenant facts change per request and go after the breakpoint.
    const system: BetaTextBlockParam[] = [
      { type: "text", text: req.system, cache_control: { type: "ephemeral" } },
      { type: "text", text: req.context },
    ];
    const tools: BetaToolUnion[] = req.tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.input_schema,
      eager_input_streaming: true,
    }));
    const messages: BetaMessageParam[] = [
      ...req.history.map((h) => ({ role: h.role, content: h.content })),
      { role: "user", content: req.question },
    ];

    let text = "";
    let last: BetaMessage | null = null;
    for (let round = 0; round <= req.maxRounds; round++) {
      // On the last round tools are withdrawn, so the model must answer with what it has.
      const finalRound = round === req.maxRounds;
      const stream = getClient().beta.messages.stream({
        model,
        max_tokens: CHAT_MAX_TOKENS,
        betas: BETAS,
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: req.effort },
        system,
        messages,
        ...(finalRound || tools.length === 0 ? {} : { tools }),
      });
      if (req.onText) stream.on("text", (delta) => req.onText?.(delta));
      const msg = await stream.finalMessage();
      last = msg;
      addUsage(usage, msg);
      text += textOf(msg);

      if (msg.stop_reason === "refusal") {
        return { text, stopReason: "refusal", refused: true, usage, model: msg.model };
      }
      if (msg.stop_reason !== "tool_use") break;

      const results: BetaToolResultBlockParam[] = [];
      for (const block of msg.content) {
        if (block.type !== "tool_use") continue;
        // Inputs stream eagerly, so a truncated input can arrive; never run one that isn't an object.
        if (!isPlainObject(block.input)) {
          results.push({
            type: "tool_result",
            tool_use_id: block.id,
            is_error: true,
            content: "INVALID_JSON: the tool input was not a JSON object. Call the tool again.",
          });
          continue;
        }
        const out = await req.callTool(block.name, block.input);
        results.push({
          type: "tool_result",
          tool_use_id: block.id,
          is_error: !out.ok,
          content: out.content,
        });
      }
      messages.push({ role: "assistant", content: msg.content as BetaContentBlockParam[] });
      messages.push({ role: "user", content: results });
      if (text && !text.endsWith("\n")) {
        text += "\n";
        req.onText?.("\n");
      }
    }
    return {
      text,
      stopReason: last?.stop_reason ?? null,
      refused: false,
      usage,
      model: last?.model ?? model,
    };
  };

const readReceipt = (model: string) =>
  async function readReceipt(req: ReceiptRequest): Promise<ReceiptResult> {
    const usage = zeroUsage();
    const source = { type: "base64" as const, media_type: req.mediaType, data: req.dataBase64 };
    const fileBlock: BetaContentBlockParam =
      req.mediaType === "application/pdf"
        ? { type: "document", source: { ...source, media_type: "application/pdf" } }
        : { type: "image", source: { ...source, media_type: req.mediaType } };
    const msg = await getClient()
      .beta.messages.stream({
        model,
        max_tokens: RECEIPT_MAX_TOKENS,
        betas: BETAS,
        fallbacks: "default",
        thinking: { type: "adaptive" },
        output_config: { effort: "medium", format: { type: "json_schema", schema: req.schema } },
        messages: [
          { role: "user", content: [fileBlock, { type: "text", text: req.instructions }] },
        ],
      })
      .finalMessage();
    addUsage(usage, msg);
    if (msg.stop_reason === "refusal")
      return { receipt: null, refused: true, usage, model: msg.model };
    let receipt: RawReceipt | null;
    try {
      receipt = JSON.parse(textOf(msg)) as RawReceipt;
    } catch {
      receipt = null;
    }
    return { receipt, refused: false, usage, model: msg.model };
  };

export const anthropicDriver = (model: string): AiDriver => ({
  provider: "anthropic",
  model,
  chat: chat(model),
  readReceipt: readReceipt(model),
});
