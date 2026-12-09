import type {
  getMealCount,
  getPurchaseOrder,
  getServiceDesk,
  listExpenseCategories,
  listExpenses,
  listMealPlans,
  listPurchaseOrders,
  listServiceItems,
  listServiceOrders,
  listStockItems,
  listStockMoves,
  listSuppliers,
  ProfitAndLoss,
} from "@resovia/db";

/* Shapes returned by the Phase 10 routes (packages/api/src/routes/{inventory,expenses,services,meals,finance}.ts). */

type Data<F extends (...args: never[]) => unknown> = Awaited<ReturnType<F>>;

export type StockItems = Data<typeof listStockItems>;
export type StockItem = StockItems["items"][number];
export type StockMoves = Data<typeof listStockMoves>;
export type StockMove = StockMoves["items"][number];
export type Supplier = Data<typeof listSuppliers>[number];
export type PoSummary = Data<typeof listPurchaseOrders>[number];
export type PurchaseOrder = Data<typeof getPurchaseOrder>;

export type ExpenseCategory = Data<typeof listExpenseCategories>[number];
export type Expenses = Data<typeof listExpenses>;
export type Expense = Expenses["items"][number];
export type ExpenseForm = {
  today: string;
  categories: ExpenseCategory[];
  suppliers: Supplier[];
  openDrawers: { id: string; name: string; kind: "front_desk" | "restaurant" }[];
  purchaseOrders: (PoSummary & { owedPaisa: number })[];
};

export type ServiceItem = Data<typeof listServiceItems>[number];
export type ServiceOrders = Data<typeof listServiceOrders>;
export type ServiceOrder = ServiceOrders["items"][number];
export type ServiceDesk = Data<typeof getServiceDesk>;

export type MealPlan = Data<typeof listMealPlans>[number];
export type MealCountData = Data<typeof getMealCount>;
export type BookingMealPlan = {
  booking: { id: string; status: string; mealPlanId: string | null; version: number };
  plans: MealPlan[];
};

export type { ProfitAndLoss };
