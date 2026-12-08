"use client";
import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from "@dnd-kit/core";
import {
  moveBooking,
  type BoardContext,
  type BookingLine,
  type MoveRequest,
} from "@resovia/core/bookings";
import { Button, cn } from "@resovia/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@resovia/ui/primitives/dialog";
import { ChevronLeft, ChevronRight, Wrench } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocale, useT } from "@/i18n/client";
import { api, type Board, type Chip } from "./api";
import { addDays, dayParts, diffDays, eachDate, money } from "./format";
import { CHIP_CLASSES, CHIP_DOT, CHIP_TONES, SOURCE_ICONS } from "./tone";
import { useToast } from "./toast";
import { useLiveEvents } from "./use-live-events";

const SPANS = [7, 14, 30] as const;
type Span = (typeof SPANS)[number];
const COL_WIDTH: Record<Span, number> = { 7: 128, 14: 80, 30: 46 };
const LABEL_WIDTH = 152;
const ROW_HEIGHT = 40;
const NO_ROOM = "lane:none";

type MoveOutcome =
  | { kind: "ok"; version: number; total: number; previousTotal: number }
  | { kind: "unchanged" }
  | {
      kind: "needs_pricing_decision";
      keep: { total: number };
      reprice: { total: number };
      fromRoomTypeId: string;
      toRoomTypeId: string;
    };

type PendingPrice = {
  chip: Chip;
  request: MoveRequest;
  keep: number;
  reprice: number;
  from: string;
  to: string;
};

/** Spread a stay's total over its nights for the local rule check (the server holds the real rates). */
const evenRates = (total: number, nights: number) => {
  const base = Math.floor(total / Math.max(1, nights));
  const rates = Array.from({ length: nights }, () => base);
  if (nights > 0) rates[nights - 1]! += total - base * nights;
  return rates;
};

const toLine = (chip: Chip): BookingLine => ({
  id: chip.lineId,
  bookingId: chip.bookingId,
  bookingStatus: chip.status,
  roomTypeId: chip.roomTypeId,
  roomId: chip.roomId,
  checkIn: chip.checkIn,
  checkOut: chip.checkOut,
  nightlyRates: evenRates(chip.total, diffDays(chip.checkIn, chip.checkOut)),
  priceMode: chip.priceMode,
});

/** Packs chips into as few lanes as possible so overlapping stays never sit on top of each other. */
const packLanes = (chips: Chip[]) => {
  const lanes: Chip[][] = [];
  for (const chip of [...chips].sort((a, b) => a.checkIn.localeCompare(b.checkIn))) {
    const lane = lanes.find((l) => l.at(-1)!.checkOut <= chip.checkIn);
    if (lane) lane.push(chip);
    else lanes.push([chip]);
  }
  return lanes.length ? lanes : [[]];
};

