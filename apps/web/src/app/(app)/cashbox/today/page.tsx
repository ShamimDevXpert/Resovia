import { TodayScreen } from "@/components/cashbox/today-screen";
import type { Approver, CashboxToday } from "@/components/cashbox/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

type Props = { searchParams: Promise<{ box?: string }> };
const UUID = /^[0-9a-f-]{36}$/i;

export default async function CashboxTodayPage({ searchParams }: Props) {
  const frame = await moduleContext("cashbox", "today", "cashbox:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const { box } = await searchParams;
  const query = box && UUID.test(box) ? `?cashboxId=${box}` : "";
  const canClose = ctx.can("cashbox:close");
  const [data, approvers] = await Promise.all([
    ctx.load<CashboxToday>(`/cashbox/today${query}`),
    canClose ? ctx.load<Approver[]>("/cashbox/approvers") : Promise.resolve([]),
  ]);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <TodayScreen
        propertyId={ctx.property.id}
        timeZone={ctx.property.timezone}
        data={data}
        approvers={approvers}
        canWrite={ctx.canWrite}
        canClose={canClose}
      />
    </div>
  );
}
