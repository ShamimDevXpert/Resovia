"use client";
import { cn } from "@resovia/ui";
import { createContext, useCallback, useContext, useState } from "react";

type Toast = {
  id: number;
  tone: "info" | "danger" | "success";
  text: string;
  action?: { label: string; run: () => void };
};
const ToastContext = createContext<(t: Omit<Toast, "id">) => void>(() => undefined);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((t: Omit<Toast, "id">) => {
    const id = Date.now() + Math.random();
    setToasts((all) => [...all.slice(-2), { ...t, id }]);
    setTimeout(() => setToasts((all) => all.filter((x) => x.id !== id)), 6000);
  }, []);
  return (
    <ToastContext.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-[60] flex w-[min(24rem,calc(100vw-2rem))] flex-col gap-2">
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tone === "danger" ? "alert" : "status"}
            data-testid="toast"
            className={cn(
              "pointer-events-auto flex items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-sm shadow-lg",
              t.tone === "danger" && "border-danger/40",
              t.tone === "success" && "border-success/40",
            )}
          >
            <span>{t.text}</span>
            {t.action && (
              <button className="font-medium text-primary hover:underline" onClick={t.action.run}>
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export const useToast = () => useContext(ToastContext);
