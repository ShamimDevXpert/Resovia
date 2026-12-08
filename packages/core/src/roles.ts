export const ROLE_KEYS = [
  "owner",
  "manager",
  "front_desk",
  "housekeeping",
  "maintenance",
  "restaurant_manager",
  "waiter",
  "kitchen",
  "cashier",
  "accountant",
  "hr",
] as const;
export type RoleKey = (typeof ROLE_KEYS)[number];

export const ROLE_LABELS: Record<RoleKey, { en: string; bn: string }> = {
  owner: { en: "Owner", bn: "মালিক" },
  manager: { en: "Manager", bn: "ম্যানেজার" },
  front_desk: { en: "Front Desk", bn: "ফ্রন্ট ডেস্ক" },
  housekeeping: { en: "Housekeeping", bn: "হাউসকিপিং" },
  maintenance: { en: "Maintenance", bn: "রক্ষণাবেক্ষণ" },
  restaurant_manager: { en: "Restaurant Manager", bn: "রেস্টুরেন্ট ম্যানেজার" },
  waiter: { en: "Waiter", bn: "ওয়েটার" },
  kitchen: { en: "Kitchen", bn: "কিচেন" },
  cashier: { en: "Cashier", bn: "ক্যাশিয়ার" },
  accountant: { en: "Accountant", bn: "হিসাবরক্ষক" },
  hr: { en: "HR", bn: "এইচআর" },
};

/** Permission strings are `<area>:<action>`. `*` grants everything. */
export const PERMISSIONS = [
  "*",
  "dashboard:read",
  "bookings:read",
  "bookings:write",
  /** Manager overrides at the desk: dirty room at check-in, waive fees, reverse folio lines. */
  "bookings:override",
  "rooms:read",
  "rooms:write",
  "rates:read",
  "rates:write",
  "housekeeping:read",
  "housekeeping:write",
  "housekeeping:inspect",
  "guests:read",
  "guests:write",
  "restaurant:read",
  "restaurant:write",
  "kitchen:write",
  "payments:read",
  "payments:write",
  "payments:refund",
  "cashbox:read",
  "cashbox:write",
  "cashbox:close",
  "cashbox:approve",
  "finance:read",
  "finance:write",
  "staff:read",
  "staff:write",
  "inventory:read",
  "inventory:write",
  "reports:read",
  "settings:read",
  "settings:write",
  "billing:manage",
  "members:invite",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<RoleKey, readonly Permission[]> = {
  owner: ["*"],
  manager: PERMISSIONS.filter((p) => p !== "*" && p !== "billing:manage"),
  front_desk: [
    "dashboard:read",
    "bookings:read",
    "bookings:write",
    "rooms:read",
    "rates:read",
    "guests:read",
    "guests:write",
    "payments:read",
    "payments:write",
    "cashbox:read",
    "cashbox:write",
    "cashbox:close",
    "housekeeping:read",
  ],
  housekeeping: ["housekeeping:read", "housekeeping:write", "rooms:read"],
  maintenance: ["housekeeping:read", "housekeeping:write", "rooms:read", "inventory:read"],
  restaurant_manager: [
    "dashboard:read",
    "restaurant:read",
    "restaurant:write",
    "kitchen:write",
    "cashbox:read",
    "cashbox:write",
    "cashbox:close",
    "cashbox:approve",
    "inventory:read",
    "inventory:write",
    "reports:read",
    "staff:read",
  ],
  waiter: ["restaurant:read", "restaurant:write"],
  kitchen: ["restaurant:read", "kitchen:write"],
  cashier: [
    "payments:read",
    "payments:write",
    "cashbox:read",
    "cashbox:write",
    "cashbox:close",
    "restaurant:read",
  ],
  accountant: [
    "dashboard:read",
    "payments:read",
    "cashbox:read",
    "rates:read",
    "finance:read",
    "finance:write",
    "reports:read",
  ],
  hr: ["staff:read", "staff:write", "members:invite"],
};

export function roleHasPermission(role: RoleKey, permission: Permission): boolean {
  const perms = ROLE_PERMISSIONS[role];
  return perms.includes("*") || perms.includes(permission);
}

export function isRoleKey(value: string): value is RoleKey {
  return (ROLE_KEYS as readonly string[]).includes(value);
}
