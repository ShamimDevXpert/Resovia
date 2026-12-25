import { findModule } from "@resovia/core";
import { notFound } from "next/navigation";
import { ModulePlaceholder } from "@/components/module-placeholder";
import { currentProperty, getMe } from "@/lib/session";

export default async function HelpContactPage() {
  const mod = findModule("help");
  const me = await getMe();
  if (!mod || !me?.current) notFound();
  const property = await currentProperty(me);
  return (
    <ModulePlaceholder
      mod={mod}
      activeTab="contact"
      subtitle={property?.name ?? me.current.tenantName}
      locked={false}
    />
  );
}
