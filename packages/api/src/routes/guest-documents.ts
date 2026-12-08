import { randomUUID } from "node:crypto";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { schema } from "@resovia/db";
import { and, eq } from "drizzle-orm";
import { ApiError } from "../lib/errors";
import { moduleGuard } from "../lib/module-guard";
import { getObjectStorage, UPLOAD_URL_TTL_SECONDS, VIEW_URL_TTL_SECONDS } from "../lib/r2";
import type { AppEnv } from "../types";
import { errorResponses } from "./schemas";

const MAX_BYTES = 10 * 1024 * 1024;
const CONTENT_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"] as const;
const KINDS = ["nid", "passport", "visa", "driving_licence", "other"] as const;

const pathParam = (name: string) => z.uuid().openapi({ param: { name, in: "path" } });
const GuestParams = z.object({
  propertyId: pathParam("propertyId"),
  guestId: pathParam("guestId"),
});
const DocumentParams = GuestParams.extend({ documentId: pathParam("documentId") });
const ok = <T extends z.ZodType>(s: T, description = "OK") => ({
  content: { "application/json": { schema: s } },
  description,
});

/** Keys are namespaced by tenant and guest; confirm refuses any key outside that prefix. */
const keyPrefix = (tenantId: string, guestId: string) => `tenants/${tenantId}/guests/${guestId}/`;

export const guestDocuments = new OpenAPIHono<AppEnv>();
guestDocuments.use(
  "/properties/:propertyId/guests/:guestId/documents/*",
  ...moduleGuard({ read: "guests:read", write: "guests:write", feature: "guests" }),
);

const assertGuest = async (c: { var: AppEnv["Variables"] }, guestId: string) => {
  const found = await c.var.tx((tx) =>
    tx.select({ id: schema.guests.id }).from(schema.guests).where(eq(schema.guests.id, guestId)),
  );
  if (found.length === 0) throw new ApiError(404, "not_found", "Guest not found.");
};

guestDocuments.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/guests/{guestId}/documents/upload-url",
    tags: ["Guests"],
    summary: "Presigned upload URL for an ID scan (private bucket, 5 minutes)",
    request: {
      params: GuestParams,
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z
              .object({
                contentType: z.enum(CONTENT_TYPES),
                sizeBytes: z.number().int().min(1).max(MAX_BYTES),
              })
              .openapi("DocumentUploadRequest"),
          },
        },
      },
    },
    responses: {
      200: ok(z.object({ key: z.string(), uploadUrl: z.string(), expiresIn: z.number() })),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { guestId } = c.req.valid("param");
    const { contentType } = c.req.valid("json");
    await assertGuest(c, guestId);
    const key = `${keyPrefix(c.var.tenant.tenantId, guestId)}${randomUUID()}`;
    const uploadUrl = await getObjectStorage().presignPut(key, contentType, UPLOAD_URL_TTL_SECONDS);
    c.set("audit", { action: "guest_document.upload_url", entity: "guest", entityId: guestId });
    return c.json({ key, uploadUrl, expiresIn: UPLOAD_URL_TTL_SECONDS }, 200);
  },
);

guestDocuments.openapi(
  createRoute({
    method: "post",
    path: "/properties/{propertyId}/guests/{guestId}/documents",
    tags: ["Guests"],
    summary: "Record an uploaded ID scan (checks the object exists and matches)",
    request: {
      params: GuestParams,
      body: {
        required: true,
        content: {
          "application/json": {
            schema: z
              .object({
                key: z.string().max(300),
                kind: z.enum(KINDS),
                numberLast4: z
                  .string()
                  .regex(/^[A-Za-z0-9]{1,4}$/, "Only the last 4 characters")
                  .nullish(),
              })
              .openapi("DocumentConfirm"),
          },
        },
      },
    },
    responses: {
      201: ok(z.object({ id: z.uuid(), kind: z.enum(KINDS), contentType: z.string() }), "Created"),
      ...errorResponses,
    },
  }),
  async (c) => {
    const { guestId } = c.req.valid("param");
    const input = c.req.valid("json");
    const tenant = c.var.tenant;
    if (!input.key.startsWith(keyPrefix(tenant.tenantId, guestId)) || input.key.includes("..")) {
      throw new ApiError(422, "bad_key", "That upload does not belong to this guest.");
    }
    await assertGuest(c, guestId);
    const object = await getObjectStorage().head(input.key);
    if (!object) throw new ApiError(422, "upload_missing", "The file has not finished uploading.");
    const contentType = (object.contentType ?? "").split(";")[0]!.trim();
    if (
      !(CONTENT_TYPES as readonly string[]).includes(contentType) ||
      object.size < 1 ||
      object.size > MAX_BYTES
    ) {
      throw new ApiError(422, "bad_upload", "Upload a JPEG, PNG, WebP or PDF up to 10 MB.");
    }
    const [row] = await c.var.tx((tx) =>
      tx
        .insert(schema.guestDocuments)
        .values({
          tenantId: tenant.tenantId,
          guestId,
          kind: input.kind,
          numberLast4: input.numberLast4 ?? null,
          r2Key: input.key,
          contentType,
          sizeBytes: object.size,
          uploadedBy: tenant.userId,
        })
        .returning(),
    );
    c.set("audit", {
      action: "guest_document.add",
      entity: "guest",
      entityId: guestId,
      after: { documentId: row!.id, kind: row!.kind },
    });
    return c.json({ id: row!.id, kind: row!.kind, contentType: row!.contentType }, 201);
  },
);

guestDocuments.openapi(
  createRoute({
    method: "get",
    path: "/properties/{propertyId}/guests/{guestId}/documents/{documentId}/url",
    tags: ["Guests"],
    summary: "Short-lived view URL for one ID scan",
    request: { params: DocumentParams },
    responses: { 200: ok(z.object({ url: z.string(), expiresIn: z.number() })), ...errorResponses },
  }),
  async (c) => {
    const { guestId, documentId } = c.req.valid("param");
    const [doc] = await c.var.tx((tx) =>
      tx
        .select({ key: schema.guestDocuments.r2Key })
        .from(schema.guestDocuments)
        .where(
          and(eq(schema.guestDocuments.id, documentId), eq(schema.guestDocuments.guestId, guestId)),
        ),
    );
    if (!doc) throw new ApiError(404, "not_found", "Document not found.");
    const url = await getObjectStorage().presignGet(doc.key, VIEW_URL_TTL_SECONDS);
    return c.json({ url, expiresIn: VIEW_URL_TTL_SECONDS }, 200);
  },
);
