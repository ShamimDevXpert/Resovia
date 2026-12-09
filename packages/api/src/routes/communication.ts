import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import {
  DELIVERY_STATUSES,
  MESSAGE_CHANNELS,
  MESSAGE_EVENTS,
  MESSAGE_LOCALES,
  TEMPLATE_VARIABLES,
} from "@resovia/core/messaging";
import {
  getDefaultLocale,
  listAutomations,
  listDeliveries,
  listTemplates,
  queueManualMessage,
  resetTemplate,
  retryDelivery,
  saveAutomation,
  saveTemplate,
  setDefaultLocale,
} from "@resovia/db";
import { deliverForTenant, deliverSoon } from "../jobs/messages";
import { providerStatus } from "../lib/messaging";
import { moduleGuard } from "../lib/module-guard";
import type { AppEnv } from "../types";
import { actorOf, jsonBody, ok, pathParam, PropertyParams, run, View } from "./comms-common";
import { errorResponses } from "./schemas";

/**
 * Communication Center: templates per event, channel and language, the
 * automations that send them, one-off messages and the delivery log.
 */
export const communication = new OpenAPIHono<AppEnv>();

const P = "/properties/:propertyId/communication";
for (const path of [
  "/overview",
  "/templates",
  "/templates/reset",
  "/automations/:event",
  "/settings",
  "/messages",
  "/messages/run",
  "/messages/:messageId/retry",
]) {
  communication.use(
    `${P}${path}`,
    ...moduleGuard({
      read: "communication:read",
      write: "communication:write",
      feature: "communication",
    }),
  );
}

const Event = z.enum(MESSAGE_EVENTS);
const Channel = z.enum(MESSAGE_CHANNELS);
const Locale = z.enum(MESSAGE_LOCALES);
const tag = ["Communication Center"];
const path = (p: string) => `/properties/{propertyId}/communication${p}`;

