import type { SiteContent } from "@resovia/core/website";

export type GuestRow = {
  id: string;
  fullName: string;
  phone: string | null;
  email: string | null;
  nationality: string | null;
  isVip: boolean;
  stays: number;
  nights: number;
  spent: number;
  lastStay: string | null;
  upcoming: string | null;
  inHouse: boolean;
  rating: number | null;
};
export type GuestList = {
  totals: { guests: number; vip: number; returning: number };
  items: GuestRow[];
};

export type DeliveryRow = {
  id: string;
  kind: string;
  channel: "sms" | "whatsapp" | "email";
  locale: "en" | "bn";
  to: string | null;
  subject: string | null;
  body: string;
  status: "queued" | "sent" | "failed" | "skipped";
  provider?: string | null;
  error: string | null;
  createdAt: string;
  sentAt: string | null;
  guestId?: string | null;
  guestName?: string | null;
  bookingId?: string | null;
  bookingCode?: string | null;
};

export type GuestProfileData = {
  guest: {
    id: string;
    fullName: string;
    phone: string | null;
    email: string | null;
    nationality: string | null;
    dateOfBirth: string | null;
    address: string | null;
    isVip: boolean;
    language: "en" | "bn" | null;
    notes: string | null;
    createdAt: string;
  };
  stats: { stays: number; nights: number; spent: number; cancelled: number; documents: number };
  stays: {
    id: string;
    code: string;
    status: string;
    source: string;
    checkIn: string;
    checkOut: string;
    total: number;
    rooms: string[];
  }[];
  reviews: {
    id: string;
    bookingId: string;
    rating: number;
    comment: string | null;
    reply: string | null;
    isPublished: boolean;
    submittedAt: string;
  }[];
  messages: DeliveryRow[];
};

export type InboxItem = {
  bookingId: string;
  code: string;
  status: string;
  checkIn: string;
  checkOut: string;
  guestId: string;
  guestName: string;
  guestPhone: string | null;
  isVip: boolean;
  unread: number;
  lastAt: string | null;
  lastBody: string | null;
  lastSender: "guest" | "staff" | null;
};
export type Inbox = { today: string; items: InboxItem[]; unreadTotal: number };

export type ChatLine = {
  id: number;
  sender: "guest" | "staff";
  authorName?: string | null;
  body: string;
  createdAt: string;
  readByGuestAt?: string | null;
};
export type ChatThreadData = {
  booking: { id: string; code: string; status: string; checkIn: string; checkOut: string };
  guest: {
    id: string;
    fullName: string;
    phone: string | null;
    email: string | null;
    isVip: boolean;
  };
  portalToken: string;
  portalUrl: string;
  messages: ChatLine[];
};

export type ReviewRow = {
  id: string;
  bookingId: string;
  bookingCode: string;
  guestId: string;
  guestName: string;
  checkOut: string;
  rating: number;
  comment: string | null;
  submittedAt: string;
  reply: string | null;
  repliedAt: string | null;
  isPublished: boolean;
};
export type ReviewSummary = {
  count: number;
  average: number | null;
  histogram: [number, number, number, number, number];
};
export type ReviewsData = { summary: ReviewSummary; awaiting: number; items: ReviewRow[] };

export type Automation = {
  event: "booking_confirmed" | "pre_arrival" | "check_out_thank_you" | "review_request";
  enabled: boolean;
  channels: ("sms" | "whatsapp" | "email")[];
  offset: number;
  sendTime: string;
  enabledAt: string | null;
  limits: { min: number; max: number };
};
export type Provider = {
  channel: "sms" | "whatsapp" | "email";
  driver: string;
  live: boolean;
  envVar: string;
};
export type CommsOverview = {
  providers: Provider[];
  automations: Automation[];
  defaultLocale: "en" | "bn";
  last30Days: Partial<Record<"queued" | "sent" | "failed" | "skipped", number>>;
};
export type TemplateRow = {
  event: Automation["event"];
  channel: "sms" | "whatsapp" | "email";
  locale: "en" | "bn";
  subject: string | null;
  body: string;
  custom: boolean;
  updatedAt: string | null;
};

export type SiteInfo = {
  id: string;
  version: number;
  subdomain: string;
  subdomainUrl: string;
  customDomain: string | null;
  domainVerified: boolean;
  domainVerifiedAt: string | null;
  domainCheckedAt: string | null;
  verification: { name: string; value: string } | null;
  url: string;
  isLive: boolean;
  publishedAt: string | null;
  hasUnpublishedChanges: boolean;
  updatedAt: string;
};
export type WebsiteAdmin = {
  site: SiteInfo;
  draft: SiteContent;
  property: {
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    city: string | null;
  };
  roomTypes: {
    id: string;
    name: string;
    description: string | null;
    baseRate: number;
    maxOccupancy: number;
    amenities: string[];
  }[];
  promoCodes: string[];
  rootDomain: string;
  cnameTarget: string;
  customDomainInPlan: boolean;
  customDomainPlan: string;
  bookingEngine: boolean;
};

export type PublicRoom = {
  id: string;
  name: string;
  description: { en: string; bn: string };
  imageUrls: string[];
  amenities: string[];
  maxAdults: number;
  maxChildren: number;
  maxOccupancy: number;
  bedType: string | null;
  sizeSqm: number | null;
  fromPrice: number | null;
};
export type PublicSiteData = {
  today: string;
  content: SiteContent;
  property: {
    name: string;
    type: string;
    address: string | null;
    city: string | null;
    phone: string | null;
    email: string | null;
    checkInTime: string;
    checkOutTime: string;
    vatBps: number;
    serviceChargeBps: number;
  };
  rooms: PublicRoom[];
  reviews: {
    summary: ReviewSummary | null;
    items: {
      id: string;
      author: string;
      rating: number;
      comment: string | null;
      reply: string | null;
      submittedAt: string;
    }[];
  };
  isLive: boolean;
  bookingEnabled?: boolean;
};
export type SearchResult = {
  checkIn: string;
  checkOut: string;
  nights: number;
  rooms: (PublicRoom & {
    available: boolean;
    reason: "closed" | "min_stay" | "sold_out" | null;
    free: number;
    minStay: number;
    closedNights: string[];
    nightlyRates: number[];
    subtotal: number;
    fitsParty: boolean;
    roomsNeeded: number;
  })[];
};
export type StayView = {
  property: {
    name: string;
    phone: string | null;
    email: string | null;
    address: string | null;
    checkInTime: string;
    checkOutTime: string;
  };
  booking: {
    code: string;
    status: string;
    checkIn: string;
    checkOut: string;
    adults: number;
    children: number;
    total: number;
    rooms: string[];
  };
  guestFirstName: string;
  chatOpen: boolean;
  messages: ChatLine[];
  reviewToken: string | null;
  reviewUrl: string | null;
};
