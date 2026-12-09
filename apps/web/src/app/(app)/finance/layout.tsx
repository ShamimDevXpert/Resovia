import { ToastProvider } from "@/components/bookings/toast";

export default function FinanceLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
