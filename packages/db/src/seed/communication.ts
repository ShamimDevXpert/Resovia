import { defaultSiteContent } from "@resovia/core/website";
import { and, eq } from "drizzle-orm";
import type { Tx } from "../client";
import { sendGuestChat, sendStaffChat } from "../communication/chat";
import {
  claimDueMessages,
  queueManualMessage,
  recordSendOutcome,
  saveAutomation,
} from "../communication/messages";
import {
  ensureReviewRequest,
  publishReview,
  replyToReview,
  submitReview,
} from "../communication/reviews";
import { publishSite, saveSiteDraft } from "../communication/website";
import * as s from "../schema/index";

const ROOT = "resovia.app";

/**
 * Azure Bay's guest-facing side: a published website on azure-bay.resovia.app,
 * three automations switched on, a chat with the guest in 108, her review
 * (answered and shown on the site) and a one-off SMS in the delivery log.
 */
export async function seedCommunication(
  tx: Tx,
  ids: { tenantId: string; propertyId: string; ownerUserId: string; frontDeskUserId: string },
) {
  const owner = { tenantId: ids.tenantId, userId: ids.ownerUserId };
  const desk = { tenantId: ids.tenantId, userId: ids.frontDeskUserId };
  const p = ids.propertyId;

  const [prop] = await tx.select().from(s.properties).where(eq(s.properties.id, p));
  const types = await tx.select().from(s.roomTypes).where(eq(s.roomTypes.propertyId, p));
  const content = defaultSiteContent(prop!.name);
  content.tagline = {
    en: "Sea views, slow mornings, Cox's Bazar at your door",
    bn: "সমুদ্রের দৃশ্য, ধীর সকাল, দোরগোড়ায় কক্সবাজার",
  };
  content.sections = content.sections.map((sec) =>
    sec.kind === "offers" ? { ...sec, visible: true } : sec,
  );
  content.offers = [
    {
      id: "welcome",
      title: { en: "Book direct and save ৳1,000", bn: "সরাসরি বুক করে ৳১,০০০ সাশ্রয়" },
      text: {
        en: "Our best price is always here. Use the code at checkout.",
        bn: "সবচেয়ে কম দাম সবসময় এখানেই। বুকিংয়ের সময় কোডটি ব্যবহার করুন।",
      },
      promoCode: "WELCOME1000",
      imageUrl: null,
      validUntil: null,
      visible: true,
    },
  ];
  content.rooms = types.map((t) => ({
    roomTypeId: t.id,
    visible: true,
    description: { en: "", bn: "" },
    imageUrls: [],
    amenities: [],
  }));
  content.whatsapp = "+8801700000000";
  await saveSiteDraft(tx, owner, p, { content }, ROOT);
  await publishSite(tx, owner, p, true, ROOT);

  // Listed on the Resovia marketplace (opt-in), so /stays finds it.
  await tx.insert(s.marketplaceListings).values({
    tenantId: ids.tenantId,
    propertyId: p,
    isListed: true,
    area: "Kolatoli",
    depositBps: 3000,
    allowPartial: true,
    listedAt: new Date(),
    updatedBy: ids.ownerUserId,
  });

  // Automations on from now: older demo stays are not messaged.
  await saveAutomation(tx, owner, p, "booking_confirmed", {
    enabled: true,
    channels: ["sms", "email"],
    offset: 0,
    sendTime: "10:00",
  });
  await saveAutomation(tx, owner, p, "pre_arrival", {
    enabled: true,
    channels: ["sms", "whatsapp"],
    offset: 1,
    sendTime: "10:00",
  });
  await saveAutomation(tx, owner, p, "review_request", {
    enabled: true,
    channels: ["sms"],
    offset: 24,
    sendTime: "10:00",
  });

  // The in-house guest in 108 (from the restaurant seed).
  const [stay] = await tx
    .select({ booking: s.bookings, guestId: s.guests.id })
    .from(s.bookings)
    .innerJoin(s.guests, eq(s.guests.id, s.bookings.guestId))
    .where(and(eq(s.bookings.propertyId, p), eq(s.guests.phone, "+8801811000108")));
  if (!stay) return;
  const bookingId = stay.booking.id;
  const ref = { tenantId: ids.tenantId, propertyId: p, bookingId };

  await sendGuestChat(tx, ref, "Hi, could we get two extra towels and a pillow in 108?");
  await sendStaffChat(
    tx,
    desk,
    p,
    bookingId,
    "Of course! Housekeeping will bring them in 10 minutes.",
  );
  await sendGuestChat(tx, ref, "Thank you! Also, what time does breakfast start?");

  const review = await ensureReviewRequest(tx, owner, p, bookingId);
  await submitReview(
    tx,
    { tenantId: ids.tenantId, propertyId: p, reviewId: review.id },
    {
      rating: 5,
      comment: "Spotless room, friendly front desk and the kacchi from room service was excellent.",
    },
  );
  await replyToReview(
    tx,
    owner,
    p,
    review.id,
    "Thank you, Sabrina! We hope to see you again soon.",
  );
  await publishReview(tx, p, review.id, true);

  await queueManualMessage(tx, desk, {
    propertyId: p,
    guestId: stay.guestId,
    bookingId,
    channel: "sms",
    body: "Hi Sabrina, your airport pickup is booked for 11:00 tomorrow. Azure Bay front desk.",
  });
  for (const m of await claimDueMessages(tx)) {
    await recordSendOutcome(tx, m, { ok: true, provider: "log", providerMessageId: null });
  }
}
