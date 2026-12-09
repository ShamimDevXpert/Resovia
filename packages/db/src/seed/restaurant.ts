import type { Station } from "@resovia/core/restaurant";
import { addDays } from "@resovia/core/rates";
import { and, eq, sql } from "drizzle-orm";
import { businessDate } from "../bookings/context";
import type { Tx } from "../client";
import { createCategory, createMenuItem } from "../restaurant/menu";
import { createBooking } from "../bookings/create";
import {
  addOrderItems,
  bumpItem,
  createOrder,
  serveReadyItems,
  settleOrder,
} from "../restaurant/orders";
import { placeQrOrder } from "../restaurant/qr";
import { createTable } from "../restaurant/tables";
import * as s from "../schema/index";

type MenuRow = [
  key: string,
  name: string,
  nameBn: string,
  taka: number,
  station: Station,
  addOns?: [string, string, number][],
];

const MENU: [string, string, MenuRow[]][] = [
  [
    "Breakfast",
    "নাস্তা",
    [
      ["paratha", "Paratha & egg", "পরোটা ও ডিম", 180, "kitchen"],
      ["pancakes", "Banana pancakes", "কলা প্যানকেক", 320, "kitchen"],
    ],
  ],
  [
    "Mains",
    "প্রধান খাবার",
    [
      [
        "kacchi",
        "Kacchi biryani",
        "কাচ্চি বিরিয়ানি",
        450,
        "kitchen",
        [["Extra roast", "এক্সট্রা রোস্ট", 120]],
      ],
      ["prawn", "Prawn malai curry", "চিংড়ি মালাই কারি", 680, "kitchen"],
      ["rupchanda", "Fried rupchanda", "রূপচাঁদা ফ্রাই", 750, "kitchen"],
      [
        "burger",
        "Beach burger",
        "বিচ বার্গার",
        380,
        "kitchen",
        [
          ["Extra cheese", "এক্সট্রা চিজ", 50],
          ["No onion", "পেঁয়াজ ছাড়া", 0],
        ],
      ],
      ["khichuri", "Bhuna khichuri", "ভুনা খিচুড়ি", 350, "kitchen"],
    ],
  ],
  [
    "Desserts",
    "ডেজার্ট",
    [
      ["firni", "Shahi firni", "শাহী ফিরনি", 160, "kitchen"],
      ["doi", "Bogura doi", "বগুড়ার দই", 140, "kitchen"],
    ],
  ],
  [
    "Drinks",
    "পানীয়",
    [
      ["lemonade", "Mint lemonade", "পুদিনা লেমনেড", 150, "bar"],
      ["coconut", "Fresh green coconut", "ডাবের পানি", 120, "bar"],
      ["coffee", "Cold coffee", "কোল্ড কফি", 220, "bar", [["Extra shot", "এক্সট্রা শট", 60]]],
      ["tea", "Milk tea", "দুধ চা", 40, "bar"],
    ],
  ],
];

const TABLES: [name: string, seats: number, area: string, closed?: boolean][] = [
  ["T1", 2, "Indoor"],
  ["T2", 2, "Indoor"],
  ["T3", 4, "Indoor"],
  ["T4", 4, "Terrace"],
  ["T5", 4, "Terrace"],
  ["T6", 4, "Terrace"],
  ["T7", 6, "Beach side"],
  ["T8", 6, "Beach side", true],
];

/**
 * Ocean Table on a busy afternoon: a menu in English and Bangla, eight tables
 * (T8 closed), live orders in every state (queued, preparing, served, a QR
 * order waiting for a waiter), an open takeaway, room service for the guest in
 * 108, and today's paid orders, the cash ones in the outlet's open cashbox.
 */
