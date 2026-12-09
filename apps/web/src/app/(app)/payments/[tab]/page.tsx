import { notFound } from "next/navigation";
import type { DueList, PaymentList } from "@/components/front-desk/types";
import { PaymentsScreen } from "@/components/front-desk/payments-screen";
import { moduleContext } from "@/components/rooms-rates/module-frame";
import { getMe } from "@/lib/session";

const TABS = ["all", "due", "refunds"] as const;
type Tab = (typeof TABS)[number];
const METHODS = ["cash", "card", "bkash", "nagad", "rocket", "bank", "other"];

export default async function PaymentsPage({
  params,
  searchParams,
}: {
  params: Promise<{ tab: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const { tab } = await params;
  if (!(TABS as readonly string[]).includes(tab)) notFound();
  const frame = await moduleContext("payments", tab, "payments:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;
  const filters = {
    from: sp.from && /^\d{4}-\d{2}-\d{2}$/.test(sp.from) ? sp.from : "",
    to: sp.to && /^\d{4}-\d{2}-\d{2}$/.test(sp.to) ? sp.to : "",
    method: sp.method && METHODS.includes(sp.method) ? sp.method : "",
    q: (sp.q ?? "").slice(0, 100),
    page: Math.max(0, Number(sp.page ?? 0) || 0),
  };
  const query = new URLSearchParams();
  if (filters.from) query.set("from", filters.from);
  if (filters.to) query.set("to", filters.to);
  if (filters.method) query.set("method", filters.method);
  if (filters.q) query.set("q", filters.q);
  if (tab === "refunds") query.set("kind", "refund");
  query.set("limit", "50");
  query.set("offset", String(filters.page * 50));

  const me = await getMe();
  const perms = me?.current?.permissions ?? [];
  const has = (p: string) => perms.includes("*") || perms.includes(p);
  const [list, due, cashbox] = await Promise.all([
    tab === "due" ? null : ctx.load<PaymentList>(`/payments/list?${query}`),
    tab === "due" ? ctx.load<DueList>("/payments/due") : null,
    ctx.load<{ open: boolean }>("/payments/cashbox"),
  ]);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <PaymentsScreen
        tab={tab as Tab}
        propertyId={ctx.property.id}
        timeZone={ctx.property.timezone}
        list={list}
        due={due}
        filters={filters}
        cashboxOpen={cashbox.open}
        canOpenCashbox={has("cashbox:write")}
      />
    </div>
  );
}
