import type { AiLanguage, RawReceipt } from "@resovia/core/ai";
import { anthropicDriver } from "./anthropic";
import { mockDriver } from "./mock";

/**
 * A driver talks to a model. The runner owns permissions, transactions and
 * logging; the driver only runs the conversation and calls `callTool`, which
 * the runner implements (and which refuses anything the member may not do).
 */

export type ModelTool = {
  name: string;
  description: string;
  input_schema: { type: "object"; properties: Record<string, unknown>; [k: string]: unknown };
};

export type ChatTurn = { role: "user" | "assistant"; content: string };

export type ToolOutcome = { ok: boolean; content: string };

export type Usage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
};

export type ChatRequest = {
  system: string;
  context: string;
  history: ChatTurn[];
  question: string;
  language: AiLanguage;
  tools: ModelTool[];
  effort: "low" | "medium" | "high";
  maxRounds: number;
  callTool: (name: string, input: unknown) => Promise<ToolOutcome>;
  onText?: (delta: string) => void;
};

export type ChatResult = {
  text: string;
  stopReason: string | null;
  refused: boolean;
  usage: Usage;
  model: string;
};

export type ReceiptRequest = {
  instructions: string;
  mediaType: "image/jpeg" | "image/png" | "image/webp" | "application/pdf";
  dataBase64: string;
  schema: Record<string, unknown>;
};

export type ReceiptResult = {
  receipt: RawReceipt | null;
  refused: boolean;
  usage: Usage;
  model: string;
};

export type AiDriver = {
  provider: "anthropic" | "mock";
  model: string;
  chat: (req: ChatRequest) => Promise<ChatResult>;
  readReceipt: (req: ReceiptRequest) => Promise<ReceiptResult>;
};

export const DEFAULT_MODEL = "claude-opus-5-5";

export const zeroUsage = (): Usage => ({
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});

let override: AiDriver | null = null;
/** Tests swap in their own scripted driver. */
export const setAiDriver = (d: AiDriver | null) => {
  override = d;
};

/**
 * AI_PROVIDER=anthropic uses Claude (needs ANTHROPIC_API_KEY); anything else,
 * or no key outside production, uses the scripted mock so dev and tests run
 * without a model.
 */
export const getAiDriver = (): AiDriver => {
  if (override) return override;
  const provider =
    process.env.AI_PROVIDER ?? (process.env.NODE_ENV === "production" ? "anthropic" : "mock");
  if (provider === "anthropic") return anthropicDriver(process.env.AI_MODEL || DEFAULT_MODEL);
  return mockDriver;
};
