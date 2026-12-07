import "server-only";

import { NextResponse } from "next/server";

import { feedbackSchema, renderFeedbackEmail } from "@/lib/email/feedback-email";
import { createClient } from "@/lib/supabase/server";

/**
 * "Report a problem" from the header's ? menu. POST { kind, summary, details, page, browser }.
 *
 * Emailed with Resend to FEEDBACK_TO (comma-separated). A Teams channel has
 * its own email address (channel ⋯ → Get email address), so this can post
 * into a channel, a person's inbox, or both. reply_to is the reporter, so
 * answering them is one click. Any signed-in user may report — testers are
 * members and viewers too. Who sent it comes from their profile, never the body.
 */
export async function POST(request: Request) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "You're not signed in." }, { status: 401 });

  const parsed = feedbackSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message ?? "Check the form." },
      { status: 400 },
    );
  }

  const apiKey = process.env.RESEND_API_KEY;
  const to = (process.env.FEEDBACK_TO ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!apiKey || !to.length) {
    return NextResponse.json(
      { error: "not_configured", message: "Reporting isn't set up yet (FEEDBACK_TO)." },
      { status: 501 },
    );
  }

  const { data: me } = await supabase
    .from("profiles")
    .select("name, email, role")
    .eq("id", user.id)
    .maybeSingle();
  const reporter = {
    name: me?.name || user.email || "Someone",
    email: me?.email || user.email || "",
    role: me?.role || "unknown",
  };

  const mail = renderFeedbackEmail(parsed.data, reporter, new URL(request.url).origin);
  const from =
    process.env.EMAIL_FROM || "Strategic Estimator <no-reply@mail.strategicsuite.net>";
  // ponytail: no rate limit — only signed-in testers can reach this; add one if it's ever abused.
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from,
      to,
      ...(reporter.email ? { reply_to: reporter.email } : {}),
      ...mail,
    }),
  }).catch((e: unknown) => e);
  if (!(res instanceof Response) || !res.ok) {
    console.error(
      "[feedback] send failed",
      res instanceof Response ? `${res.status} ${await res.text()}` : res,
    );
    return NextResponse.json({ error: "Couldn't send it. Please try again." }, { status: 502 });
  }
  return NextResponse.json({ sent: true });
}
