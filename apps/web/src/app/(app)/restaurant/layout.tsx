import { ToastProvider } from "@/components/bookings/toast";

export default function RestaurantLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
