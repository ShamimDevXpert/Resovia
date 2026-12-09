import { ToastProvider } from "@/components/bookings/toast";

export default function MealsLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
