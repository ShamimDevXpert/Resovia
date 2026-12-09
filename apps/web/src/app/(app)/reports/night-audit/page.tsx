import type { AuditStatus } from "@resovia/db";
import { NightAuditScreen } from "@/components/reports/night-audit-screen";
import { moduleContext } from "@/components/rooms-rates/module-frame";

export default async function NightAuditPage() {
  const frame = await moduleContext("reports", "night-audit", "night_audit:run");
  if (frame.kind === "blocked") return frame.page;
  const status = await frame.ctx.load<AuditStatus>("/night-audit");
  return (
    <div className="flex flex-col gap-6">
      {frame.header}
      <NightAuditScreen
        propertyId={frame.ctx.property.id}
        status={status}
        canRun={frame.ctx.canWrite}
      />
    </div>
  );
}
