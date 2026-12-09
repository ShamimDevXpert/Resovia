import { redirect } from "next/navigation";
import { getMe } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Bare A4 pages for invoices and receipts: no app shell, white paper in print. */
export default async function PrintLayout({ children }: { children: React.ReactNode }) {
  const me = await getMe();
  if (!me?.current) redirect("/sign-in");
  return (
    <div className="min-h-dvh bg-muted/40 py-8 print:bg-white print:py-0">
      <div className="mx-auto max-w-[210mm] rounded-xl border bg-card p-10 shadow-sm print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
        {children}
      </div>
    </div>
  );
}
