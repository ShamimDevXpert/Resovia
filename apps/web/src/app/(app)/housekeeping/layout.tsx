import { ToastProvider } from "@/components/bookings/toast";

export default function HousekeepingLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
