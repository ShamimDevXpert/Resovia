import { ToastProvider } from "@/components/bookings/toast";

export default function GuestsLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
