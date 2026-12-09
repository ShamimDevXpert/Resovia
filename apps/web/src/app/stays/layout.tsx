import { ToastProvider } from "@/components/bookings/toast";

export default function StaysLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
