import { ToastProvider } from "@/components/bookings/toast";

export default function InventoryLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
