import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, NetworkError } from "./api";
import { readCache, writeCache } from "./cache";
import { useT } from "./i18n";
import type { SubmitResult } from "./queue/core";
import { useSession } from "./session";
import { useToast } from "../components/toast";

export type Loaded<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
  /** When the shown data came from the phone's cache (offline), its age. */
  savedAt: number | null;
  reload: () => Promise<void>;
};

/**
 * GET a path for the current business. Shows the cached copy at once, then
 * the fresh one; offline it keeps the cached copy and says how old it is.
 * Reloads when the screen regains focus and after queued writes sync.
 */
export function useApi<T>(
  path: string | null,
  query?: Record<string, string | number | undefined | null>,
): Loaded<T> {
  const { api, tenantId, syncTick } = useSession();
  const t = useT();
  const q = JSON.stringify(query ?? {});
  const key = path ? `${tenantId}:${path}?${q}` : null;
  const [state, setState] = useState<Omit<Loaded<T>, "reload">>(() => {
    const cached = key ? readCache<T>(key) : null;
    return {
      data: cached?.value ?? null,
      error: null,
      loading: Boolean(path),
      savedAt: cached ? cached.savedAt : null,
    };
  });
  const live = useRef(true);
  useEffect(
    () => () => {
      live.current = false;
    },
    [],
  );

  const reload = useCallback(async () => {
    if (!path || !key) return;
    setState((s) => ({ ...s, loading: true }));
    try {
      const data = await api.get<T>(path, JSON.parse(q) as Record<string, string>);
      writeCache(key, data);
      if (live.current) setState({ data, error: null, loading: false, savedAt: null });
    } catch (err) {
      const cached = readCache<T>(key);
      const message =
        err instanceof ApiError
          ? err.message
          : err instanceof NetworkError
            ? null
            : t("common.error");
      if (live.current)
        setState({
          data: cached?.value ?? null,
          error: message ?? (cached ? null : t("common.offline")),
          loading: false,
          savedAt: cached?.savedAt ?? null,
        });
    }
  }, [api, key, path, q, t]);

  useEffect(() => {
    void reload();
  }, [reload, syncTick]);

  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  return { ...state, reload };
}

/**
 * A write through the offline queue, with feedback: a refusal shows the
 * server's message, a queued write says it will sync. Returns the outcome.
 */
export function useSubmit() {
  const { submit } = useSession();
  const toast = useToast();
  const t = useT();
  const [busy, setBusy] = useState(false);
  const run = useCallback(
    async (input: Parameters<typeof submit>[0]): Promise<SubmitResult> => {
      setBusy(true);
      try {
        const r = await submit(input);
        if (r.state === "queued") toast.show(t("common.queuedToast"), "info");
        if (r.state === "failed") toast.show(r.error || t("common.error"), "danger");
        return r;
      } finally {
        setBusy(false);
      }
    },
    [submit, toast, t],
  );
  return { run, busy };
}
