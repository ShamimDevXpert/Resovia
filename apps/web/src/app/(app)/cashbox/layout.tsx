import { ToastProvider } from "@/components/bookings/toast";

export default function CashboxLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
