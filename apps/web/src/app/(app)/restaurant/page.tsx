import { redirect } from "next/navigation";

type Props = { searchParams: Promise<{ outlet?: string }> };

export default async function RestaurantIndex({ searchParams }: Props) {
  const { outlet } = await searchParams;
  redirect(`/restaurant/overview${outlet ? `?outlet=${encodeURIComponent(outlet)}` : ""}`);
}
