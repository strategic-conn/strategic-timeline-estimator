import "server-only";

import { NextResponse } from "next/server";

import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

/**
 * Gate for the reviewer routes. Reviewers are usually members, who cannot read
 * `proposals` (prices, rates) — so these routes read with the service key and
 * hand back hours only. The caller must be signed in; each route then checks
 * the review row is THEIRS.
 */
export async function reviewerContext() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return { error: NextResponse.json({ error: "You're not signed in." }, { status: 401 }) };
  }
  const admin = createAdminClient();
  if (!admin) {
    return {
      error: NextResponse.json(
        { error: "Not configured on the server (missing SUPABASE_SERVICE_ROLE_KEY)." },
        { status: 501 },
      ),
    };
  }
  return { ctx: { admin, user } };
}

/** Migration 0056 not applied yet. */
export function isMissingTable(error: { code?: string; message?: string } | null): boolean {
  return Boolean(
    error &&
      (error.code === "42P01" ||
        error.code === "PGRST205" ||
        /estimate_reviews/.test(error.message ?? "")),
  );
}
