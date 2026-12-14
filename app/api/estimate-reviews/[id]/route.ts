import { NextResponse } from "next/server";

import { cleanReviewLines } from "@/lib/estimator/review";
import { isMissingTable, reviewerContext } from "@/lib/estimator/review-server";
import { isUuid, serverError } from "@/lib/supabase/require-admin";
import type { Database, Json } from "@/types/database.types";

type Params = { params: Promise<{ id: string }> };

/** The caller's own review row, or a ready error response. */
async function ownReview(id: string) {
  if (!isUuid(id)) return { error: NextResponse.json({ error: "Invalid review id." }, { status: 400 }) };
  const gate = await reviewerContext();
  if ("error" in gate) return { error: gate.error };
  const { admin, user } = gate.ctx;
  const { data, error } = await admin.from("estimate_reviews").select("*").eq("id", id).maybeSingle();
  if (error) {
    if (isMissingTable(error)) {
      return { error: NextResponse.json({ error: "Estimate reviews aren't set up yet." }, { status: 501 }) };
    }
    return { error: serverError("/api/estimate-reviews/[id] read", error) };
  }
  // Someone else's review reads as missing — no hint that it exists.
  if (!data || data.reviewer_id !== user.id) {
    return { error: NextResponse.json({ error: "Review not found." }, { status: 404 }) };
  }
  return { ctx: { admin, user, review: data } };
}

/** GET — the review, the estimate's name and platform, who asked. Hours only. */
export async function GET(_req: Request, { params }: Params) {
  try {
    const r = await ownReview((await params).id);
    if ("error" in r) return r.error;
    const { admin, review } = r.ctx;
    const [{ data: quote }, { data: asker }] = await Promise.all([
      admin.from("proposals").select("title, client_name, platform").eq("id", review.proposal_id).maybeSingle(),
      review.requested_by
        ? admin.from("profiles").select("name").eq("id", review.requested_by).maybeSingle()
        : Promise.resolve({ data: null }),
    ]);
    return NextResponse.json({
      review,
      estimate: {
        title: quote?.title ?? "Estimate",
        client_name: quote?.client_name ?? null,
        platform: quote?.platform ?? null,
      },
      requested_by_name: asker?.name ?? null,
    });
  } catch (e) {
    return serverError("/api/estimate-reviews/[id] GET", e);
  }
}

/**
 * PUT — save the reviewer's copy `{ lines?, note?, submit? }`. Only while the
 * review is with them (pending). `submit: true` sends it back to the creator.
 */
export async function PUT(req: Request, { params }: Params) {
  try {
    const r = await ownReview((await params).id);
    if ("error" in r) return r.error;
    const { admin, review } = r.ctx;
    if (review.status !== "pending") {
      return NextResponse.json(
        { error: "This review was already sent back." },
        { status: 409 },
      );
    }
    const body = (await req.json().catch(() => null)) as
      | { lines?: unknown; note?: unknown; submit?: unknown }
      | null;
    if (!body) return NextResponse.json({ error: "Invalid request." }, { status: 400 });

    const patch: Database["public"]["Tables"]["estimate_reviews"]["Update"] = {};
    if (body.lines !== undefined) {
      const { lines, errors } = cleanReviewLines(body.lines);
      if (errors.length) return NextResponse.json({ error: errors[0], errors }, { status: 400 });
      patch.proposed_lines = lines as unknown as Json;
    }
    if (body.note !== undefined) patch.reply_note = String(body.note).slice(0, 2000);
    if (body.submit === true) {
      patch.status = "submitted";
      patch.submitted_at = new Date().toISOString();
    }

    // Compare-and-set on status, so a double click submits once.
    const { data, error } = await admin
      .from("estimate_reviews")
      .update(patch)
      .eq("id", review.id)
      .eq("status", "pending")
      .select("*")
      .maybeSingle();
    if (error) return serverError("/api/estimate-reviews/[id] PUT", error);
    if (!data) return NextResponse.json({ error: "This review was already sent back." }, { status: 409 });
    return NextResponse.json({ review: data });
  } catch (e) {
    return serverError("/api/estimate-reviews/[id] PUT", e);
  }
}
