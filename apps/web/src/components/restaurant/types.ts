import type {
  KdsStatus,
  ModifierPick,
  OrderSource,
  OrderStatus,
  OrderType,
  SettleMethod,
  Station,
  TableState,
} from "@resovia/core/restaurant";

export type Outlet = {
  id: string;
  name: string;
  kind: "restaurant" | "bar" | "cafe" | "room_service";
  isActive: boolean;
  serviceChargeBps: number | null;
  vatBps: number | null;
  effective: { serviceChargeBps: number; vatBps: number };
  waiterDiscountLimitBps: number;
  qrOrdering: boolean;
  kdsSound: boolean;
  version: number;
};

export type Person = { id: string; name: string };

export type OrderItem = {
  id: string;
  menuItemId: string | null;
  name: string;
  nameBn: string | null;
  station: Station;
  quantity: number;
  unitPricePaisa: number;
  modifiers: ModifierPick[];
  lineTotalPaisa: number;
  note: string | null;
  kdsStatus: KdsStatus;
  awaitingApproval: boolean;
  sentAt: string | null;
  readyAt: string | null;
  servedAt: string | null;
  voidReason: string | null;
  version: number;
};

export type Order = {
  id: string;
  code: string;
  outletId: string;
  type: OrderType;
  source: OrderSource;
  status: OrderStatus;
  state: Exclude<TableState, "free" | "closed"> | null;
  readyCount: number;
  pendingCount: number;
  table: { id: string; name: string } | null;
  room: { id: string; number: string } | null;
  bookingId: string | null;
  guestName: string | null;
  covers: number | null;
  note: string | null;
  serviceChargeBps: number;
  vatBps: number;
  subtotalPaisa: number;
  discountPaisa: number;
  discountBps: number | null;
  discountReason: string | null;
  serviceChargePaisa: number;
  vatPaisa: number;
  totalPaisa: number;
  roundingPaisa: number;
  settleMethod: SettleMethod | null;
  paidPaisa: number | null;
  openedAt: string;
  openedBy: Person | null;
  minutesOpen: number;
  settledAt: string | null;
  settledBy: Person | null;
  voidReason: string | null;
  voidedAt: string | null;
  version: number;
  items: OrderItem[];
};

export type MenuModifier = {
  id: string;
  name: string;
  nameBn: string | null;
  priceDeltaPaisa: number;
};
export type MenuItem = {
  id: string;
  categoryId: string;
  name: string;
  nameBn: string | null;
  description: string | null;
  pricePaisa: number;
  station: Station;
  isAvailable: boolean;
  isActive: boolean;
  sort: number;
  version: number;
  modifiers: MenuModifier[];
};
export type MenuCategory = {
  id: string;
  name: string;
  nameBn: string | null;
  sort: number;
  isActive: boolean;
  items: MenuItem[];
};

export type InHouse = {
  bookingId: string;
  bookingCode: string;
  roomId: string;
  roomNumber: string;
  guestName: string;
};

export type PosTable = {
  id: string;
  name: string;
  seats: number;
  area: string | null;
  status: "active" | "closed";
  state: TableState;
  order: {
    id: string;
    code: string;
    minutesOpen: number;
    totalPaisa: number;
    readyCount: number;
  } | null;
};

export type PosBoard = {
  outlet: {
    id: string;
    name: string;
    rates: { serviceChargeBps: number; vatBps: number };
    waiterDiscountLimitBps: number;
    roundingPaisa: number;
  };
  hasRooms: boolean;
  tables: PosTable[];
  orders: Order[];
  menu: MenuCategory[];
  inHouse: InHouse[];
};

export type KdsTicket = {
  orderId: string;
  code: string;
  type: OrderType;
  table: string | null;
  room: string | null;
  guestName: string | null;
  note: string | null;
  sentAt: string;
  minutes: number;
  items: OrderItem[];
};
export type Kds = {
  outlet: { id: string; name: string; kdsSound: boolean };
  station: Station | "all";
  columns: { queued: KdsTicket[]; preparing: KdsTicket[]; ready: KdsTicket[] };
};

export type OrderPage = { page: number; pageSize: number; total: number; items: Order[] };

export type RestaurantReport = {
  from: string;
  to: string;
  timeZone: string;
  orders: number;
  sales: number;
  net: number;
  discounts: number;
  serviceCharge: number;
  vat: number;
  rounding: number;
  covers: number;
  averageTicket: number;
  byType: { type: OrderType; orders: number; sales: number }[];
  byMethod: { method: SettleMethod; orders: number; amount: number }[];
  byDay: { date: string; orders: number; sales: number }[];
  topItems: { name: string; quantity: number; sales: number }[];
  voids: { orders: number; orderValue: number; items: number; itemValue: number };
};

export type Overview = {
  businessDate: string;
  timeZone: string;
  today: RestaurantReport;
  live: {
    openOrders: number;
    needsApproval: number;
    tablesInUse: number;
    tablesOpen: number;
    inKitchen: number;
    readyToServe: number;
    openValue: number;
  };
  recent: Order[];
};

export type TableRow = {
  id: string;
  outletId: string;
  name: string;
  seats: number;
  area: string | null;
  qrToken: string;
  status: "active" | "closed";
  sort: number;
  version: number;
};

export type Approver = { userId: string; name: string; role: string; hasPin: boolean };

export type QrMenu = {
  property: { name: string };
  outlet: { name: string };
  table: { name: string };
  ordering: boolean;
  rates: { serviceChargeBps: number; vatBps: number };
  menu: MenuCategory[];
  order: {
    code: string;
    totalPaisa: number;
    items: {
      name: string;
      nameBn: string | null;
      quantity: number;
      kdsStatus: KdsStatus;
      awaitingApproval: boolean;
    }[];
  } | null;
};
