"use client";
import { Button } from "@resovia/ui";
import { Footprints, Plus } from "lucide-react";
import { useState } from "react";
import { useT } from "@/i18n/client";
import { BookingDrawer, type DrawerMode } from "./booking-drawer";

/** The page header's two actions. New booking is the one primary button. */
export function BookingActions({ propertyId, today }: { propertyId: string; today: string }) {
  const t = useT();
  const [mode, setMode] = useState<DrawerMode | null>(null);
  return (
    <>
      <Button variant="outline" onClick={() => setMode("walk_in")}>
        <Footprints />
        {t("bookings.walkIn")}
      </Button>
      <Button onClick={() => setMode("new")}>
        <Plus />
        {t("bookings.newBooking")}
      </Button>
      <BookingDrawer
        propertyId={propertyId}
        today={today}
        mode={mode ?? "new"}
        open={mode !== null}
        onOpenChange={(open) => !open && setMode(null)}
      />
    </>
  );
}
