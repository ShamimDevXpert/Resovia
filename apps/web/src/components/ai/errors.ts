import type { MessageKey } from "@/i18n";
import type { useT } from "@/i18n/client";
import type { ApiResult } from "../rooms-rates/client-api";

/** A failed AI call in the reader's language when we know the code, else the server's sentence. */
export const aiError = (
  t: ReturnType<typeof useT>,
  res: Extract<ApiResult<unknown>, { ok: false }>,
) => {
  const key = `ai.errors.${res.code}` as MessageKey;
  const translated = t(key);
  return translated === key ? res.message : translated;
};
