import { useEffect, useState } from "react";
import { getPref, setPref } from "./db";
import { useApi } from "./hooks";
import { useSession } from "./session";
import type { Outlet } from "./types";

/** The outlet a waiter works in: the one chosen last, else the first active one. */
export function useOutlet() {
  const { property } = useSession();
  const outlets = useApi<Outlet[]>(
    property ? `/properties/${property.id}/restaurant/outlets` : null,
  );
  const [chosen, setChosen] = useState<string | null>(() => getPref("outletId"));
  const active = (outlets.data ?? []).filter((o) => o.isActive);
  const outlet = active.find((o) => o.id === chosen) ?? active[0] ?? null;
  useEffect(() => {
    if (outlet && outlet.id !== chosen) setChosen(outlet.id);
  }, [outlet, chosen]);
  return {
    outlet,
    outlets: active,
    loading: outlets.loading,
    choose: (id: string) => {
      setPref("outletId", id);
      setChosen(id);
    },
  };
}
