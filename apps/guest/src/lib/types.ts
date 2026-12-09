/** Shapes of the /api/v1 marketplace and guest answers the app reads. */

export type Localized = { en: string; bn: string };

export type Account = {
  userId: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  locale: "en" | "bn";
};

export type SearchItem = {
  slug: string;
  name: string;
  type: string;
  city: string | null;
  area: string | null;
  rating: number | null;
  reviewCount: number;
  cover: string | null;
  tagline: Localized;
  amenities: string[];
  fromPrice: number | null;
  stayPrice: number | null;
  available: boolean;
  nights: number | null;
};

export type SearchSort = "recommended" | "price_low" | "price_high" | "rating";

export type SearchResponse = {
  q: string;
  stay: { checkIn: string; checkOut: string; adults: number; children: number } | null;
  sort: SearchSort;
  page: number;
  pageSize: number;
  total: number;
  items: SearchItem[];
  destinations: { key: string; en: string; bn: string; count: number }[];
};

export type Room = {
  id: string;
  name: string;
  description: Localized;
  imageUrls: string[];
  amenities: string[];
  maxAdults: number;
  maxChildren: number;
  maxOccupancy: number;
  bedType: string | null;
  sizeSqm: number | null;
  fromPrice: number | null;
};

export type RoomOffer = Room & {
  available: boolean;
  reason: "closed" | "min_stay" | "sold_out" | null;
  free: number;
  minStay: number;
  nightlyRates: number[];
  subtotal: number;
  fitsParty: boolean;
  roomsNeeded: number;
};

export type PropertyResponse = {
  slug: string;
  today: string;
  bookingEnabled: boolean;
  property: {
    name: string;
    type: string;
    address: string | null;
    city: string | null;
    area: string | null;
    phone: string | null;
    checkInTime: string;
    checkOutTime: string;
    vatBps: number;
    serviceChargeBps: number;
    roundingUnit: number;
  };
  content: {
    tagline: Localized;
    heroImageUrl: string | null;
    gallery: string[];
    amenities: string[];
  };
  rooms: Room[];
  reviews: {
    summary: { average: number | null; count: number } | null;
    items: {
      id: string;
      author: string;
      rating: number;
      comment: string | null;
      reply: string | null;
      submittedAt: string;
    }[];
  };
  payment: { allowPartial: boolean; depositBps: number };
  availability: { checkIn: string; checkOut: string; nights: number; rooms: RoomOffer[] } | null;
};

export type TripState =
  | "awaiting_payment"
  | "confirmed"
  | "expired"
  | "cancelled"
  | "checked_in"
  | "completed"
  | "no_show";

export type Trip = {
  bookingId: string;
  code: string;
  property: { name: string; city: string | null; slug: string | null; cover: string | null };
  checkIn: string;
  checkOut: string;
  adults: number;
  children: number;
  state: TripState;
  paymentChoice: "full" | "partial";
  stayTotal: number;
  dueNow: number;
  paid: number;
  balance: number;
  holdExpiresAt: string | null;
  payable: boolean;
  createdAt: string;
};

export type TripDetail = Trip & {
  today: string;
  rooms: { name: string; adults: number; children: number }[];
  property: Trip["property"] & {
    phone: string | null;
    email: string | null;
    address: string | null;
    checkInTime: string;
    checkOutTime: string;
  };
  stayToken: string;
  chatOpen: boolean;
  messageCount: number;
  reviewToken: string | null;
  reviewed: boolean;
  payments: { tranId: string; amount: number; status: string; method: string; createdAt: string }[];
};

export type BookingCreated = {
  bookingId: string;
  code: string;
  stayTotal: number;
  dueNow: number;
  holdExpiresAt: string;
  payment: { redirectUrl: string; tranId: string; amount: number; gateway: string } | null;
};

export type ChatLine = {
  id: number;
  sender: "guest" | "staff";
  authorName?: string | null;
  body: string;
  createdAt: string;
};

export type StayView = {
  property: { name: string; phone: string | null };
  booking: { code: string; status: string; checkIn: string; checkOut: string };
  guestFirstName: string;
  chatOpen: boolean;
  messages: ChatLine[];
};

export type ReviewForm = {
  propertyName: string;
  guestFirstName: string;
  checkIn: string;
  checkOut: string;
  submitted: boolean;
  rating: number | null;
  comment: string | null;
  open: boolean;
};
