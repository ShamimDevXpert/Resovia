import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { ROLE_LABELS } from "@resovia/core";
import { getDb, schema, withTenant } from "@resovia/db";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { isValidPhone, normalizePhone } from "../auth";
import { ApiError } from "../lib/errors";
import { systemRoleId } from "../lib/provision";
import { sendSms } from "../lib/sms";
import { newToken, sha256 } from "../lib/tokens";
import { guard, requireAuth } from "../middleware";
import type { AppEnv } from "../types";
import { RoleKeySchema, errorResponses } from "./schemas";

const INVITE_TTL_DAYS = 7;
const appUrl = () =>
  process.env.NEXT_PUBLIC_APP_URL ?? process.env.BETTER_AUTH_URL ?? "http://localhost:3000";

const CreateInvite = z
  .object({
    name: z.string().trim().max(100).optional(),
    email: z.email().optional(),
    phone: z.string().optional(),
    role: RoleKeySchema,
    propertyIds: z.array(z.uuid()).optional(),
  })
  .refine((b) => b.email || b.phone, {
    message: "Give an email or a phone number",
    path: ["email"],
  })
  .openapi("CreateInvite");

const InviteSchema = z
  .object({
    id: z.uuid(),
    name: z.string().nullable(),
    email: z.string().nullable(),
    phoneNumber: z.string().nullable(),
    role: z.string(),
    expiresAt: z.string(),
    acceptedAt: z.string().nullable(),
  })
  .openapi("Invite");

const CreatedInvite = InviteSchema.extend({ inviteUrl: z.string() }).openapi("CreatedInvite");

const TokenParam = z.object({
  token: z
    .string()
    .min(20)
    .openapi({ param: { name: "token", in: "path" } }),
});

const PublicInvite = z
  .object({
    tenantName: z.string(),
    role: z.string(),
    email: z.string().nullable(),
    phoneNumber: z.string().nullable(),
    status: z.enum(["pending", "accepted", "expired"]),
  })
  .openapi("PublicInvite");

const create = createRoute({
  method: "post",
  path: "/invites",
  tags: ["Team"],
  summary: "Invite a staff member by phone or email with a role",
  request: { body: { content: { "application/json": { schema: CreateInvite } }, required: true } },
  responses: {
    201: {
      content: { "application/json": { schema: CreatedInvite } },
      description: "Invite created and sent",
    },
    ...errorResponses,
  },
});

const list = createRoute({
  method: "get",
  path: "/invites",
  tags: ["Team"],
  summary: "Pending and accepted invites",
  responses: {
    200: { content: { "application/json": { schema: z.array(InviteSchema) } }, description: "OK" },
    ...errorResponses,
  },
});

const show = createRoute({
  method: "get",
  path: "/invites/{token}",
  tags: ["Team"],
  summary: "Look up an invite by its token (public)",
  request: { params: TokenParam },
  responses: {
    200: { content: { "application/json": { schema: PublicInvite } }, description: "OK" },
    ...errorResponses,
  },
});

const accept = createRoute({
  method: "post",
  path: "/invites/{token}/accept",
  tags: ["Team"],
  summary: "Accept an invite as the signed-in user",
  request: { params: TokenParam },
  responses: {
    200: {
      content: {
        "application/json": { schema: z.object({ tenantId: z.uuid(), role: z.string() }) },
      },
      description: "Joined",
    },
    ...errorResponses,
  },
});

type InviteRow = {
  id: string;
  tenantId: string;
  roleId: string;
  email: string | null;
  phoneNumber: string | null;
  name: string | null;
  expiresAt: Date;
  acceptedAt: Date | null;
};

async function findByToken(token: string): Promise<InviteRow | null> {
  const res = await getDb().execute(sql`select * from app.find_invitation(${sha256(token)})`);
  const r = res.rows[0] as Record<string, unknown> | undefined;
  if (!r) return null;
  return {
    id: r.id as string,
    tenantId: r.tenant_id as string,
    roleId: r.role_id as string,
    email: (r.email as string | null) ?? null,
    phoneNumber: (r.phone_number as string | null) ?? null,
    name: (r.name as string | null) ?? null,
    expiresAt: new Date(r.expires_at as string),
    acceptedAt: r.accepted_at ? new Date(r.accepted_at as string) : null,
  };
}

export const invites = new OpenAPIHono<AppEnv>();

invites.on(["GET", "POST"], "/invites", ...guard({ permission: "members:invite" }));
invites.post("/invites/:token/accept", requireAuth);

