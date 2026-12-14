import type { Metadata } from "next";

import { ReviewsList } from "@/components/features/reviews/ReviewsList";

export const metadata: Metadata = {
  title: "Estimate reviews",
  description: "Estimates you were asked to check the hours of.",
};

export default function ReviewsPage() {
  return <ReviewsList />;
}
