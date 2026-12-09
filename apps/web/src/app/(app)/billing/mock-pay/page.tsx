import { notFound } from "next/navigation";
import { MockPay } from "@/components/billing/mock-pay";

type Props = {
  searchParams: Promise<{ tran?: string; amount?: string; invoice?: string; method?: string }>;
};

/** Stand-in for the SSLCommerz page while no store is connected (development and demos). */
export default async function MockPayPage({ searchParams }: Props) {
  const q = await searchParams;
  if (!q.tran || !/^[A-Za-z0-9]{6,40}$/.test(q.tran)) notFound();
  return (
    <MockPay
      tranId={q.tran}
      amountPaisa={Number(q.amount ?? 0)}
      invoice={q.invoice ?? ""}
      method={q.method ?? "any"}
    />
  );
}
