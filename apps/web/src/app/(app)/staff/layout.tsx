import { ToastProvider } from "@/components/bookings/toast";

export default function StaffLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
