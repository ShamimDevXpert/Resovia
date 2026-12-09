import { ToastProvider } from "@/components/bookings/toast";

export default function WebsiteLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
