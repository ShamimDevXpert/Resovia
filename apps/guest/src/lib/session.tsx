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
import { ApiError, createApi, signIn as authSignIn, signUp as apiSignUp, type Api } from "./api";
import { API_URL } from "./config";
import type { Account } from "./types";

const TOKEN_KEY = "resovia.guest.session";

type Status = "loading" | "signedOut" | "signedIn";

type Session = {
  status: Status;
  account: Account | null;
  api: Api;
  signIn: (input: { id: string; password: string }) => Promise<void>;
  signUp: (input: {
    name: string;
    id: string;
    password: string;
    locale: "en" | "bn";
  }) => Promise<void>;
  signOut: () => Promise<void>;
  refresh: () => Promise<void>;
  setAccount: (a: Account) => void;
};

const Ctx = createContext<Session | null>(null);

/**
 * The guest's Resovia account. Browsing works signed out; booking, My
 * bookings and chat need a session (a Better Auth bearer token kept in the
 * phone's secure store).
 */
export function SessionProvider({ children }: { children: ReactNode }) {
  const tokenRef = useRef<string | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [account, setAccount] = useState<Account | null>(null);

  const forget = useCallback(async () => {
    tokenRef.current = null;
    await SecureStore.deleteItemAsync(TOKEN_KEY);
    setAccount(null);
    setStatus("signedOut");
  }, []);

  const api = useMemo(
    () =>
      createApi({
        baseUrl: API_URL,
        getToken: () => tokenRef.current,
        onUnauthorized: () => {
          if (tokenRef.current) void forget();
        },
      }),
    [forget],
  );

  const loadAccount = useCallback(async () => {
    try {
      setAccount(await api.get<Account>("/guest/me"));
      setStatus("signedIn");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return forget();
      // Offline: stay signed in; screens show their own error and retry.
      setStatus("signedIn");
    }
  }, [api, forget]);

  useEffect(() => {
    void (async () => {
      tokenRef.current = await SecureStore.getItemAsync(TOKEN_KEY);
      if (!tokenRef.current) setStatus("signedOut");
      else await loadAccount();
    })();
  }, [loadAccount]);

  const keep = useCallback(
    async (token: string) => {
      tokenRef.current = token;
      await SecureStore.setItemAsync(TOKEN_KEY, token);
      await loadAccount();
    },
    [loadAccount],
  );

  const value: Session = {
    status,
    account,
    api,
    signIn: async (input) => keep(await authSignIn(API_URL, input)),
    signUp: async (input) => keep(await apiSignUp(api, input)),
    signOut: async () => {
      const t = tokenRef.current;
      await forget();
      if (t) {
        // Best effort: end the session on the server too.
        void fetch(`${API_URL}/api/auth/sign-out`, {
          method: "POST",
          headers: { authorization: `Bearer ${t}`, "content-type": "application/json" },
          body: "{}",
        }).catch(() => undefined);
      }
    },
    refresh: loadAccount,
    setAccount,
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useSession = (): Session => {
  const v = useContext(Ctx);
  if (!v) throw new Error("useSession outside SessionProvider");
  return v;
};
