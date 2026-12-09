import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, NetworkError } from "./api";

export type Load<T> = {
  data: T | null;
  error: string | null;
  offline: boolean;
  loading: boolean;
  reload: () => Promise<void>;
};

/** Fetch on mount and whenever deps change; reload() for pull-to-refresh. */
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[]): Load<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  fnRef.current = fn;
  const seq = useRef(0);

  const reload = useCallback(async () => {
    const n = ++seq.current;
    setLoading(true);
    try {
      const v = await fnRef.current();
      if (n !== seq.current) return;
      setData(v);
      setError(null);
      setOffline(false);
    } catch (err) {
      if (n !== seq.current) return;
      setOffline(err instanceof NetworkError);
      setError(err instanceof ApiError || err instanceof Error ? err.message : String(err));
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { data, error, offline, loading, reload };
}

export const messageOf = (err: unknown, fallback: string) =>
  err instanceof ApiError ? err.message : err instanceof NetworkError ? null : fallback;
