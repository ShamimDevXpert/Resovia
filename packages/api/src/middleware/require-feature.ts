import { cheapestPlanFor, type Feature } from "@resovia/core";
import { createMiddleware } from "hono/factory";
import { ApiError } from "../lib/errors";
import type { AppEnv } from "../types";

/** 402 when the tenant's plan does not include `feature`. */
export const requireFeature = (feature: Feature) =>
  createMiddleware<AppEnv>(async (c, next) => {
    const { features, subscription } = c.get("tenant");
    if (!features.has(feature)) {
      throw new ApiError(402, "feature_locked", "Your plan does not include this module.", {
        feature,
        plan: subscription.planCode,
        requiredPlan: cheapestPlanFor(feature),
      });
    }
    await next();
  });
