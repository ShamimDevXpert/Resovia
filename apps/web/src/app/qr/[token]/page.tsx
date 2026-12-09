import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { QrMenuScreen } from "@/components/restaurant/qr-menu";
import type { QrMenu } from "@/components/restaurant/types";
import { apiFetch } from "@/lib/api-server";

type Props = { params: Promise<{ token: string }> };

export const metadata: Metadata = { title: "Menu", robots: { index: false, follow: false } };

/** The guest's phone after scanning a table's QR code. No sign-in. */
export default async function QrMenuPage({ params }: Props) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{24}$/.test(token)) notFound();
  const { status, data } = await apiFetch<QrMenu>(`/public/qr/${token}`);
  if (status !== 200) notFound();
  return <QrMenuScreen token={token} data={data} />;
}