invites.openapi(create, async (c) => {
  const body = c.req.valid("json");
  const tenant = c.var.tenant;
  if (body.role === "owner" && tenant.role !== "owner") {
    throw new ApiError(403, "forbidden_role", "Only an owner can invite another owner.");
  }
  const phone = body.phone ? normalizePhone(body.phone) : null;
  if (phone && !isValidPhone(phone))
    throw new ApiError(400, "bad_phone", "Enter a valid phone number.");

  const token = newToken();
  const inviteUrl = `${appUrl()}/accept-invite/${token}`;
  const row = await c.var.tx(async (tx) => {
    if (body.propertyIds?.length) {
      const owned = await tx.select({ id: schema.properties.id }).from(schema.properties);
      const ids = new Set(owned.map((p) => p.id));
      if (!body.propertyIds.every((id) => ids.has(id)))
        throw new ApiError(400, "bad_property", "Unknown property.");
    }
    const [inv] = await tx
      .insert(schema.invitations)
      .values({
        tenantId: tenant.tenantId,
        name: body.name ?? null,
        email: body.email?.toLowerCase() ?? null,
        phoneNumber: phone,
        roleId: await systemRoleId(tx, body.role),
        propertyIds: body.propertyIds ?? null,
        tokenHash: sha256(token),
        invitedBy: tenant.userId,
        expiresAt: new Date(Date.now() + INVITE_TTL_DAYS * 86_400_000),
      })
      .returning();
    return inv!;
  });

  const roleLabel = ROLE_LABELS[body.role].en;
  if (phone)
    await sendSms({
      to: phone,
      text: `You're invited to join Resovia as ${roleLabel}. Open ${inviteUrl}`,
    });
  if (body.email)
    console.info(
      `[email:stub] to=${body.email} subject="Join Resovia as ${roleLabel}" link=${inviteUrl}`,
    );

  c.set("audit", {
    action: "invite.created",
    entity: "invitation",
    entityId: row.id,
    after: { role: body.role, email: row.email, phone: row.phoneNumber },
  });
  return c.json(
    {
      id: row.id,
      name: row.name,
      email: row.email,
      phoneNumber: row.phoneNumber,
      role: body.role,
      expiresAt: row.expiresAt.toISOString(),
      acceptedAt: null,
      inviteUrl,
    },
    201,
  );
});

invites.openapi(list, async (c) => {
  const rows = await c.var.tx((tx) =>
    tx
      .select({ inv: schema.invitations, role: schema.roles.key })
      .from(schema.invitations)
      .innerJoin(schema.roles, eq(schema.roles.id, schema.invitations.roleId))
      .orderBy(desc(schema.invitations.createdAt)),
  );
  return c.json(
    rows.map(({ inv, role }) => ({
      id: inv.id,
      name: inv.name,
      email: inv.email,
      phoneNumber: inv.phoneNumber,
      role,
      expiresAt: inv.expiresAt.toISOString(),
      acceptedAt: inv.acceptedAt?.toISOString() ?? null,
    })),
    200,
  );
});

invites.openapi(show, async (c) => {
  const inv = await findByToken(c.req.valid("param").token);
  if (!inv) throw new ApiError(404, "invite_not_found", "This invite link is not valid.");
  const info = await withTenant({ tenantId: inv.tenantId }, async (tx) => {
    const [t] = await tx.select({ name: schema.tenants.name }).from(schema.tenants);
    const [r] = await tx
      .select({ key: schema.roles.key })
      .from(schema.roles)
      .where(eq(schema.roles.id, inv.roleId));
    return { tenantName: t?.name ?? "", role: r?.key ?? "" };
  });
  const status = inv.acceptedAt ? "accepted" : inv.expiresAt < new Date() ? "expired" : "pending";
  return c.json({ ...info, email: inv.email, phoneNumber: inv.phoneNumber, status }, 200);
});

invites.openapi(accept, async (c) => {
  const user = c.var.user!;
  const inv = await findByToken(c.req.valid("param").token);
  if (!inv) throw new ApiError(404, "invite_not_found", "This invite link is not valid.");
  if (inv.acceptedAt) throw new ApiError(409, "invite_used", "This invite was already accepted.");
  if (inv.expiresAt < new Date())
    throw new ApiError(409, "invite_expired", "This invite has expired.");
  const matches =
    (inv.email && inv.email === user.email.toLowerCase()) ||
    (inv.phoneNumber && inv.phoneNumber === user.phoneNumber);
  if (!matches)
    throw new ApiError(
      403,
      "invite_mismatch",
      "Sign in with the email or phone number this invite was sent to.",
    );

  const role = await withTenant({ tenantId: inv.tenantId, userId: user.id }, async (tx) => {
    const [r] = await tx
      .select({ key: schema.roles.key })
      .from(schema.roles)
      .where(eq(schema.roles.id, inv.roleId));
    const [existing] = await tx
      .select({ id: schema.memberships.id })
      .from(schema.memberships)
      .where(
        and(eq(schema.memberships.tenantId, inv.tenantId), eq(schema.memberships.userId, user.id)),
      );
    if (existing) {
      await tx
        .update(schema.memberships)
        .set({ roleId: inv.roleId, status: "active", updatedAt: sql`now()` })
        .where(eq(schema.memberships.id, existing.id));
    } else {
      const [full] = await tx
        .select({ propertyIds: schema.invitations.propertyIds })
        .from(schema.invitations)
        .where(eq(schema.invitations.id, inv.id));
      await tx
        .insert(schema.memberships)
        .values({
          tenantId: inv.tenantId,
          userId: user.id,
          roleId: inv.roleId,
          propertyIds: full?.propertyIds ?? null,
        });
    }
    await tx
      .update(schema.invitations)
      .set({ acceptedAt: new Date(), acceptedBy: user.id })
      .where(and(eq(schema.invitations.id, inv.id), isNull(schema.invitations.acceptedAt)));
    await tx
      .insert(schema.auditLogs)
      .values({
        tenantId: inv.tenantId,
        actorUserId: user.id,
        action: "invite.accepted",
        entity: "invitation",
        entityId: inv.id,
      });
    return r?.key ?? "";
  });
  return c.json({ tenantId: inv.tenantId, role }, 200);
});
