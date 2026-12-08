/**
 * Demo data shared by seeds. Room types are inserted by the Rooms & Rates
 * migration's seed (0003+), not by Phase 0, which owns no room tables.
 * Prices are paisa per night.
 */
export const DEMO_TENANT = {
  name: "Azure Bay Grand Resort",
  slug: "azure-bay",
  plan: "ultra",
  property: {
    type: "resort",
    name: "Azure Bay Grand Resort",
    slug: "azure-bay",
    city: "Cox's Bazar",
    address: "Marine Drive, Kolatoli, Cox's Bazar",
    phone: "+8801700000000",
    subdomain: "azure-bay",
  },
  outlets: [{ name: "Ocean Table", kind: "restaurant" }],
} as const;

export const DEMO_ROOM_TYPES = [
  {
    code: "DGV",
    name: "Deluxe Garden View",
    count: 8,
    floor: 1,
    firstRoom: 101,
    maxGuests: 2,
    baseRatePaisa: 1_200_000,
  },
  {
    code: "POV",
    name: "Premier Ocean View",
    count: 6,
    floor: 2,
    firstRoom: 201,
    maxGuests: 3,
    baseRatePaisa: 1_800_000,
  },
  {
    code: "FRS",
    name: "Family Resort Suite",
    count: 4,
    floor: 4,
    firstRoom: 401,
    maxGuests: 5,
    baseRatePaisa: 2_800_000,
  },
] as const;

/** One demo staff user per role. Password for all demo users: see seed/index.ts. */
export const DEMO_STAFF = [
  { role: "owner", name: "Rafiq Chowdhury", email: "owner@azurebay.test", phone: "+8801711000001" },
  {
    role: "manager",
    name: "Nusrat Karim",
    email: "manager@azurebay.test",
    phone: "+8801711000002",
  },
  {
    role: "front_desk",
    name: "Rahim Uddin",
    email: "frontdesk@azurebay.test",
    phone: "+8801711000003",
  },
  {
    role: "housekeeping",
    name: "Mitu Islam",
    email: "housekeeping@azurebay.test",
    phone: "+8801711000004",
  },
  {
    role: "maintenance",
    name: "Habib Rahman",
    email: "maintenance@azurebay.test",
    phone: "+8801711000005",
  },
  {
    role: "restaurant_manager",
    name: "Shirin Akter",
    email: "restaurant@azurebay.test",
    phone: "+8801711000006",
  },
  { role: "waiter", name: "Farhan Ali", email: "waiter@azurebay.test", phone: "+8801711000007" },
  {
    role: "kitchen",
    name: "Kamal Hossain",
    email: "kitchen@azurebay.test",
    phone: "+8801711000008",
  },
  { role: "cashier", name: "Sadia Noor", email: "cashier@azurebay.test", phone: "+8801711000009" },
  {
    role: "accountant",
    name: "Ayesha Rahman",
    email: "accounts@azurebay.test",
    phone: "+8801711000010",
  },
  { role: "hr", name: "Imran Hasan", email: "hr@azurebay.test", phone: "+8801711000011" },
] as const;
