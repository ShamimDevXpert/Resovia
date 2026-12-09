import type { Feature } from "./entitlements";

export type Label = { en: string; bn: string };
export type ModuleTab = { slug: string; label: Label };

export type ModuleGroupId = "daily" | "property" | "money" | "restaurant" | "online" | "platform";

export type ModuleDef = {
  id: string;
  group: ModuleGroupId;
  label: Label;
  description: string;
  /** Route under the app, e.g. `/bookings`. */
  href: string;
  /** lucide-react icon name. */
  icon: string;
  /** Feature that gates the module. `null` = never plan-gated. */
  feature: Feature | null;
  tabs: ModuleTab[];
  /** Only platform super-admins see it. */
  platformOnly?: boolean;
  /** Hotel modules: hidden (not shown locked) for restaurant-only tenants. */
  hotelOnly?: boolean;
  /** Children shown under the parent when the sidebar is in expandable mode. */
  children?: ModuleDef[];
};

export const MODULE_GROUPS: { id: ModuleGroupId; label: Label }[] = [
  { id: "daily", label: { en: "Daily operations", bn: "দৈনিক কাজ" } },
  { id: "property", label: { en: "Property & team", bn: "প্রপার্টি ও টিম" } },
  { id: "money", label: { en: "Money & pricing", bn: "টাকা ও মূল্য" } },
  { id: "restaurant", label: { en: "Restaurant & bar", bn: "রেস্টুরেন্ট ও বার" } },
  { id: "online", label: { en: "Reports & online", bn: "রিপোর্ট ও অনলাইন" } },
  { id: "platform", label: { en: "Platform", bn: "প্ল্যাটফর্ম" } },
];

const t = (slug: string, en: string, bn: string): ModuleTab => ({ slug, label: { en, bn } });

const RESTAURANT_TABS: ModuleTab[] = [
  t("overview", "Overview", "সারসংক্ষেপ"),
  t("pos", "POS", "পস"),
  t("orders", "Orders", "অর্ডার"),
  t("kitchen", "Kitchen", "কিচেন"),
  t("menu", "Menu", "মেনু"),
  t("tables", "Tables & QR", "টেবিল ও QR"),
  t("reports", "Reports", "রিপোর্ট"),
  t("cashbox", "Cashbox", "ক্যাশবক্স"),
  t("settings", "Settings", "সেটিংস"),
];

