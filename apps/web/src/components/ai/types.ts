import type { BriefNumbers } from "@resovia/core/ai";

export type TraceStep = { tool: string; ok: boolean; denied?: boolean };

export type DraftSummary = {
  id: string;
  kind: DraftKind;
  status: DraftStatus;
  summary: string;
  flags: string[];
};

export type DraftKind = "hk_task" | "maintenance_ticket" | "guest_reply" | "expense" | "stock_in";
export type DraftStatus = "pending" | "approved" | "rejected" | "failed";

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  trace: TraceStep[];
  createdAt: string;
  /** Only on answers given in this page view. */
  drafts?: DraftSummary[];
};

export type ConversationSummary = { id: string; title: string; lastUsedAt: string };
export type Conversation = ConversationSummary & { messages: ChatMessage[] };

export type AskResult = {
  conversationId: string;
  messageId: string;
  language: "en" | "bn" | "banglish";
  text: string;
  refused: boolean;
  failed: boolean;
  trace: TraceStep[];
  drafts: DraftSummary[];
};

export type Usage = { used: number; limit: number; reached: boolean };

export type Brief = {
  businessDate: string;
  builtAt: string | null;
  live: boolean;
  numbers: BriefNumbers;
};

export type Draft = DraftSummary & {
  source: "chat" | "guest_chat" | "receipt";
  payload: Record<string, unknown>;
  problems: { field: string; code: string }[];
  extracted: { totalsMatch?: boolean; problems?: string[] } | null;
  receiptKey: string | null;
  createdBy: string;
  createdAt: string;
  decidedAt: string | null;
  resultEntity: string | null;
  resultId: string | null;
  version: number;
  canApprove: boolean;
};

export type DraftList = { drafts: Draft[]; pendingCount: number };

export type RoomOption = { id: string; number: string };
export type StockOption = { id: string; name: string; unit: string };
export type SupplierOption = { id: string; name: string };