communication.openapi(
  createRoute({
    method: "get",
    path: path("/overview"),
    tags: tag,
    summary: "Channel drivers, automations, default language and last-30-day delivery counts",
    request: { params: PropertyParams },
    responses: { 200: ok(View("CommunicationOverview")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const data = await run(() =>
      c.var.tx(async (tx) => ({
        providers: providerStatus(),
        automations: await listAutomations(tx, propertyId),
        defaultLocale: await getDefaultLocale(tx, propertyId),
        last30Days: (await listDeliveries(tx, propertyId, { limit: 1 })).last30Days,
      })),
    );
    return c.json(data, 200);
  },
);

communication.openapi(
  createRoute({
    method: "get",
    path: path("/templates"),
    tags: tag,
    summary: "Every template (event × channel × language), the property's own or the built-in text",
    request: { params: PropertyParams },
    responses: { 200: ok(View("MessageTemplates")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const items = await run(() => c.var.tx((tx) => listTemplates(tx, propertyId)));
    return c.json({ items, variables: TEMPLATE_VARIABLES }, 200);
  },
);

const TemplateKey = z.object({ event: Event, channel: Channel, locale: Locale });
communication.openapi(
  createRoute({
    method: "put",
    path: path("/templates"),
    tags: tag,
    summary: "Save a template. Unknown placeholders and over-long SMS are refused.",
    request: {
      params: PropertyParams,
      ...jsonBody(
        TemplateKey.extend({
          subject: z.string().max(200).nullish(),
          body: z.string().max(2000),
        }).openapi("MessageTemplate"),
      ),
    },
    responses: { 200: ok(View("MessageTemplateSaved")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const saved = await run(() =>
      c.var.tx((tx) =>
        saveTemplate(tx, actorOf(c), propertyId, { ...input, subject: input.subject ?? null }),
      ),
    );
    c.set("audit", {
      action: "communication.template_saved",
      entity: "message_template",
      entityId: `${input.event}:${input.channel}:${input.locale}`,
      after: { subject: input.subject ?? null, body: input.body },
    });
    return c.json(saved, 200);
  },
);

communication.openapi(
  createRoute({
    method: "post",
    path: path("/templates/reset"),
    tags: tag,
    summary: "Go back to the built-in text for one template",
    request: { params: PropertyParams, ...jsonBody(TemplateKey) },
    responses: { 200: ok(View("MessageTemplateReset")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const key = c.req.valid("json");
    const out = await run(() => c.var.tx((tx) => resetTemplate(tx, propertyId, key)));
    c.set("audit", {
      action: "communication.template_reset",
      entity: "message_template",
      entityId: `${key.event}:${key.channel}:${key.locale}`,
    });
    return c.json(out, 200);
  },
);

communication.openapi(
  createRoute({
    method: "put",
    path: path("/automations/{event}"),
    tags: tag,
    summary: "Switch an automatic message on or off, with its channels and timing",
    request: {
      params: PropertyParams.extend({
        event: Event.openapi({ param: { name: "event", in: "path" } }),
      }),
      ...jsonBody(
        z
          .object({
            enabled: z.boolean(),
            channels: z.array(Channel).max(3),
            offset: z.number().int().min(0).max(168),
            sendTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
          })
          .openapi("MessageAutomation"),
      ),
    },
    responses: { 200: ok(View("MessageAutomationSaved")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, event } = c.req.valid("param");
    const input = c.req.valid("json");
    const saved = await run(() =>
      c.var.tx((tx) => saveAutomation(tx, actorOf(c), propertyId, event, input)),
    );
    c.set("audit", {
      action: "communication.automation_saved",
      entity: "message_automation",
      entityId: event,
      after: input,
    });
    return c.json(saved, 200);
  },
);

communication.openapi(
  createRoute({
    method: "put",
    path: path("/settings"),
    tags: tag,
    summary: "Language used for guests who have not chosen one",
    request: { params: PropertyParams, ...jsonBody(z.object({ defaultLocale: Locale })) },
    responses: { 200: ok(View("CommunicationSettings")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { defaultLocale } = c.req.valid("json");
    const out = await run(() =>
      c.var.tx((tx) => setDefaultLocale(tx, actorOf(c), propertyId, defaultLocale)),
    );
    c.set("audit", {
      action: "communication.settings",
      entity: "communication_settings",
      after: out,
    });
    return c.json(out, 200);
  },
);

communication.openapi(
  createRoute({
    method: "get",
    path: path("/messages"),
    tags: tag,
    summary: "Delivery log: every message queued, sent, failed or skipped, newest first",
    request: {
      params: PropertyParams,
      query: z.object({
        status: z.enum(DELIVERY_STATUSES).optional(),
        channel: Channel.optional(),
        kind: z.enum([...MESSAGE_EVENTS, "manual"]).optional(),
        guestId: z.uuid().optional(),
        bookingId: z.uuid().optional(),
        q: z.string().max(80).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
        offset: z.coerce.number().int().min(0).max(10_000).optional(),
      }),
    },
    responses: { 200: ok(View("MessageLog")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const q = c.req.valid("query");
    return c.json(await run(() => c.var.tx((tx) => listDeliveries(tx, propertyId, q))), 200);
  },
);

communication.openapi(
  createRoute({
    method: "post",
    path: path("/messages"),
    tags: tag,
    summary: "Send a one-off SMS, WhatsApp or email to a guest",
    request: {
      params: PropertyParams,
      ...jsonBody(
        z
          .object({
            guestId: z.uuid(),
            bookingId: z.uuid().nullish(),
            channel: Channel,
            subject: z.string().max(200).nullish(),
            body: z.string().min(1).max(2000),
          })
          .openapi("ManualMessage"),
      ),
    },
    responses: { 201: ok(View("ManualMessageQueued"), "Queued"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    const queued = await run(() =>
      c.var.tx((tx) => queueManualMessage(tx, actorOf(c), { propertyId, ...input })),
    );
    c.set("audit", {
      action: "communication.message_sent",
      entity: "message_delivery",
      entityId: queued.id,
      after: { channel: input.channel, guestId: input.guestId },
    });
    await deliverSoon(c.get("tenant").tenantId);
    return c.json(queued, 201);
  },
);

communication.openapi(
  createRoute({
    method: "post",
    path: path("/messages/{messageId}/retry"),
    tags: tag,
    summary: "Queue a failed or skipped message again (a new log row)",
    request: { params: PropertyParams.extend({ messageId: pathParam("messageId") }) },
    responses: { 201: ok(View("MessageRetried"), "Queued"), ...errorResponses },
  }),
  async (c) => {
    const { propertyId, messageId } = c.req.valid("param");
    const out = await run(() =>
      c.var.tx((tx) => retryDelivery(tx, actorOf(c), propertyId, messageId)),
    );
    c.set("audit", {
      action: "communication.message_retried",
      entity: "message_delivery",
      entityId: messageId,
      after: out,
    });
    await deliverSoon(c.get("tenant").tenantId);
    return c.json(out, 201);
  },
);

communication.openapi(
  createRoute({
    method: "post",
    path: path("/messages/run"),
    tags: tag,
    summary: "Queue and send everything due now (the scheduler does this every 5 minutes)",
    request: { params: PropertyParams },
    responses: { 200: ok(View("MessageRun")), ...errorResponses },
  }),
  async (c) => {
    const out = await deliverForTenant(c.get("tenant").tenantId);
    c.set("audit", { action: "communication.run", entity: "message_delivery", after: out });
    return c.json(out, 200);
  },
);