export function BookingCalendar({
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
  const router = useRouter();
  const [board, setBoard] = useState<Board>(initial);
  const [span, setSpan] = useState<Span>(diffDays(initial.from, initial.to) as Span);
  const [from, setFrom] = useState(initial.from);
  const [dragging, setDragging] = useState<Chip | null>(null);
  const [pendingPrice, setPendingPrice] = useState<PendingPrice | null>(null);
  const justDragged = useRef(false);
  const colWidth = COL_WIDTH[span];
  const dates = useMemo(() => eachDate(board.from, board.to), [board.from, board.to]);

  const load = useCallback(
    async (start = from, days: Span = span) => {
      const res = await api<Board>(`/properties/${propertyId}/board?from=${start}&days=${days}`);
      if (res.ok) setBoard(res.data);
    },
    [from, span, propertyId],
  );

  useEffect(() => {
    if (from !== board.from || span !== diffDays(board.from, board.to)) void load(from, span);
  }, [from, span, board.from, board.to, load]);

  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const live = useLiveEvents(propertyId, () => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
    refreshTimer.current = setTimeout(() => void load(), 300);
  });

  const rooms = useMemo(
    () =>
      board.roomTypes.flatMap((type) =>
        type.rooms.map((r) => ({ ...r, roomTypeId: type.id, isActive: true })),
      ),
    [board.roomTypes],
  );
  const typeName = useMemo(
    () => new Map(board.roomTypes.map((t) => [t.id, t.name])),
    [board.roomTypes],
  );

  const context = useMemo<BoardContext>(() => {
    const prices = new Map<string, number>();
    for (const type of board.roomTypes)
      for (const d of type.days) prices.set(`${type.id}|${d.date}`, d.price);
    return {
      today: board.today,
      rooms,
      blocks: board.blocks,
      lines: board.chips.map(toLine),
      priceFor: (typeId, date) => prices.get(`${typeId}|${date}`) ?? 0,
    };
  }, [board, rooms]);

  const applyLocally = (chip: Chip, request: MoveRequest) =>
    setBoard((b) => ({
      ...b,
      chips: b.chips.map((c) =>
        c.lineId === chip.lineId
          ? {
              ...c,
              roomId: request.roomId,
              roomTypeId: request.roomId
                ? (rooms.find((r) => r.id === request.roomId)?.roomTypeId ?? c.roomTypeId)
                : c.roomTypeId,
              checkIn: request.checkIn,
              checkOut:
                request.checkOut ?? addDays(request.checkIn, diffDays(c.checkIn, c.checkOut)),
            }
          : c,
      ),
    }));

  /**
   * Checks the drop with the same rules the server runs, shows it at once,
   * then confirms with the server. A refusal from the server rolls it back.
   */
  const attemptMove = async (chip: Chip, request: MoveRequest) => {
    const local = moveBooking(toLine(chip), request, context);
    if (local.kind === "unchanged") return;
    if (local.kind === "refused") {
      return toast({ tone: "danger", text: t(`bookings.move.reason.${local.reason}`) });
    }
    const snapshot = board;
    const optimistic = local.kind === "ok";
    if (optimistic) applyLocally(chip, request);

    const res = await api<MoveOutcome>(
      `/properties/${propertyId}/booking-rooms/${chip.lineId}/move`,
      {
        method: "PATCH",
        body: { ...request, expectedVersion: chip.version },
      },
    );
    if (!res.ok) {
      setBoard(snapshot);
      if (res.error.code === "stale_version") {
        toast({ tone: "danger", text: t("bookings.move.stale") });
        return void load();
      }
      const reason = res.error.details?.reason as string | undefined;
      return toast({
        tone: "danger",
        text: reason ? t(`bookings.move.reason.${reason as "room_occupied"}`) : res.error.message,
      });
    }
    if (res.data.kind === "needs_pricing_decision") {
      setBoard(snapshot);
      return setPendingPrice({
        chip,
        request,
        keep: res.data.keep.total,
        reprice: res.data.reprice.total,
        from: typeName.get(res.data.fromRoomTypeId) ?? "",
        to: typeName.get(res.data.toRoomTypeId) ?? "",
      });
    }
    if (res.data.kind === "ok") {
      const moved = { ...chip, ...request, version: res.data.version };
      toast({
        tone: "success",
        text: t("bookings.move.moved", { code: chip.code }),
        action: {
          label: t("bookings.move.undo"),
          run: () =>
            void attemptMove(
              {
                ...moved,
                checkOut:
                  request.checkOut ??
                  addDays(request.checkIn, diffDays(chip.checkIn, chip.checkOut)),
              },
              {
                roomId: chip.roomId,
                checkIn: chip.checkIn,
                checkOut: chip.checkOut,
                pricing: "keep",
              },
            ),
        },
      });
    }
    void load();
  };

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor),
  );

  const onDragStart = (e: DragStartEvent) =>
    setDragging((e.active.data.current as { chip: Chip }).chip);
  const onDragEnd = (e: DragEndEvent) => {
    setDragging(null);
    justDragged.current = true;
    setTimeout(() => (justDragged.current = false), 50);
    const chip = (e.active.data.current as { chip: Chip } | undefined)?.chip;
    if (!chip || !e.over) return;
    const target = String(
      (e.over.data.current as { dropId?: string } | undefined)?.dropId ?? e.over.id,
    );
    const roomId = target === NO_ROOM ? null : target.replace(/^room:/, "");
    const shift = Math.round(e.delta.x / colWidth);
    void attemptMove(chip, { roomId, checkIn: addDays(chip.checkIn, shift) });
  };

  const openChip = (chip: Chip) => {
    if (!justDragged.current) router.push(`/bookings/${chip.bookingId}`);
  };
  const resize = (chip: Chip, nights: number) => {
    if (nights === 0) return;
    void attemptMove(chip, {
      roomId: chip.roomId,
      checkIn: chip.checkIn,
      checkOut: addDays(chip.checkOut, nights),
    });
  };

  const unassigned = board.chips.filter((c) => c.roomId === null);
  const width = LABEL_WIDTH + dates.length * colWidth;
  const chipProps = {
    from: board.from,
    to: board.to,
    colWidth,
    canWrite,
    onOpen: openChip,
    onResize: resize,
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={t("bookings.previous")}
            onClick={() => setFrom(addDays(from, -span))}
          >
            <ChevronLeft />
          </Button>
          <Button variant="outline" size="sm" onClick={() => setFrom(board.today)}>
            {t("bookings.goToday")}
          </Button>
          <Button
            variant="outline"
            size="icon-sm"
            aria-label={t("bookings.next")}
            onClick={() => setFrom(addDays(from, span))}
          >
            <ChevronRight />
          </Button>
          <input
            type="date"
            aria-label={t("bookings.drawer.arrival")}
            className="h-8 rounded-lg border bg-card px-2 text-sm"
            value={from}
            onChange={(e) => e.target.value && setFrom(e.target.value)}
          />
        </div>
        <div className="flex items-center gap-3">
          <span
            className="flex items-center gap-1.5 text-xs text-muted-foreground"
            data-testid="live-indicator"
            data-live={live}
          >
            <span className={cn("size-2 rounded-full", live ? "bg-success" : "bg-neutral/50")} />
            {t("bookings.live")}
          </span>
          <div role="radiogroup" aria-label="Range" className="flex rounded-lg border p-0.5">
            {SPANS.map((s) => (
              <button
                key={s}
                role="radio"
                aria-checked={span === s}
                onClick={() => setSpan(s)}
                className={cn(
                  "rounded-md px-3 py-1 text-sm",
                  span === s
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t("bookings.days", { n: s })}
              </button>
            ))}
          </div>
        </div>
      </div>

      <DndContext
        sensors={sensors}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDragging(null)}
      >
        <div className="overflow-x-auto rounded-xl border bg-card" data-testid="booking-calendar">
          <div style={{ width }} className="relative text-sm">
            {/* Dates header */}
            <div className="sticky top-0 z-20 flex border-b bg-card">
              <div
                className="sticky left-0 z-10 flex items-end border-r bg-card px-3 py-2 text-xs font-medium text-muted-foreground"
                style={{ width: LABEL_WIDTH }}
              >
                {t("bookings.room")}
              </div>
              {dates.map((date) => {
                const parts = dayParts(date, locale);
                const isToday = date === board.today;
                return (
                  <div
                    key={date}
                    data-today={isToday || undefined}
                    className={cn(
                      "flex flex-col items-center justify-center border-r py-1.5 text-center last:border-r-0",
                      isToday && "bg-highlight text-primary",
                    )}
                    style={{ width: colWidth }}
                  >
                    <span className="text-[11px] text-muted-foreground">{parts.weekday}</span>
                    <span className={cn("text-xs font-medium", isToday && "font-semibold")}>
                      {span === 30 ? parts.day.split(" ")[0] : parts.day}
                    </span>
                  </div>
                );
              })}
            </div>

            {/* No room lane on top */}
            {packLanes(unassigned).map((lane, index) => (
              <LaneRow
                key={`none-${index}`}
                id={index === 0 ? NO_ROOM : `${NO_ROOM}:${index}`}
                dropId={NO_ROOM}
                label={
                  index === 0 ? (
                    <span className="font-medium text-warning">
                      {t("bookings.noRoom")}
                      {unassigned.length ? ` · ${unassigned.length}` : ""}
                    </span>
                  ) : null
                }
                dates={dates}
                today={board.today}
                colWidth={colWidth}
              >
                {lane.map((chip) => (
                  <BookingChip key={chip.lineId} chip={chip} {...chipProps} />
                ))}
              </LaneRow>
            ))}

            {board.roomTypes.map((type) => (
              <section key={type.id} aria-label={type.name}>
                <div className="flex border-y bg-muted/50">
                  <div
                    className="sticky left-0 z-10 bg-muted/50 px-3 py-1.5 font-semibold"
                    style={{ width: LABEL_WIDTH }}
                  >
                    {type.name}{" "}
                    <span className="font-normal text-muted-foreground">
                      {t("bookings.rooms", { n: type.rooms.length })}
                    </span>
                  </div>
                </div>
                <div className="flex border-b">
                  <div
                    className="sticky left-0 z-10 border-r bg-card px-3 py-1 text-xs text-muted-foreground"
                    style={{ width: LABEL_WIDTH }}
                  >
                    {t("bookings.priceFree")}
                  </div>
                  {type.days.map((day) => (
                    <div
                      key={day.date}
                      data-testid={`price-${type.id}-${day.date}`}
                      className={cn(
                        "flex flex-col items-center justify-center border-r py-1 text-center last:border-r-0",
                        day.date === board.today && "bg-highlight/60",
                      )}
                      style={{ width: colWidth }}
                    >
                      {day.closed ? (
                        <span className="text-xs font-medium text-danger">
                          {t("bookings.closed")}
                        </span>
                      ) : (
                        <span
                          className={cn(
                            "font-medium tabular-nums",
                            span === 30 ? "text-[10px]" : "text-xs",
                          )}
                        >
                          {money(day.price, locale).replace(/\.00$/, "")}
                        </span>
                      )}
                      <span
                        className={cn(
                          "text-[10px] tabular-nums",
                          day.free === 0 ? "text-danger" : "text-muted-foreground",
                        )}
                      >
                        {span === 30 ? day.free : t("bookings.free", { n: day.free })}
                      </span>
                    </div>
                  ))}
                </div>
                {type.rooms.map((room) => (
                  <LaneRow
                    key={room.id}
                    id={`room:${room.id}`}
                    dropId={`room:${room.id}`}
                    label={
                      <span className="flex items-center gap-2">
                        <span className="font-medium">{room.number}</span>
                        <span
                          title={t(`bookings.board.${room.status}`)}
                          className={cn(
                            "size-2 rounded-full",
                            room.status === "vacant_dirty"
                              ? "bg-warning"
                              : room.status === "out_of_order"
                                ? "bg-danger"
                                : room.status === "occupied"
                                  ? "bg-primary"
                                  : "bg-success",
                          )}
                        />
                      </span>
                    }
                    dates={dates}
                    today={board.today}
                    colWidth={colWidth}
                  >
                    {board.blocks
                      .filter((b) => b.roomId === room.id)
                      .map((block) => {
                        const start = block.startDate < board.from ? board.from : block.startDate;
                        const end =
                          block.endDate === null || block.endDate > board.to
                            ? board.to
                            : block.endDate;
                        return (
                          <div
                            key={block.id}
                            title={t("bookings.outOfOrder")}
                            className="absolute top-1 flex h-[30px] items-center gap-1 rounded-md border border-danger/30 px-2 text-xs text-danger"
                            style={{
                              left: diffDays(board.from, start) * colWidth + 2,
                              width: diffDays(start, end) * colWidth - 4,
                              backgroundImage:
                                "repeating-linear-gradient(135deg, color-mix(in oklch, var(--danger) 14%, transparent) 0 6px, transparent 6px 12px)",
                            }}
                          >
                            <Wrench className="size-3" />
                            {span !== 30 && t("bookings.outOfOrder")}
                          </div>
                        );
                      })}
                    {board.chips
                      .filter((c) => c.roomId === room.id)
                      .map((chip) => (
                        <BookingChip key={chip.lineId} chip={chip} {...chipProps} />
                      ))}
                  </LaneRow>
                ))}
              </section>
            ))}
          </div>
        </div>
        <DragOverlay dropAnimation={null}>
          {dragging ? (
            <ChipBody
              chip={dragging}
              className="shadow-lg ring-2 ring-primary/40"
              style={{
                width: Math.max(
                  colWidth,
                  diffDays(dragging.checkIn, dragging.checkOut) * colWidth - 4,
                ),
              }}
            />
          ) : null}
        </DragOverlay>
      </DndContext>

      <div
        className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground"
        aria-label={t("bookings.legend")}
      >
        {CHIP_TONES.map((tone) => (
          <span key={tone} className="flex items-center gap-1.5">
            <span className={cn("size-2.5 rounded-sm", CHIP_DOT[tone])} />
            {t(`bookings.tone.${tone}`)}
          </span>
        ))}
        <span className="flex items-center gap-1.5">
          <Wrench className="size-3 text-danger" />
          {t("bookings.outOfOrder")}
        </span>
      </div>

      <Dialog open={pendingPrice !== null} onOpenChange={(open) => !open && setPendingPrice(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("bookings.move.priceTitle")}</DialogTitle>
            <DialogDescription>
              {pendingPrice &&
                t("bookings.move.priceDescription", {
                  code: pendingPrice.chip.code,
                  from: pendingPrice.from,
                  to: pendingPrice.to,
                })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPendingPrice(null)}>
              {t("bookings.move.cancel")}
            </Button>
            {pendingPrice && (
              <>
                <Button
                  variant="outline"
                  onClick={() => {
                    const p = pendingPrice;
                    setPendingPrice(null);
                    void attemptMove(p.chip, { ...p.request, pricing: "keep" });
                  }}
                >
                  {t("bookings.move.keep", { amount: money(pendingPrice.keep, locale) })}
                </Button>
                <Button
                  onClick={() => {
                    const p = pendingPrice;
                    setPendingPrice(null);
                    void attemptMove(p.chip, { ...p.request, pricing: "reprice" });
                  }}
                >
                  {t("bookings.move.reprice", { amount: money(pendingPrice.reprice, locale) })}
                </Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function LaneRow({
  id,
  dropId,
  label,
  dates,
  today,
  colWidth,
  children,
}: {
  id: string;
  dropId: string;
  label: React.ReactNode;
  dates: string[];
  today: string;
  colWidth: number;
  children: React.ReactNode;
}) {
  const { setNodeRef, isOver } = useDroppable({ id, data: { dropId } });
  return (
    <div className="flex border-b last:border-b-0" data-testid={`row-${dropId}`} data-row={id}>
      <div
        className="sticky left-0 z-10 flex items-center border-r bg-card px-3"
        style={{ width: LABEL_WIDTH, height: ROW_HEIGHT }}
      >
        {label}
      </div>
      <div
        ref={setNodeRef}
        className={cn("relative flex", isOver && "bg-primary/5")}
        style={{ height: ROW_HEIGHT }}
      >
        {dates.map((date) => (
          <div
            key={date}
            className={cn("h-full border-r last:border-r-0", date === today && "bg-highlight/50")}
            style={{ width: colWidth }}
          />
        ))}
        {children}
      </div>
    </div>
  );
}

function ChipBody({
  chip,
  className,
  style,
}: {
  chip: Chip;
  className?: string;
  style?: React.CSSProperties;
}) {
  const t = useT();
  const Icon = SOURCE_ICONS[chip.source];
  return (
    <div
      className={cn(
        "flex h-[30px] items-center gap-1.5 overflow-hidden rounded-md border px-2 text-xs whitespace-nowrap",
        CHIP_CLASSES[chip.tone],
        className,
      )}
      style={style}
      title={`${chip.guestName} · ${chip.code} · ${t(`bookings.tone.${chip.tone}`)} · ${t(`bookings.source.${chip.source}`)}`}
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", CHIP_DOT[chip.tone])} />
      {Icon && (
        <Icon
          className="size-3 shrink-0 text-muted-foreground"
          aria-label={t(`bookings.source.${chip.source}`)}
        />
      )}
      <span className="truncate font-medium">{chip.guestName}</span>
      <span className="shrink-0 text-[10px] text-muted-foreground">{chip.code}</span>
    </div>
  );
}

function BookingChip({
  chip,
  from,
  to,
  colWidth,
  canWrite,
  onOpen,
  onResize,
}: {
  chip: Chip;
  from: string;
  to: string;
  colWidth: number;
  canWrite: boolean;
  onOpen: (chip: Chip) => void;
  onResize: (chip: Chip, nights: number) => void;
}) {
  const movable =
    canWrite &&
    (chip.status === "tentative" || chip.status === "confirmed" || chip.status === "checked_in");
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: chip.lineId,
    data: { chip },
    disabled: !movable,
  });
  const [stretch, setStretch] = useState(0);
  const start = chip.checkIn < from ? from : chip.checkIn;
  const end = chip.checkOut > to ? to : chip.checkOut;
  const left = diffDays(from, start) * colWidth + 2;
  const width = Math.max(colWidth / 2, diffDays(start, end) * colWidth - 4 + stretch);

  const startResize = (e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    const x0 = e.clientX;
    const move = (ev: PointerEvent) =>
      setStretch(Math.round((ev.clientX - x0) / colWidth) * colWidth);
    const up = (ev: PointerEvent) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setStretch(0);
      onResize(chip, Math.round((ev.clientX - x0) / colWidth));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      role="button"
      data-testid={`chip-${chip.code}`}
      data-tone={chip.tone}
      data-room={chip.roomId ?? "none"}
      data-check-in={chip.checkIn}
      onClick={() => onOpen(chip)}
      onKeyDown={(e) => {
        if (e.key === "Enter") onOpen(chip);
        listeners?.onKeyDown?.(e);
      }}
      className={cn(
        "absolute top-1 z-[5] cursor-grab touch-none outline-none focus-visible:ring-2 focus-visible:ring-ring",
        isDragging && "opacity-40",
        !movable && "cursor-pointer",
      )}
      style={{ left, width }}
    >
      <ChipBody chip={chip} style={{ width: "100%" }} />
      {movable && chip.checkOut <= to && (
        <span
          aria-hidden
          onPointerDown={startResize}
          className="absolute top-0 right-0 h-full w-2 cursor-ew-resize rounded-r-md hover:bg-primary/30"
        />
      )}
    </div>
  );
}
