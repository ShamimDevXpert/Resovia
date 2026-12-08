"use client";
import { Button, Card, StatStrip, StatusChip, cn } from "@resovia/ui";
import { ArrowDownToLine, ArrowUpFromLine, BedDouble, Wand2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useState } from "react";
import { useLocale, useT } from "@/i18n/client";
import { api, type Board, type Chip } from "./api";
import { addDays, money } from "./format";
import { CHIP_DOT, ROOM_STATUS_TONE } from "./tone";
import { useToast } from "./toast";
import { useLiveEvents } from "./use-live-events";

/** Front desk view of today: every room with who is in it, arriving or leaving. */
export function RoomBoard({
  propertyId,
  initial,
  canWrite,
}: {
  propertyId: string;
  initial: Board;
  canWrite: boolean;
}) {
  const t = useT();
  const locale = useLocale();
  const toast = useToast();
  const [board, setBoard] = useState(initial);
  const today = board.today;

  const load = useCallback(async () => {
    const r = await api<Board>(`/properties/${propertyId}/board?from=${addDays(today, -1)}&days=7`);
    if (r.ok) setBoard(r.data);
  }, [propertyId, today]);
  useLiveEvents(propertyId, () => void load());

  const live = board.chips.filter((c) => c.status !== "checked_out");
  const inHouse = (roomId: string) =>
    live.find(
      (c) => c.roomId === roomId && c.checkIn <= today && c.checkOut > today && c.checkIn !== today,
    );
  const arriving = (roomId: string) => live.find((c) => c.roomId === roomId && c.checkIn === today);
  const departing = (roomId: string) =>
    live.find((c) => c.roomId === roomId && c.checkOut === today);
  const freeTonight = board.roomTypes.reduce(
    (n, type) => n + (type.days.find((d) => d.date === today)?.free ?? 0),
    0,
  );

  const assignAll = async () => {
    const r = await api<{ assigned: unknown[]; unassigned: unknown[] }>(
      `/properties/${propertyId}/assign`,
      {
        method: "POST",
        body: { from: today, to: addDays(today, 30) },
      },
    );
    if (r.ok)
      toast({
        tone: "success",
        text: t("bookings.board.assigned", {
          n: r.data.assigned.length,
          m: r.data.unassigned.length,
        }),
      });
    void load();
  };

  const GuestLine = ({ chip, icon }: { chip: Chip | undefined; icon: React.ReactNode }) =>
    chip ? (
      <Link
        href={`/bookings/${chip.bookingId}`}
        className="flex items-center gap-1.5 text-sm hover:underline"
      >
        {icon}
        <span className={cn("size-1.5 rounded-full", CHIP_DOT[chip.tone])} />
        <span className="truncate">{chip.guestName}</span>
        <span className="text-xs text-muted-foreground">{chip.code}</span>
        {chip.balance > 0 && (
          <span className="ml-auto text-xs text-danger">{money(chip.balance, locale)}</span>
        )}
      </Link>
    ) : null;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <StatStrip
          items={[
            {
              label: t("bookings.board.stats.arrivals"),
              value: live.filter((c) => c.checkIn === today).length,
            },
            {
              label: t("bookings.board.stats.departures"),
              value: live.filter((c) => c.checkOut === today).length,
            },
            {
              label: t("bookings.board.stats.inHouse"),
              value: live.filter((c) => c.status === "checked_in").length,
            },
            { label: t("bookings.board.stats.free"), value: freeTonight },
          ]}
        />
        {canWrite && (
          <Button variant="outline" onClick={() => void assignAll()}>
            <Wand2 />
            {t("bookings.board.assignAll")}
          </Button>
        )}
      </div>
      {board.roomTypes.map((type) => (
        <section key={type.id} className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">
            {type.name}{" "}
            <span className="font-normal text-muted-foreground">
              {t("bookings.rooms", { n: type.rooms.length })}
            </span>
          </h2>
          <div className="grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-3">
            {type.rooms.map((room) => {
              const here = inHouse(room.id);
              const coming = arriving(room.id);
              const leaving = departing(room.id);
              return (
                <Card
                  key={room.id}
                  className="flex flex-col gap-2 p-4"
                  data-testid={`room-card-${room.number}`}
                >
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 font-semibold">
                      <BedDouble className="size-4 text-muted-foreground" />
                      {room.number}
                    </span>
                    <StatusChip tone={ROOM_STATUS_TONE[room.status]} dot>
                      {t(`bookings.board.${room.status}`)}
                    </StatusChip>
                  </div>
                  <GuestLine
                    chip={here}
                    icon={
                      <BedDouble
                        className="size-3.5 text-success"
                        aria-label={t("bookings.board.inHouse")}
                      />
                    }
                  />
                  <GuestLine
                    chip={leaving}
                    icon={
                      <ArrowUpFromLine
                        className="size-3.5 text-info"
                        aria-label={t("bookings.board.departing")}
                      />
                    }
                  />
                  <GuestLine
                    chip={coming}
                    icon={
                      <ArrowDownToLine
                        className="size-3.5 text-primary"
                        aria-label={t("bookings.board.arriving")}
                      />
                    }
                  />
                  {!here && !coming && !leaving && (
                    <span className="text-sm text-muted-foreground">
                      {t("bookings.board.nobody")}
                    </span>
                  )}
                </Card>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
