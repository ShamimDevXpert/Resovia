import { ToastProvider } from "@/components/bookings/toast";

export default function CommunicationLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
