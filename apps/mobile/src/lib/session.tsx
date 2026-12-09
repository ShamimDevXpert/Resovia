import { staffAppSections, type StaffAppSection } from "@resovia/core/mobile";
import { randomUUID } from "expo-crypto";
import * as Network from "expo-network";
import * as SecureStore from "expo-secure-store";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AppState } from "react-native";
import { ApiError, createApi, NetworkError, signIn as authSignIn, type Api } from "./api";
import { readCache, writeCache } from "./cache";
import { API_URL } from "./config";
import { getPref, setPref, wipeLocalData } from "./db";
import { OfflineQueue, type EnqueueInput, type SubmitResult } from "./queue/core";
import { unregisterPush } from "./push";
import { sqliteStore } from "./queue/sqlite-store";
import type { Me } from "./types";

const TOKEN_KEY = "resovia.session";

type Status = "loading" | "signedOut" | "ready";

type Session = {
  status: Status;
  me: Me | null;
  tenantId: string | null;
  propertyId: string | null;
  property: { id: string; name: string; timezone: string } | null;
  sections: StaffAppSection[];
  can: (permission: string) => boolean;
  api: Api;
  queue: OfflineQueue;
  online: boolean;
  /** Bumped after queued writes reach the server, so screens reload. */
  syncTick: number;
  /** Store a write, send it now if possible (see OfflineQueue.submit). */
  submit: (input: Omit<EnqueueInput, "tenantId">) => Promise<SubmitResult>;
  signIn: (input: Parameters<typeof authSignIn>[1]) => Promise<void>;
  signOut: () => Promise<void>;
  switchTenant: (tenantId: string) => Promise<void>;
  switchProperty: (propertyId: string) => void;
  refreshMe: () => Promise<void>;
  token: () => string | null;
};

const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const tokenRef = useRef<string | null>(null);
  const tenantRef = useRef<string | null>(getPref("tenantId"));
  const [status, setStatus] = useState<Status>("loading");
  const [me, setMe] = useState<Me | null>(null);
  const [tenantId, setTenantId] = useState<string | null>(tenantRef.current);
  const [propertyId, setPropertyId] = useState<string | null>(getPref("propertyId"));
  const [online, setOnline] = useState(true);
  const [syncTick, setSyncTick] = useState(0);

  const api = useMemo(
    () =>
      createApi({
        baseUrl: API_URL,
        getToken: () => tokenRef.current,
        getTenantId: () => tenantRef.current,
      }),
    [],
  );
  const queue = useMemo(() => new OfflineQueue(sqliteStore(), () => api, randomUUID), [api]);

  const loadMe = useCallback(async () => {
    try {
      const fresh = await api.get<Me>("/me");
      writeCache("me", fresh);
      setMe(fresh);
      const t = fresh.current?.tenantId ?? null;
      tenantRef.current = t;
      setTenantId(t);
      setPref("tenantId", t);
      setStatus("ready");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        tokenRef.current = null;
        await SecureStore.deleteItemAsync(TOKEN_KEY);
        setStatus("signedOut");
        return;
      }
      // Offline: open with what we knew last time.
      const cached = readCache<Me>("me");
      if (cached) {
        setMe(cached.value);
        setStatus("ready");
      } else if (err instanceof NetworkError) {
        setStatus("ready");
      } else {
        throw err;
      }
    }
  }, [api]);

  useEffect(() => {
    void (async () => {
      tokenRef.current = await SecureStore.getItemAsync(TOKEN_KEY);
      if (!tokenRef.current) {
        setStatus("signedOut");
        return;
      }
      await loadMe();
    })();
  }, [loadMe]);

  // Connection: send what is queued the moment the phone is back online.
  useEffect(() => {
    const onState = (s: Network.NetworkState) => {
      const up = Boolean(s.isConnected) && s.isInternetReachable !== false;
      setOnline((was) => {
        if (up && !was) void queue.flush({ force: true });
        return up;
      });
    };
    void Network.getNetworkStateAsync().then(onState);
    const sub = Network.addNetworkStateListener(onState);
    return () => sub.remove();
  }, [queue]);

  // Retry on a timer and whenever the app comes back to the foreground.
  useEffect(() => {
    const tick = () => {
      if (tokenRef.current) void queue.flush();
    };
    const timer = setInterval(tick, 20_000);
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active" && tokenRef.current) void queue.flush({ force: true });
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [queue]);

  // After a sync that sent something, screens reload.
  useEffect(() => {
    let last = -1;
    return queue.subscribe(() => {
      void queue.list().then((l) => {
        if (last !== -1 && l.length < last) setSyncTick((n) => n + 1);
        last = l.length;
      });
    });
  }, [queue]);

  const current = me?.current ?? null;
  const property =
    current?.properties.find((p) => p.id === propertyId) ?? current?.properties[0] ?? null;
  const sections = useMemo(
    () =>
      current
        ? staffAppSections({
            role: current.role,
            permissions: current.permissions,
            features: current.features,
          })
        : [],
    [current],
  );

  const value: Session = {
    status,
    me,
    tenantId,
    propertyId: property?.id ?? null,
    property: property
      ? { id: property.id, name: property.name, timezone: property.timezone }
      : null,
    sections,
    can: (p) => Boolean(current?.permissions.includes("*") || current?.permissions.includes(p)),
    api,
    queue,
    online,
    syncTick,
    submit: (input) => queue.submit({ ...input, tenantId: tenantRef.current }),
    signIn: async (input) => {
      const token = await authSignIn(API_URL, input);
      tokenRef.current = token;
      await SecureStore.setItemAsync(TOKEN_KEY, token);
      await loadMe();
    },
    signOut: async () => {
      await Promise.race([unregisterPush(api), new Promise((r) => setTimeout(r, 3000))]);
      const t = tokenRef.current;
      tokenRef.current = null;
      await SecureStore.deleteItemAsync(TOKEN_KEY);
      wipeLocalData();
      setMe(null);
      setStatus("signedOut");
      if (t) {
        // Best effort: end the session on the server too.
        void fetch(`${API_URL}/api/auth/sign-out`, {
          method: "POST",
          headers: { authorization: `Bearer ${t}`, "content-type": "application/json" },
          body: "{}",
        }).catch(() => undefined);
      }
    },
    switchTenant: async (id) => {
      tenantRef.current = id;
      setTenantId(id);
      setPref("tenantId", id);
      setPref("propertyId", null);
      setPropertyId(null);
      await loadMe();
    },
    switchProperty: (id) => {
      setPref("propertyId", id);
      setPropertyId(id);
    },
    refreshMe: loadMe,
    token: () => tokenRef.current,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useSession = (): Session => {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
};
