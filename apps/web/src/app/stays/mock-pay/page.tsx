import { Suspense } from "react";
import { MockPay } from "@/components/stays/mock-pay";

export const metadata = { title: "Test payment", robots: { index: false } };

export default function MockPayPage() {
  return (
    <div className="mx-auto max-w-md px-4 py-16">
      <Suspense>
        <MockPay />
      </Suspense>
    </div>
  );
}
