import QRCode from "qrcode";
import { restaurantFrame } from "@/components/restaurant/frame";
import { TablesScreen, type TableWithQr } from "@/components/restaurant/tables-screen";
import type { TableRow } from "@/components/restaurant/types";
import { appUrl } from "@/lib/module-docs";

type Props = { searchParams: Promise<{ outlet?: string }> };

export default async function RestaurantTablesPage({ searchParams }: Props) {
  const frame = await restaurantFrame("tables", (await searchParams).outlet, "restaurant:manage");
  if (frame.kind === "blocked") return frame.page;
  const rows = await frame.ctx.load<TableRow[]>(`${frame.api}/tables`);
  const tables: TableWithQr[] = await Promise.all(
    rows.map(async (x) => {
      const url = `${appUrl()}/qr/${x.qrToken}`;
      const svg = await QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
      return { ...x, url, svg };
    }),
  );
  return (
    <div className="flex flex-col gap-6">
      {frame.header}
      <TablesScreen
        propertyId={frame.ctx.property.id}
        outletId={frame.outlet.id}
        outletName={frame.outlet.name}
        tables={tables}
        qrOrdering={frame.outlet.qrOrdering}
        canManage={frame.ctx.canWrite}
      />
    </div>
  );
}
