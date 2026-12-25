import { ToastProvider } from "@/components/bookings/toast";

export default function AiLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
