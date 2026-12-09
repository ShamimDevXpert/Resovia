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
  /** Run the night audit by hand and change its time and report settings. */
  "night_audit:run",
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
  /** Delivery log and templates. */
  "communication:read",
  /** Edit templates and automations, send a one-off message. */
  "communication:write",
  "website:read",
  /** Edit and publish the property website, connect a domain. */
  "website:write",
  "restaurant:read",
  "restaurant:write",
  /** Take payment for an order or post room service to the guest's folio. */
  "restaurant:settle",
  /** Menu, tables, outlets and outlet settings. */
  "restaurant:manage",
  /** Approve voids and discounts above the waiter limit, with a PIN. */
  "restaurant:approve",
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
  /** Record expenses (cash from a drawer or paid by bank) and void them. */
  "expenses:read",
  "expenses:write",
  /** Sell laundry, transport, tours and spa to the folio or for cash. */
  "services:read",
  "services:write",
  /** Meal plans, a booking's plan and the kitchen's daily count. */
  "meals:read",
  "meals:write",
  "staff:read",
  "staff:write",
  /** Approve leave and attendance corrections, switch Easy / Full HR. */
  "staff:approve",
  /** See salaries and export payroll. */
  "staff:payroll",
  "inventory:read",
  "inventory:write",
  "reports:read",
  "settings:read",
  "settings:write",
  /** See the plan, invoices and billing status. */
  "billing:read",
  /** Change plan, pay invoices. */
  "billing:manage",
  "members:invite",
  /** Ask Resovia AI, read the daily brief, see and propose drafts. */
  "ai:use",
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLE_PERMISSIONS: Record<RoleKey, readonly Permission[]> = {
  owner: ["*"],
  manager: PERMISSIONS.filter((p) => p !== "*" && p !== "billing:manage"),
  front_desk: [
    "ai:use",
    "dashboard:read",
    "bookings:read",
    "bookings:write",
    "rooms:read",
    "rates:read",
    "guests:read",
    "guests:write",
    "communication:read",
    "website:read",
    "payments:read",
    "payments:write",
    "cashbox:read",
    "cashbox:write",
    "cashbox:close",
    "housekeeping:read",
    "services:read",
    "services:write",
    "meals:read",
    "meals:write",
  ],
  housekeeping: [
    "housekeeping:read",
    "housekeeping:write",
    "rooms:read",
    "inventory:read",
    "ai:use",
  ],
  maintenance: ["housekeeping:read", "housekeeping:write", "rooms:read", "inventory:read"],
  restaurant_manager: [
    "ai:use",
    "dashboard:read",
    "restaurant:read",
    "restaurant:write",
    "restaurant:settle",
    "restaurant:manage",
    "restaurant:approve",
    "kitchen:write",
    "cashbox:read",
    "cashbox:write",
    "cashbox:close",
    "cashbox:approve",
    "inventory:read",
    "inventory:write",
    "reports:read",
    "staff:read",
    "meals:read",
    "expenses:read",
  ],
  waiter: ["restaurant:read", "restaurant:write", "restaurant:settle"],
  kitchen: ["restaurant:read", "kitchen:write", "meals:read", "inventory:read"],
  cashier: [
    "payments:read",
    "payments:write",
    "cashbox:read",
    "cashbox:write",
    "cashbox:close",
    "restaurant:read",
    "restaurant:settle",
    "expenses:read",
    "expenses:write",
    "services:read",
  ],
  accountant: [
    "ai:use",
    "dashboard:read",
    "payments:read",
    "cashbox:read",
    "rates:read",
    "finance:read",
    "finance:write",
    "expenses:read",
    "expenses:write",
    "inventory:read",
    "services:read",
    "reports:read",
    "staff:read",
    "staff:payroll",
    "billing:read",
  ],
  hr: ["staff:read", "staff:write", "staff:approve", "staff:payroll", "members:invite"],
};

export function roleHasPermission(role: RoleKey, permission: Permission): boolean {
  const perms = ROLE_PERMISSIONS[role];
  return perms.includes("*") || perms.includes(permission);
}

export function isRoleKey(value: string): value is RoleKey {
  return (ROLE_KEYS as readonly string[]).includes(value);
}
