import type { PublicRoom, SearchResult } from "@/components/comms/types";

export type Localized = { en: string; bn: string };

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
    email: string | null;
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
    sections: { kind: string; title: Localized; text: Localized }[];
    mapUrl: string | null;
  };
  rooms: PublicRoom[];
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
  availability: SearchResult | null;
};

export type TripState =
  | "awaiting_payment"
  | "confirmed"
  | "expired"
  | "cancelled"
  | "checked_in"
  | "completed"
  | "no_show";

export type TripCard = {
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

export type TripDetail = TripCard & {
  today: string;
  rooms: { name: string; adults: number; children: number }[];
  property: TripCard["property"] & {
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
