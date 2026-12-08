import { ToastProvider } from "@/components/bookings/toast";

export default function BookingsLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