export const MODULES: ModuleDef[] = [
  // Daily operations
  {
    id: "dashboard",
    group: "daily",
    href: "/dashboard",
    icon: "LayoutDashboard",
    feature: "dashboard",
    label: { en: "Dashboard", bn: "ড্যাশবোর্ড" },
    description:
      "Today at a glance: priorities, arrivals, departures, in-house, occupancy, revenue and the restaurant.",
    tabs: [t("today", "Today", "আজ"), t("week", "This week", "এই সপ্তাহ")],
  },
  {
    id: "bookings",
    hotelOnly: true,
    group: "daily",
    href: "/bookings",
    icon: "CalendarDays",
    feature: "bookings",
    label: { en: "Bookings", bn: "বুকিং" },
    description: "Every booking from every source, as a table, a calendar or a room board.",
    tabs: [
      t("table", "Table", "টেবিল"),
      t("calendar", "Calendar", "ক্যালেন্ডার"),
      t("board", "Room board", "রুম বোর্ড"),
    ],
  },
  {
    id: "rooms",
    hotelOnly: true,
    group: "daily",
    href: "/rooms",
    icon: "BedDouble",
    feature: "rooms",
    label: { en: "Rooms & Accommodation", bn: "রুম ও থাকার ব্যবস্থা" },
    description: "Room types, individual rooms, floors, amenities and status.",
    tabs: [
      t("rooms", "Rooms", "রুম"),
      t("types", "Room types", "রুমের ধরন"),
      t("out-of-order", "Out of order", "আউট অফ অর্ডার"),
    ],
  },
  {
    id: "housekeeping",
    hotelOnly: true,
    group: "daily",
    href: "/housekeeping",
    icon: "Sparkles",
    feature: "housekeeping",
    label: { en: "Housekeeping", bn: "হাউসকিপিং" },
    description: "Cleaning tasks, maintenance and room checklists. Checkout creates a task.",
    tabs: [
      t("tasks", "Tasks", "কাজ"),
      t("maintenance", "Maintenance", "রক্ষণাবেক্ষণ"),
      t("checklists", "Checklists", "চেকলিস্ট"),
    ],
  },
  {
    id: "guests",
    hotelOnly: true,
    group: "daily",
    href: "/guests",
    icon: "MessagesSquare",
    feature: "guests",
    label: { en: "Guests & Chat", bn: "অতিথি ও চ্যাট" },
    description: "Guest profiles with stay history, live chat per booking, and reviews.",
    tabs: [
      t("guests", "Guests", "অতিথি"),
      t("chat", "Chat", "চ্যাট"),
      t("reviews", "Reviews", "রিভিউ"),
    ],
  },
  {
    id: "meals",
    hotelOnly: true,
    group: "daily",
    href: "/meals",
    icon: "UtensilsCrossed",
    feature: "meals",
    label: { en: "Meals", bn: "খাবার" },
    description:
      "Meal plans on bookings (charged to the folio or included in the rate) and the kitchen's daily meal count.",
    tabs: [t("today", "Kitchen count", "কিচেন হিসাব"), t("plans", "Meal plans", "মিল প্ল্যান")],
  },
  // Property & team
  {
    id: "staff",
    group: "property",
    href: "/staff",
    icon: "Users",
    feature: "staff",
    label: { en: "Team & HR", bn: "টিম ও এইচআর" },
    description:
      "People, departments and roles, daily attendance with corrections; Full HR adds shifts, a weekly schedule, leave approvals and payroll export.",
    tabs: [
      t("overview", "Overview", "সারসংক্ষেপ"),
      t("people", "People", "লোকজন"),
      t("attendance", "Attendance", "হাজিরা"),
      t("schedule", "Schedule", "সময়সূচি"),
      t("leave", "Leave", "ছুটি"),
      t("payroll", "Payroll export", "বেতন এক্সপোর্ট"),
      t("departments", "Departments", "বিভাগ"),
      t("roles", "Roles", "রোল"),
    ],
  },
  {
    id: "inventory",
    group: "property",
    href: "/inventory",
    icon: "Boxes",
    feature: "inventory",
    label: { en: "Inventory", bn: "ইনভেন্টরি" },
    description:
      "Stock items, suppliers, purchase orders, issues to the kitchen and housekeeping, and low-stock alerts.",
    tabs: [
      t("items", "Items", "আইটেম"),
      t("movements", "Movements", "চলাচল"),
      t("purchases", "Purchase orders", "ক্রয় আদেশ"),
      t("suppliers", "Suppliers", "সরবরাহকারী"),
    ],
  },
  {
    id: "services",
    hotelOnly: true,
    group: "property",
    href: "/services",
    icon: "ConciergeBell",
    feature: "services",
    label: { en: "Other Services", bn: "অন্যান্য সেবা" },
    description:
      "Extra services you sell (laundry, transport, tours, spa), posted to the guest's folio or paid in cash.",
    tabs: [t("orders", "Sales", "বিক্রি"), t("services", "Price list", "মূল্য তালিকা")],
  },
  // Money & pricing
  {
    id: "rates",
    group: "money",
    href: "/rates",
    icon: "BadgePercent",
    feature: "rates",
    label: { en: "Discounts & Rates", bn: "ছাড় ও রেট" },
    description: "Rate plans, seasonal prices, closed dates, discounts and promo codes.",
    tabs: [
      t("calendar", "Rate calendar", "রেট ক্যালেন্ডার"),
      t("rules", "Seasons & weekends", "সিজন ও সাপ্তাহিক ছুটি"),
      t("discounts", "Discounts", "ছাড়"),
      t("promo", "Promo codes", "প্রোমো কোড"),
    ],
  },
  {
    id: "payments",
    group: "money",
    href: "/payments",
    icon: "CreditCard",
    feature: "payments",
    label: { en: "Payments", bn: "পেমেন্ট" },
    description: "Every payment guests made, full or partial, by method.",
    tabs: [
      t("all", "All payments", "সব পেমেন্ট"),
      t("due", "Due", "বাকি"),
      t("refunds", "Refunds", "ফেরত"),
    ],
  },
  {
    id: "cashbox",
    group: "money",
    href: "/cashbox",
    icon: "Wallet",
    feature: "cashbox",
    label: { en: "Cashbox", bn: "ক্যাশবক্স" },
    description: "Open with a float, cash in and out, close the day with counted cash.",
    tabs: [
      t("today", "Today", "আজ"),
      t("movements", "Movements", "লেনদেন"),
      t("closed", "Closed days", "বন্ধ দিন"),
    ],
  },
  {
    id: "finance",
    group: "money",
    href: "/finance",
    icon: "Landmark",
    feature: "finance",
    label: { en: "Finance", bn: "ফাইন্যান্স" },
    description:
      "Profit and loss by month: income by source, expenses by category, VAT and service charge collected.",
    tabs: [t("pnl", "Profit & loss", "লাভ-ক্ষতি")],
  },
  {
    id: "expenses",
    group: "money",
    href: "/expenses",
    icon: "Receipt",
    feature: "expenses",
    label: { en: "Expenses", bn: "খরচ" },
    description: "Expenses with a receipt photo and a category, paid from a cashbox or the bank.",
    tabs: [t("expenses", "Expenses", "খরচ"), t("categories", "Categories", "ক্যাটাগরি")],
  },
  {
    id: "billing",
    group: "money",
    href: "/billing",
    icon: "FileText",
    feature: "billing",
    label: { en: "Billing & Subscription", bn: "বিলিং ও সাবস্ক্রিপশন" },
    description: "Your Resovia plan, rooms billed, invoices and payment method.",
    tabs: [t("plan", "Plan", "প্ল্যান"), t("invoices", "Invoices", "ইনভয়েস")],
  },
  // Restaurant & bar
  {
    id: "restaurant",
    group: "restaurant",
    href: "/restaurant",
    icon: "ChefHat",
    feature: "restaurant",
    label: { en: "Restaurant & Bar", bn: "রেস্টুরেন্ট ও বার" },
    description: "Dine-in, room service and takeaway, with kitchen display and QR ordering.",
    tabs: RESTAURANT_TABS,
  },
  // Reports & online
  {
    id: "reports",
    group: "online",
    href: "/reports",
    icon: "BarChart3",
    feature: "reports",
    label: { en: "Reports", bn: "রিপোর্ট" },
    description:
      "Occupancy, ADR, RevPAR, revenue, payments, cashbox and restaurant reports with CSV and PDF export, plus the night audit.",
    tabs: [
      t("occupancy", "Occupancy", "অকুপেন্সি"),
      t("revenue", "Revenue", "আয়"),
      t("payments", "Payments", "পেমেন্ট"),
      t("cashbox", "Cashbox", "ক্যাশবক্স"),
      t("restaurant", "Restaurant items", "রেস্টুরেন্ট আইটেম"),
      t("night-audit", "Night audit", "নাইট অডিট"),
    ],
  },
  {
    id: "communication",
    group: "online",
    href: "/communication",
    icon: "Send",
    feature: "communication",
    label: { en: "Communication Center", bn: "যোগাযোগ কেন্দ্র" },
    description:
      "Automatic SMS, WhatsApp and email to guests at each step of the stay, editable templates in English and Bangla, and a delivery log.",
    tabs: [
      t("messages", "Delivery log", "ডেলিভারি লগ"),
      t("templates", "Templates", "টেমপ্লেট"),
      t("automations", "Automations", "অটোমেশন"),
    ],
  },
  {
    id: "website",
    hotelOnly: true,
    group: "online",
    href: "/website",
    icon: "Globe",
    feature: "website",
    label: { en: "Website Management", bn: "ওয়েবসাইট" },
    description:
      "Your hotel website with a booking engine that respects availability and closed dates, on a resovia.app subdomain or your own domain.",
    tabs: [
      t("site", "Design", "ডিজাইন"),
      t("sections", "Homepage", "হোমপেজ"),
      t("rooms", "Rooms & offers", "রুম ও অফার"),
      t("domain", "Domain", "ডোমেইন"),
      t("marketplace", "Marketplace", "মার্কেটপ্লেস"),
    ],
  },
  // Platform
  {
    id: "ai",
    group: "platform",
    href: "/ai",
    icon: "Bot",
    feature: "ai",
    label: { en: "Resovia AI", bn: "রেসোভিয়া এআই" },
    description:
      "Ask your hotel in Bangla, Banglish or English. Daily brief and drafts you approve.",
    tabs: [
      t("ask", "Ask", "জিজ্ঞাসা"),
      t("brief", "Daily brief", "দৈনিক ব্রিফ"),
      t("drafts", "Drafts", "ড্রাফট"),
    ],
  },
  {
    id: "settings",
    group: "platform",
    href: "/settings",
    icon: "Settings",
    feature: "settings",
    label: { en: "Settings", bn: "সেটিংস" },
    description: "Property profile, taxes, users and roles, policies.",
    tabs: [
      t("property", "Property", "প্রপার্টি"),
      t("team", "Team & roles", "টিম ও রোল"),
      t("taxes", "Taxes", "কর"),
      t("policies", "Policies", "নীতিমালা"),
    ],
  },
  {
    id: "help",
    group: "platform",
    href: "/help",
    icon: "LifeBuoy",
    feature: "help",
    label: { en: "Help & Docs", bn: "সহায়তা ও ডক" },
    description: "Guides for every module, also available to AI assistants at /llms.txt.",
    tabs: [t("docs", "Docs", "ডক"), t("contact", "Contact support", "সাপোর্ট")],
  },
  {
    id: "admin",
    group: "platform",
    href: "/admin",
    icon: "ShieldCheck",
    feature: null,
    platformOnly: true,
    label: { en: "Platform Admin", bn: "প্ল্যাটফর্ম অ্যাডমিন" },
    description:
      "Super-admin: MRR, businesses and their plans, prices, support view and audit log.",
    tabs: [
      t("overview", "MRR", "আয়"),
      t("tenants", "Businesses", "ব্যবসা"),
      t("plans", "Plans & prices", "প্ল্যান ও দাম"),
      t("audit", "Audit log", "অডিট লগ"),
    ],
  },
];

export function findModule(id: string): ModuleDef | undefined {
  return MODULES.find((m) => m.id === id);
}

export function findModuleByPath(pathname: string): ModuleDef | undefined {
  return MODULES.find((m) => pathname === m.href || pathname.startsWith(`${m.href}/`));
}

/**
 * A restaurant-only tenant (a plan without the hotel modules, i.e. without
 * Bookings) does not see hotel modules at all, not even as locked upsells.
 */
export const isRestaurantOnly = (features: ReadonlySet<string> | readonly string[]): boolean => {
  const has = (f: string) =>
    Array.isArray(features) ? features.includes(f) : (features as ReadonlySet<string>).has(f);
  return has("restaurant") && !has("bookings");
};

/** Whether the sidebar lists a module for these features. */
export const showsModule = (
  m: Pick<ModuleDef, "hotelOnly">,
  features: ReadonlySet<string> | readonly string[],
): boolean => !(m.hotelOnly && isRestaurantOnly(features));
