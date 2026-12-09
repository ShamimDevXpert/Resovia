import type {
  CashboxKind,
  CashCategory,
  CashDirection,
  CategoryTotal,
  DenominationCount,
} from "@resovia/core/cashbox";

/* Shapes returned by /api/v1/properties/:propertyId/cashbox/* (see packages/api/src/routes/cashbox.ts). */

export type CashboxSummary = {
  id: string;
  kind: CashboxKind;
  name: string;
  outletId: string | null;
  isActive: boolean;
  session: {
    id: string;
    businessDate: string;
    openedAt: string;
    openedBy: { id: string; name: string };
    floatPaisa: number;
    expectedPaisa: number;
  } | null;
};

export type CashEntry = {
  id: string;
  cashboxId: string;
  cashboxName: string;
  cashboxKind: CashboxKind;
  sessionId: string;
  businessDate: string;
  direction: CashDirection;
  category: CashCategory;
  amountPaisa: number;
  note: string | null;
  createdAt: string;
  createdBy: { id: string; name: string };
  reversesId: string | null;
  reversedBy: string | null;
  handoverId: string | null;
  sourceType: string | null;
  sourceId: string | null;
};

export type CashboxToday = {
  businessDate: string;
  varianceLimitPaisa: number;
  cashboxes: CashboxSummary[];
  cashbox: CashboxSummary | null;
  totals: {
    floatPaisa: number;
    cashInPaisa: number;
    cashOutPaisa: number;
    expectedPaisa: number;
    cameFrom: CategoryTotal[];
    went: CategoryTotal[];
  } | null;
  cashOnPropertyPaisa: number;
  movements: CashEntry[];
  lastCountedPaisa: number | null;
  categories: { in: CashCategory[]; out: CashCategory[] };
};

export type Movements = {
  page: number;
  pageSize: number;
  total: number;
  netPaisa: number;
  items: CashEntry[];
};

export type ClosedDay = {
  id: string;
  cashboxId: string;
  cashboxName: string;
  cashboxKind: CashboxKind;
  businessDate: string;
  openedAt: string;
  openedBy: string;
  closedAt: string;
  closedBy: string;
  floatPaisa: number;
  expectedPaisa: number;
  countedPaisa: number;
  variancePaisa: number;
  denominations: DenominationCount;
  note: string | null;
  approvedBy: string | null;
};

export type ClosedDays = {
  page: number;
  pageSize: number;
  total: number;
  totalVariancePaisa: number;
  items: ClosedDay[];
};

export type Approver = { userId: string; name: string; role: string; hasPin: boolean };
