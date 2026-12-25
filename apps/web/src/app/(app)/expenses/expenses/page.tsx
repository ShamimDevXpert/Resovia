import { isIsoDate } from "@resovia/core/rates";
import { ExpensesScreen, type ExpenseQuery } from "@/components/expenses/expenses-screen";
import type { ExpenseForm, Expenses } from "@/components/ops/types";
import { receiptAction } from "@/components/ai/receipt-action";
import { moduleContext } from "@/components/rooms-rates/module-frame";

type Props = { searchParams: Promise<Record<string, string | undefined>> };
const UUID = /^[0-9a-f-]{36}$/i;

export default async function ExpensesPage({ searchParams }: Props) {
  const receipt = await receiptAction("expense");
  const frame = await moduleContext(
    "expenses",
    "expenses",
    "expenses:write",
    receipt ? { actions: receipt } : undefined,
  );
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;
  const query: ExpenseQuery = {
    from: sp.from && isIsoDate(sp.from) ? sp.from : undefined,
    to: sp.to && isIsoDate(sp.to) ? sp.to : undefined,
    categoryId: sp.categoryId && UUID.test(sp.categoryId) ? sp.categoryId : undefined,
    paidFrom: sp.paidFrom === "cashbox" || sp.paidFrom === "bank" ? sp.paidFrom : undefined,
    status: sp.status === "posted" || sp.status === "void" ? sp.status : undefined,
    q: sp.q?.trim().slice(0, 100) || undefined,
  };
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) if (v) params.set(k, v);
  params.set("page", String(Math.max(1, Number(sp.page) || 1)));
  const data = await ctx.load<Expenses>(`/expenses?${params.toString()}`);
  const form = ctx.canWrite ? await ctx.load<ExpenseForm>("/expense-form") : null;
  return (
    <div className="flex flex-col gap-6">
      {header}
      <ExpensesScreen
        propertyId={ctx.property.id}
        data={data}
        form={form}
        query={query}
        payPoId={sp.pay && UUID.test(sp.pay) ? sp.pay : null}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}
