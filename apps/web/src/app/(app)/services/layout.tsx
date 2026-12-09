import { ToastProvider } from "@/components/bookings/toast";

export default function ServicesLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
