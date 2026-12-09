import { addDays } from "@resovia/core/rates";
import { and, eq, inArray } from "drizzle-orm";
import { businessDate } from "../bookings/context";
import { createBooking } from "../bookings/create";
import type { Tx } from "../client";
import { createTicket } from "../housekeeping/maintenance";
import {
  assignTask,
  createTask,
  finishTask,
  setTaskItem,
  startTask,
  taskItems,
  type HkActor,
} from "../housekeeping/tasks";
import * as s from "../schema/index";

/** Extra housekeepers so the "Team now" strip has a team. Same demo password. */
export const DEMO_EXTRA_HOUSEKEEPERS = [
  {
    role: "housekeeping",
    name: "Rakib Hossain",
    email: "housekeeping2@azurebay.test",
    phone: null,
  },
  { role: "housekeeping", name: "Shirin Akter", email: "housekeeping3@azurebay.test", phone: null },
] as const;

/**
 * Azure Bay's housekeeping morning: guests arriving into 101 and 104 while
 * both are still dirty (the banner), one room being cleaned, one waiting for
 * inspection, one assigned, and two maintenance tickets, one blocking room 205.
 */
export async function seedHousekeeping(
  tx: Tx,
  ids: {
    tenantId: string;
    propertyId: string;
    managerUserId: string;
    housekeeperIds: [string, string, string];
    maintenanceUserId: string;
  },
) {
  const [mitu, rakib, shirin] = ids.housekeeperIds;
  const manager: HkActor = { tenantId: ids.tenantId, userId: ids.managerUserId, canManage: true };
  const as = (userId: string): HkActor => ({ tenantId: ids.tenantId, userId, canManage: false });
  const p = ids.propertyId;
  const roomRows = await tx.select().from(s.rooms).where(eq(s.rooms.propertyId, p));
  const room = (n: string) => roomRows.find((r) => r.number === n)!;
  const today = businessDate("Asia/Dhaka");

  // Rooms left dirty by this morning's check-outs.
  await tx
    .update(s.rooms)
    .set({ status: "vacant_dirty", housekeepingStatus: "dirty" })
    .where(
      and(eq(s.rooms.propertyId, p), inArray(s.rooms.number, ["101", "104", "106", "401", "404"])),
    );

  // Guests due in today, booked into the two dirty rooms.
  for (const [number, guest, phone] of [
    ["101", "Tahmina Akter", "+8801811000101"],
    ["104", "Kamal Hossain", "+8801811000104"],
  ] as const) {
    await createBooking(
      tx,
      {
        propertyId: p,
        guest: { fullName: guest, phone },
        source: "phone",
        rooms: [
          {
            roomTypeId: room(number).roomTypeId,
            roomId: room(number).id,
            checkIn: today,
            checkOut: addDays(today, 2),
          },
        ],
      },
      { tenantId: ids.tenantId, userId: ids.managerUserId },
    );
  }

  const task = (number: string, assignedTo: string | null = null) =>
    createTask(tx, manager, {
      propertyId: p,
      roomId: room(number).id,
      type: "checkout",
      source: "checkout",
      assignedTo,
    });

  await task("101");
  await task("104", rakib);
  await task("106", shirin);

  const cleaning = await task("401", mitu);
  await startTask(tx, as(mitu), { propertyId: p, taskId: cleaning.id });
  for (const item of (await taskItems(tx, [cleaning.id])).slice(0, 5)) {
    await setTaskItem(tx, as(mitu), {
      propertyId: p,
      taskId: cleaning.id,
      itemId: item.id,
      done: true,
    });
  }

  const waiting = await task("404", null);
  await assignTask(tx, manager, { propertyId: p, taskId: waiting.id, userId: shirin });
  await startTask(tx, as(shirin), { propertyId: p, taskId: waiting.id });
  for (const item of await taskItems(tx, [waiting.id])) {
    await setTaskItem(tx, as(shirin), {
      propertyId: p,
      taskId: waiting.id,
      itemId: item.id,
      done: true,
    });
  }
  await finishTask(tx, as(shirin), { propertyId: p, taskId: waiting.id });

  await createTicket(tx, manager, {
    propertyId: p,
    roomId: room("205").id,
    title: "AC not cooling",
    description: "Guest complained last night. Compressor makes a clicking sound.",
    category: "ac",
    priority: "high",
    assignedTo: ids.maintenanceUserId,
    blockRoom: true,
  });
  await createTicket(tx, as(rakib), {
    propertyId: p,
    location: "Lobby lift",
    title: "Lift door slow to close",
    category: "other",
    priority: "normal",
  });
}
