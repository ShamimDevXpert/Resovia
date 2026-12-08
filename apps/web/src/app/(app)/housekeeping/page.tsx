import { redirect } from "next/navigation";

export default function HousekeepingIndex() {
  redirect("/housekeeping/tasks");
}
