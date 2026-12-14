import { NextResponse } from "next/server";

import { isMissingTable, reviewerContext } from "@/lib/estimator/review-server";
import { serverError } from "@/lib/supabase/require-admin";

/** GET /api/estimate-reviews — the signed-in person's reviews (hours only). */
export async function GET() {
  try {
    const gate = await reviewerContext();
    if ("error" in gate) return gate.error;
    const { admin, user } = gate.ctx;

    const { data, error } = await admin
      .from("estimate_reviews")
      .select("id, proposal_id, discipline, status, request_note, requested_by, requested_at, submitted_at, accepted_at")
      .eq("reviewer_id", user.id)
      .order("requested_at", { ascending: false })
      .limit(100);
    if (error) {
      if (isMissingTable(error)) return NextResponse.json({ reviews: [], notSetUp: true });
      return serverError("/api/estimate-reviews list", error);
    }

    const proposalIds = [...new Set(data.map((r) => r.proposal_id))];
    const peopleIds = [...new Set(data.map((r) => r.requested_by).filter((x): x is string => !!x))];
    const [{ data: quotes }, { data: people }] = await Promise.all([
      proposalIds.length
        ? admin.from("proposals").select("id, title, client_name").in("id", proposalIds)
        : Promise.resolve({ data: [] as { id: string; title: string; client_name: string | null }[] }),
      peopleIds.length
        ? admin.from("profiles").select("id, name").in("id", peopleIds)
        : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    ]);
    const quote = new Map((quotes ?? []).map((q) => [q.id, q]));
    const person = new Map((people ?? []).map((p) => [p.id, p.name]));

    return NextResponse.json({
      reviews: data.map((r) => ({
        ...r,
        title: quote.get(r.proposal_id)?.title ?? "Estimate",
        client_name: quote.get(r.proposal_id)?.client_name ?? null,
        requested_by_name: r.requested_by ? (person.get(r.requested_by) ?? null) : null,
      })),
    });
  } catch (e) {
    return serverError("/api/estimate-reviews", e);
  }
}
