import { ReviewsScreen } from "@/components/comms/reviews-screen";
import type { ReviewsData } from "@/components/comms/types";
import { moduleContext } from "@/components/rooms-rates/module-frame";

const FILTERS = ["all", "unanswered", "published", "low"];
type Props = { searchParams: Promise<{ filter?: string }> };

export default async function GuestReviewsPage({ searchParams }: Props) {
  const frame = await moduleContext("guests", "reviews", "guests:write");
  if (frame.kind === "blocked") return frame.page;
  const { ctx, header } = frame;
  const sp = await searchParams;
  const filter = FILTERS.includes(sp.filter ?? "") ? sp.filter! : "all";
  const data = await ctx.load<ReviewsData>(`/reviews?filter=${filter}`);
  return (
    <div className="flex flex-col gap-6">
      {header}
      <ReviewsScreen
        propertyId={ctx.property.id}
        data={data}
        filter={filter}
        canWrite={ctx.canWrite}
      />
    </div>
  );
}
