import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { StayView } from "@/components/comms/types";
import { StayScreen } from "@/components/site/stay-screen";
import { apiFetch } from "@/lib/api-server";

type Props = { params: Promise<{ token: string }> };

export const metadata: Metadata = { title: "Your stay", robots: { index: false, follow: false } };

/** The guest's stay page from the confirmation message. No sign-in; the link is the key. */
export default async function StayPage({ params }: Props) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{24}$/.test(token)) notFound();
  const { status, data } = await apiFetch<StayView>(`/public/stay/${token}`);
  if (status !== 200) notFound();
  return <StayScreen token={token} data={data} />;
}
