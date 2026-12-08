import { Suspense } from "react";
import { VerifyForm } from "./verify-form";

export const metadata = { title: "Verify phone" };

export default function VerifyOtpPage() {
  return (
    <Suspense>
      <VerifyForm />
    </Suspense>
  );
}
