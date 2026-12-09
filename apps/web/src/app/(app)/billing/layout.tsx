import { ToastProvider } from "@/components/bookings/toast";

export default function BillingLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
