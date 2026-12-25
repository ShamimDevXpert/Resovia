"use client";
import type { PropertyType } from "@resovia/core";
import { createContext, useContext, useMemo, useState } from "react";

export const MAX_ROOMS = 200;

type Selection = {
  type: PropertyType;
  setType: (type: PropertyType) => void;
  rooms: number;
  setRooms: (rooms: number) => void;
};

const SelectionContext = createContext<Selection | null>(null);

/** Property type and room count, shared by the type picker, the plans and the demo request. */
export function SelectionProvider({ children }: { children: React.ReactNode }) {
  const [type, setType] = useState<PropertyType>("hotel");
  const [rooms, setRoomsRaw] = useState(20);
  const value = useMemo(
    () => ({
      type,
      setType,
      rooms,
      setRooms: (n: number) => setRoomsRaw(Math.max(1, Math.min(MAX_ROOMS, Math.round(n) || 1))),
    }),
    [type, rooms],
  );
  return <SelectionContext.Provider value={value}>{children}</SelectionContext.Provider>;
}

export function useSelection(): Selection {
  const value = useContext(SelectionContext);
  if (!value) throw new Error("useSelection needs a SelectionProvider");
  return value;
}
