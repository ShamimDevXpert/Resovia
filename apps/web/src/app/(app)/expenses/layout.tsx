import { ToastProvider } from "@/components/bookings/toast";

export default function ExpensesLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
