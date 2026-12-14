"use client";

import * as React from "react";
import { toast } from "sonner";

import { notifyUsers } from "@/lib/activity/workspace-push";
import {
  applyLineChanges,
  diffLines,
  toReviewLines,
  type Discipline,
  type EstimateReview,
} from "@/lib/estimator/review";
import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { parseSupabaseError } from "@/lib/supabase/parse-error";
import { useAuthStore } from "@/store/auth-store";
import { useHourlyRatesStore } from "@/store/hourly-rates-store";
import { useProposalEstimatorStore } from "@/store/proposal-estimator-store";
import type { Json } from "@/types/database.types";
import type { ClientQuote } from "@/types/proposal.types";

/**
 * The creator's side of an estimate's team review (0056). Admin + manager
 * read and write `estimate_reviews` directly (RLS); reviewers go through
 * /api/estimate-reviews. Live mode only — demo has no reviewers.
 */
export function useEstimateReviews(quote: ClientQuote | undefined) {
  const id = quote?.id;
  const [reviews, setReviews] = React.useState<EstimateReview[]>([]);
  const [loaded, setLoaded] = React.useState(!isSupabaseConfigured);
  const [notSetUp, setNotSetUp] = React.useState(!isSupabaseConfigured);
  const me = useAuthStore((s) => s.user.name);
  const rates = useHourlyRatesStore((s) => s.rates);
  const setLineItems = useProposalEstimatorStore((s) => s.setLineItems);

  const reload = React.useCallback(async () => {
    if (!isSupabaseConfigured || !id) return;
    const { data, error } = await createClient()
      .from("estimate_reviews")
      .select("*")
      .eq("proposal_id", id)
      .order("requested_at");
    if (error) {
      // 0056 not applied: the feature is simply off, never a blocker.
      setNotSetUp(true);
      setLoaded(true);
      return;
    }
    setReviews(data as unknown as EstimateReview[]);
    setNotSetUp(false);
    setLoaded(true);
  }, [id]);

  React.useEffect(() => {
    void reload();
    // A reviewer sends it back from another session: catch it on return.
    const onFocus = () => void reload();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [reload]);

  const request = React.useCallback(
    async (picks: { reviewer_id: string; discipline: Discipline }[], note: string) => {
      if (!quote || !picks.length) return false;
      const lines = toReviewLines(quote.line_items, quote.platform) as unknown as Json;
      const { data, error } = await createClient()
        .from("estimate_reviews")
        .upsert(
          picks.map((p) => ({
            proposal_id: quote.id,
            reviewer_id: p.reviewer_id,
            discipline: p.discipline,
            request_note: note.slice(0, 1000),
            base_lines: lines,
            proposed_lines: lines,
            status: "pending",
            submitted_at: null,
            accepted_at: null,
            reply_note: "",
          })),
          { onConflict: "proposal_id,reviewer_id,discipline" },
        )
        .select("*");
      if (error) {
        toast.error("Couldn't send the review request", { description: parseSupabaseError(error) });
        return false;
      }
      for (const r of data) {
        notifyUsers(
          [r.reviewer_id],
          `${me || "Someone"} asked you to review the hours on "${quote.title}"`,
          `/reviews/${r.id}`,
          null,
          { email: true },
        );
      }
      await reload();
      return true;
    },
    [quote, me, reload],
  );

  const cancel = React.useCallback(
    async (reviewId: string) => {
      const { error } = await createClient().from("estimate_reviews").delete().eq("id", reviewId);
      if (error) toast.error("Couldn't cancel the review", { description: parseSupabaseError(error) });
      await reload();
    },
    [reload],
  );

  /** Accept a returned review: apply its changes onto the CURRENT lines. */
  const accept = React.useCallback(
    async (review: EstimateReview) => {
      if (!quote) return;
      const changes = diffLines(review.base_lines, review.proposed_lines);
      const next = applyLineChanges(quote.line_items, changes, quote.platform, rates, [
        review.discipline,
      ]);
      const { error } = await createClient()
        .from("estimate_reviews")
        .update({ status: "accepted", accepted_at: new Date().toISOString() })
        .eq("id", review.id)
        .eq("status", "submitted");
      if (error) {
        toast.error("Couldn't accept the review", { description: parseSupabaseError(error) });
        return;
      }
      setLineItems(quote.id, next);
      notifyUsers(
        [review.reviewer_id],
        `${me || "Someone"} accepted your review of "${quote.title}"`,
        `/reviews/${review.id}`,
      );
      await reload();
    },
    [quote, rates, setLineItems, me, reload],
  );

  return { reviews, loaded, notSetUp, reload, request, cancel, accept };
}

export type EstimateReviewsApi = ReturnType<typeof useEstimateReviews>;
