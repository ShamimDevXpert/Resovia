import { redirect } from "next/navigation";

export default function BookingsIndex() {
  redirect("/bookings/table");
}
