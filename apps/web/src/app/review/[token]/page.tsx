import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ReviewForm, type ReviewFormData } from "@/components/site/review-form";
import { apiFetch } from "@/lib/api-server";

type Props = { params: Promise<{ token: string }> };

export const metadata: Metadata = { title: "Review", robots: { index: false, follow: false } };

export default async function ReviewPage({ params }: Props) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{24}$/.test(token)) notFound();
  const { status, data } = await apiFetch<ReviewFormData>(`/public/review/${token}`);
  if (status !== 200) notFound();
  return <ReviewForm token={token} data={data} />;
}