export async function seedRestaurant(
  tx: Tx,
  ids: {
    tenantId: string;
    propertyId: string;
    waiterUserId: string;
    managerUserId: string;
    kitchenUserId: string;
    cashierUserId: string;
  },
) {
  const p = ids.propertyId;
  const waiter = { tenantId: ids.tenantId, userId: ids.waiterUserId, canApprove: false };
  const manager = { tenantId: ids.tenantId, userId: ids.managerUserId, canApprove: true };
  const cook = { tenantId: ids.tenantId, userId: ids.kitchenUserId, canApprove: false };
  const cashier = { tenantId: ids.tenantId, userId: ids.cashierUserId, canApprove: false };
  const [outlet] = await tx.select().from(s.outlets).where(eq(s.outlets.propertyId, p)).limit(1);
  if (!outlet) return;
  const outletId = outlet.id;

  const item: Record<string, string> = {};
  for (const [i, [name, nameBn, rows]] of MENU.entries()) {
    const cat = await createCategory(tx, manager, {
      propertyId: p,
      outletId,
      name,
      nameBn,
      sort: i,
    });
    for (const [j, [key, itemName, itemBn, taka, station, addOns]] of rows.entries()) {
      const row = await createMenuItem(tx, manager, {
        propertyId: p,
        categoryId: cat.id,
        name: itemName,
        nameBn: itemBn,
        pricePaisa: taka * 100,
        station,
        sort: j,
        modifiers: (addOns ?? []).map(([n, bn, delta]) => ({
          name: n,
          nameBn: bn,
          priceDeltaPaisa: delta * 100,
        })),
      });
      item[key] = row.id;
    }
  }
  const table: Record<string, string> = {};
  for (const [i, [name, seats, area, closed]] of TABLES.entries()) {
    const row = await createTable(tx, manager, {
      propertyId: p,
      outletId,
      name,
      seats,
      area,
      sort: i,
      status: closed ? "closed" : "active",
    });
    table[name] = row.id;
  }

  /** Backdates an order (and its items) so "time open" reads naturally. */
  const ago = async (orderId: string, minutes: number) => {
    const at = sql`now() - make_interval(mins => ${minutes})`;
    await tx.update(s.posOrders).set({ openedAt: at }).where(eq(s.posOrders.id, orderId));
    await tx
      .update(s.posOrderItems)
      .set({ sentAt: sql`case when ${s.posOrderItems.sentAt} is null then null else ${at} end` })
      .where(eq(s.posOrderItems.orderId, orderId));
  };
  const items = async (orderId: string) =>
    tx.select().from(s.posOrderItems).where(eq(s.posOrderItems.orderId, orderId));
  const dineIn = (t: string, lines: [string, number][], covers: number) =>
    createOrder(tx, waiter, {
      propertyId: p,
      outletId,
      type: "dine_in",
      tableId: table[t]!,
      covers,
      items: lines.map(([k, quantity]) => ({ menuItemId: item[k]!, quantity })),
    });

  // Today's paid orders: lunch at T2 in cash, a takeaway by bKash, T4 in cash.
  for (const [t, lines, method, minutes] of [
    [
      "T2",
      [
        ["kacchi", 2],
        ["doi", 2],
        ["lemonade", 2],
      ],
      "cash",
      190,
    ],
    [
      null,
      [
        ["burger", 2],
        ["coffee", 2],
      ],
      "bkash",
      150,
    ],
    [
      "T4",
      [
        ["rupchanda", 1],
        ["khichuri", 2],
        ["tea", 3],
      ],
      "cash",
      120,
    ],
  ] as [string | null, [string, number][], "cash" | "bkash", number][]) {
    const order = t
      ? await dineIn(t, lines, 2)
      : await createOrder(tx, waiter, {
          propertyId: p,
          outletId,
          type: "takeaway",
          guestName: "Tanvir",
          items: lines.map(([k, quantity]) => ({ menuItemId: item[k]!, quantity })),
        });
    for (const it of await items(order.id)) {
      for (let step = 0; step < 3; step += 1)
        await bumpItem(tx, cook, { propertyId: p, itemId: it.id });
    }
    await ago(order.id, minutes);
    await settleOrder(tx, method === "cash" ? cashier : waiter, {
      propertyId: p,
      orderId: order.id,
      method,
    });
  }

  // T1: just sent, nothing started.
  const t1 = await dineIn(
    "T1",
    [
      ["prawn", 1],
      ["lemonade", 2],
    ],
    2,
  );
  await ago(t1.id, 5);

  // T3: everything served, the guests are finishing.
  const t3 = await dineIn(
    "T3",
    [
      ["kacchi", 2],
      ["firni", 2],
      ["coconut", 2],
    ],
    4,
  );
  for (const it of await items(t3.id)) {
    await bumpItem(tx, cook, { propertyId: p, itemId: it.id });
    await bumpItem(tx, cook, { propertyId: p, itemId: it.id });
  }
  await serveReadyItems(tx, waiter, { propertyId: p, orderId: t3.id });
  await ago(t3.id, 42);

  // T6: the kitchen is on it; the drinks are ready at the pass.
  const t6 = await dineIn(
    "T6",
    [
      ["khichuri", 2],
      ["burger", 1],
      ["coffee", 2],
    ],
    3,
  );
  for (const it of await items(t6.id)) {
    await bumpItem(tx, cook, { propertyId: p, itemId: it.id });
    if (it.station === "bar") await bumpItem(tx, cook, { propertyId: p, itemId: it.id });
  }
  await ago(t6.id, 14);

  // T7: a guest ordered from the table's QR code; waiting for a waiter.
  await placeQrOrder(
    tx,
    { tenantId: ids.tenantId, propertyId: p, outletId, tableId: table.T7! },
    {
      items: [
        { menuItemId: item.coconut!, quantity: 3 },
        { menuItemId: item.pancakes!, quantity: 2 },
      ],
      guestName: "Beach table",
    },
  );

  // An open takeaway being prepared.
  const take = await createOrder(tx, waiter, {
    propertyId: p,
    outletId,
    type: "takeaway",
    guestName: "Mr. Alam",
    items: [
      { menuItemId: item.kacchi!, quantity: 3 },
      { menuItemId: item.doi!, quantity: 3 },
    ],
  });
  await ago(take.id, 9);

  // Room service for an in-house guest in 108 (checked in yesterday).
  const [room108] = await tx
    .select()
    .from(s.rooms)
    .where(and(eq(s.rooms.propertyId, p), eq(s.rooms.number, "108")));
  if (room108) {
    const today = businessDate("Asia/Dhaka");
    const booking = await createBooking(
      tx,
      {
        propertyId: p,
        guest: { fullName: "Sabrina Haque", phone: "+8801811000108" },
        source: "phone",
        rooms: [
          {
            roomTypeId: room108.roomTypeId,
            roomId: room108.id,
            checkIn: today,
            checkOut: addDays(today, 2),
          },
        ],
      },
      { tenantId: ids.tenantId, userId: ids.managerUserId },
    );
    // Checked in this morning (the demo skips the desk flow).
    await tx.update(s.bookings).set({ status: "checked_in" }).where(eq(s.bookings.id, booking.id));
    await tx.update(s.rooms).set({ status: "occupied" }).where(eq(s.rooms.id, room108.id));
    const rs = await createOrder(tx, waiter, {
      propertyId: p,
      outletId,
      type: "room_service",
      bookingId: booking.id,
      roomId: room108.id,
      items: [
        { menuItemId: item.prawn!, quantity: 1 },
        { menuItemId: item.firni!, quantity: 2 },
      ],
    });
    await addOrderItems(tx, waiter, {
      propertyId: p,
      orderId: rs.id,
      items: [{ menuItemId: item.tea!, quantity: 2 }],
    });
    await ago(rs.id, 22);
  }
}
