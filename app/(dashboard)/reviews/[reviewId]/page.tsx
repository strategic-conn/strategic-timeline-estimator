import type { Metadata } from "next";

import { ReviewEditor } from "@/components/features/reviews/ReviewEditor";

export const metadata: Metadata = {
  title: "Review an estimate",
};

export default async function ReviewPage({ params }: { params: Promise<{ reviewId: string }> }) {
  const { reviewId } = await params;
  return <ReviewEditor reviewId={reviewId} />;
}
