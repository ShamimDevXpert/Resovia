import { OpenAPIHono } from "@hono/zod-openapi";
import { randomUUID } from "node:crypto";
import { ApiError } from "./lib/errors";
import { loadSession } from "./middleware";
import { admin, billingCron } from "./routes/admin";
import { billing, billingGateway } from "./routes/billing";
import { bookingEvents } from "./routes/booking-events";
import { bookings } from "./routes/bookings";
import { frontDesk } from "./routes/front-desk";
import { cashbox } from "./routes/cashbox";
import { communication } from "./routes/communication";
import { guestsChat } from "./routes/guests-chat";
import { publicSiteRoutes } from "./routes/public-site";
import { website } from "./routes/website";
import { messagesCron } from "./routes/messages-cron";
import { guestDocuments } from "./routes/guest-documents";
import { health } from "./routes/health";
import { housekeeping } from "./routes/housekeeping";
import { housekeepingEvents } from "./routes/housekeeping-events";
import { expensesRoutes } from "./routes/expenses";
import { aiCron, aiRoutes } from "./routes/ai";
import { finance } from "./routes/finance";
import { insights } from "./routes/insights";
import { inventory } from "./routes/inventory";
import { meals } from "./routes/meals";
import { services } from "./routes/services";
import { invites } from "./routes/invites";
import { marketplace, marketplaceCron, marketplaceGateway } from "./routes/marketplace";
import { me } from "./routes/me";
import { mobile, pushCron } from "./routes/mobile";
import { onboarding } from "./routes/onboarding";
import { rates } from "./routes/rates";
import { restaurant } from "./routes/restaurant";
import { restaurantEvents } from "./routes/restaurant-events";
import { restaurantPublic } from "./routes/restaurant-public";
import { rooms } from "./routes/rooms";
import { signup } from "./routes/signup";
import { staff } from "./routes/staff";
import { team } from "./routes/team";
import type { AppEnv } from "./types";

export const API_BASE = "/api/v1";

export function createApp() {
  const app = new OpenAPIHono<AppEnv>({
    defaultHook: (result, c) => {
      if (!result.success) {
        return c.json(
          {
            error: {
              code: "validation_failed",
              message: "Some fields are invalid.",
              details: result.error.issues,
            },
          },
          422,
        );
      }
    },
  }).basePath(API_BASE);

  app.use("*", async (c, next) => {
    const requestId = c.req.header("x-request-id") ?? randomUUID();
    c.set("requestId", requestId);
    c.set("audit", undefined);
    c.header("x-request-id", requestId);
    await next();
  });
  app.use("*", loadSession);

  app.onError((err, c) => {
    if (err instanceof ApiError) return c.json(err.toBody(), err.status);
    console.error(`[api] ${c.req.method} ${c.req.path}`, err);
    return c.json({ error: { code: "internal", message: "Something went wrong." } }, 500);
  });
  app.notFound((c) => c.json({ error: { code: "not_found", message: "No such endpoint." } }, 404));

  const routes = app
    .route("/", health)
    .route("/", signup)
    .route("/", me)
    .route("/", onboarding)
    .route("/", invites)
    .route("/", team)
    .route("/", rooms)
    .route("/", rates)
    .route("/", bookings)
    .route("/", frontDesk)
    .route("/", guestDocuments)
    .route("/", bookingEvents)
    .route("/", cashbox)
    .route("/", housekeeping)
    .route("/", housekeepingEvents)
    .route("/", restaurant)
    .route("/", restaurantEvents)
    .route("/", restaurantPublic)
    .route("/", insights)
    .route("/", inventory)
    .route("/", expensesRoutes)
    .route("/", services)
    .route("/", meals)
    .route("/", finance)
    .route("/", staff)
    .route("/", mobile)
    .route("/", pushCron)
    .route("/", communication)
    .route("/", guestsChat)
    .route("/", website)
    .route("/", publicSiteRoutes)
    .route("/", messagesCron)
    .route("/", marketplace)
    .route("/", marketplaceGateway)
    .route("/", marketplaceCron)
    .route("/", billing)
    .route("/", billingGateway)
    .route("/", admin)
    .route("/", billingCron)
    .route("/", aiRoutes)
    .route("/", aiCron);

  app.doc31("/openapi.json", {
    openapi: "3.1.0",
    info: {
      title: "Resovia API",
      version: "1.0.0",
      description:
        "Every Stay. Every Service. One Platform. Tenant routes need a session cookie (or bearer token) and use X-Tenant-Id to pick the business.",
    },
    servers: [{ url: "/" }],
  });

  return routes;
}

export type AppType = ReturnType<typeof createApp>;
