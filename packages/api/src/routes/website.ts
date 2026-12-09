import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { cheapestPlanFor } from "@resovia/core";
import {
  domainToVerify,
  getWebsiteAdmin,
  publicSite,
  publishSite,
  recordDomainCheck,
  saveSiteDraft,
  setCustomDomain,
  setSubdomain,
} from "@resovia/db";
import type { Context } from "hono";
import { hasTxtRecord } from "../lib/dns";
import { ApiError } from "../lib/errors";
import { moduleGuard } from "../lib/module-guard";
import { cnameTarget, rootDomain } from "../lib/site-config";
import type { AppEnv } from "../types";
import { actorOf, jsonBody, ok, PropertyParams, run, View } from "./comms-common";
import { errorResponses } from "./schemas";

/** Website Management: design, homepage sections, rooms and offers, addresses. */
export const website = new OpenAPIHono<AppEnv>();

const P = "/properties/:propertyId/website";
for (const p of ["", "/draft", "/publish", "/subdomain", "/domain", "/domain/verify", "/preview"]) {
  website.use(
    `${P}${p}`,
    ...moduleGuard({ read: "website:read", write: "website:write", feature: "website" }),
  );
}

const tag = ["Website Management"];
const path = (p: string) => `/properties/{propertyId}/website${p}`;

const needsCustomDomain = (c: Context<AppEnv>) => {
  if (!c.get("tenant").features.has("website_custom_domain")) {
    throw new ApiError(402, "feature_locked", "Your plan does not include a custom domain.", {
      feature: "website_custom_domain",
      requiredPlan: cheapestPlanFor("website_custom_domain"),
    });
  }
};

website.openapi(
  createRoute({
    method: "get",
    path: path(""),
    tags: tag,
    summary:
      "The website editor: draft content, addresses, publish state, room types and promo codes",
    request: { params: PropertyParams },
    responses: { 200: ok(View("WebsiteAdmin")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const data = await run(() =>
      c.var.tx((tx) => getWebsiteAdmin(tx, actorOf(c), propertyId, rootDomain())),
    );
    return c.json(
      {
        ...data,
        rootDomain: rootDomain(),
        cnameTarget: cnameTarget(),
        customDomainInPlan: c.get("tenant").features.has("website_custom_domain"),
        customDomainPlan: cheapestPlanFor("website_custom_domain"),
        bookingEngine: c.get("tenant").features.has("bookings"),
      },
      200,
    );
  },
);

website.openapi(
  createRoute({
    method: "put",
    path: path("/draft"),
    tags: tag,
    summary: "Save the draft (theme, sections, rooms, offers). Visitors see it after Publish.",
    request: {
      params: PropertyParams,
      ...jsonBody(
        z
          .object({
            content: z.record(z.string(), z.unknown()),
            expectedVersion: z.number().int().min(1).optional(),
          })
          .openapi("WebsiteDraft"),
      ),
    },
    responses: { 200: ok(View("WebsiteDraftSaved")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const input = c.req.valid("json");
    if (JSON.stringify(input.content).length > 200_000) {
      throw new ApiError(413, "too_large", "The website content is too large.");
    }
    const out = await run(() =>
      c.var.tx((tx) => saveSiteDraft(tx, actorOf(c), propertyId, input, rootDomain())),
    );
    c.set("audit", {
      action: "website.draft_saved",
      entity: "website",
      entityId: out.site.id,
      after: { version: out.site.version },
    });
    return c.json({ site: out.site, draft: out.draft }, 200);
  },
);

website.openapi(
  createRoute({
    method: "post",
    path: path("/publish"),
    tags: tag,
    summary: "Publish the draft (live: true) or take the site offline (live: false)",
    request: { params: PropertyParams, ...jsonBody(z.object({ live: z.boolean() })) },
    responses: { 200: ok(View("WebsitePublished")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { live } = c.req.valid("json");
    const site = await run(() =>
      c.var.tx((tx) => publishSite(tx, actorOf(c), propertyId, live, rootDomain())),
    );
    c.set("audit", {
      action: live ? "website.published" : "website.unpublished",
      entity: "website",
      entityId: site.id,
      after: { version: site.version, url: site.url },
    });
    return c.json(site, 200);
  },
);

website.openapi(
  createRoute({
    method: "put",
    path: path("/subdomain"),
    tags: tag,
    summary: "Change the <name>.resovia.app address",
    request: {
      params: PropertyParams,
      ...jsonBody(z.object({ subdomain: z.string().min(1).max(63) })),
    },
    responses: { 200: ok(View("WebsiteAddress")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { subdomain } = c.req.valid("json");
    const site = await run(() =>
      c.var.tx((tx) => setSubdomain(tx, actorOf(c), propertyId, subdomain, rootDomain())),
    );
    c.set("audit", {
      action: "website.subdomain",
      entity: "website",
      entityId: site.id,
      after: { subdomain: site.subdomain },
    });
    return c.json(site, 200);
  },
);

website.openapi(
  createRoute({
    method: "put",
    path: path("/domain"),
    tags: tag,
    summary: "Connect your own domain (null disconnects). It goes live after DNS verification.",
    request: {
      params: PropertyParams,
      ...jsonBody(z.object({ domain: z.string().max(253).nullable() })),
    },
    responses: { 200: ok(View("WebsiteAddress")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    const { domain } = c.req.valid("json");
    if (domain) needsCustomDomain(c);
    const site = await run(() =>
      c.var.tx((tx) => setCustomDomain(tx, actorOf(c), propertyId, domain, rootDomain())),
    );
    c.set("audit", {
      action: domain ? "website.domain_added" : "website.domain_removed",
      entity: "website",
      entityId: site.id,
      after: { domain: site.customDomain },
    });
    return c.json(site, 200);
  },
);

website.openapi(
  createRoute({
    method: "post",
    path: path("/domain/verify"),
    tags: tag,
    summary: "Check the TXT record that proves the domain is yours",
    request: { params: PropertyParams },
    responses: { 200: ok(View("WebsiteDomainCheck")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    needsCustomDomain(c);
    const record = await run(() => c.var.tx((tx) => domainToVerify(tx, propertyId)));
    const verified = await hasTxtRecord(record.name, record.value);
    const site = await run(() =>
      c.var.tx((tx) => recordDomainCheck(tx, actorOf(c), propertyId, verified, rootDomain())),
    );
    c.set("audit", {
      action: "website.domain_checked",
      entity: "website",
      entityId: site.id,
      after: { domain: site.customDomain, verified },
    });
    return c.json({ verified, site }, 200);
  },
);

website.openapi(
  createRoute({
    method: "get",
    path: path("/preview"),
    tags: tag,
    summary: "The draft rendered as visitors would see it (not public)",
    request: { params: PropertyParams },
    responses: { 200: ok(View("WebsitePreview")), ...errorResponses },
  }),
  async (c) => {
    const { propertyId } = c.req.valid("param");
    return c.json(
      await run(() => c.var.tx((tx) => publicSite(tx, propertyId, { draft: true }))),
      200,
    );
  },
);
