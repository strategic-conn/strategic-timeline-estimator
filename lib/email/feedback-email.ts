import { z } from "zod";

import { esc } from "./notification-email";

/**
 * "Report a problem" (the header's ? menu → POST /api/feedback). Pure, so the
 * e2e spec checks validation and escaping without sending anything. Every
 * field is written by the tester, so every interpolation goes through `esc`.
 */

export const FEEDBACK_KINDS = ["bug", "confusing", "idea"] as const;
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number];

export const KIND_LABEL: Record<FeedbackKind, string> = {
  bug: "Something's broken",
  confusing: "Something's confusing",
  idea: "An idea",
};

export const feedbackSchema = z.object({
  kind: z.enum(FEEDBACK_KINDS),
  summary: z.string().trim().min(3, "Say in a few words what happened.").max(140),
  details: z.string().trim().max(4000).default(""),
  /** The page they were on — an in-app path only (shown, never followed blindly). */
  page: z.string().max(300).regex(/^\/(?!\/)/, "In-app path only").default("/"),
  browser: z.string().max(400).default(""),
});
export type FeedbackInput = z.infer<typeof feedbackSchema>;

export function renderFeedbackEmail(
  f: FeedbackInput,
  reporter: { name: string; email: string; role: string },
  origin: string,
): { subject: string; html: string; text: string } {
  const subject = `[${KIND_LABEL[f.kind]}] ${f.summary.replace(/\s+/g, " ")}`.slice(0, 160);
  const pageUrl = new URL(f.page, origin).toString();
  const rows: [string, string][] = [
    ["From", `${reporter.name} <${reporter.email}> (${reporter.role})`],
    ["Page", pageUrl],
    ["When", new Date().toUTCString()],
    ["Browser", f.browser || "—"],
  ];
  const html = `<!DOCTYPE html><html lang="en"><body style="margin:0;padding:24px;background:#f4f4f8;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;color:#18181b;">
<div style="max-width:620px;margin:0 auto;background:#fff;border:1px solid #e4e4ec;border-radius:12px;padding:24px 28px;">
<p style="margin:0 0 4px;font-size:12px;font-weight:600;letter-spacing:.08em;text-transform:uppercase;color:#4f39f6;">${esc(KIND_LABEL[f.kind])}</p>
<p style="margin:0 0 16px;font-size:18px;font-weight:600;">${esc(f.summary)}</p>
${f.details ? `<p style="margin:0 0 20px;font-size:15px;line-height:1.6;white-space:pre-wrap;">${esc(f.details)}</p>` : ""}
<table style="font-size:13px;color:#52525b;border-collapse:collapse;">${rows
    .map(([k, v]) => `<tr><td style="padding:2px 12px 2px 0;vertical-align:top;font-weight:600;">${k}</td><td style="padding:2px 0;">${esc(v)}</td></tr>`)
    .join("")}</table>
<p style="margin:20px 0 0;font-size:12px;color:#a1a1aa;">Reply to this email to answer ${esc(reporter.name)} directly.</p>
</div></body></html>`;
  const text = [
    `${KIND_LABEL[f.kind]}: ${f.summary}`,
    f.details,
    "",
    ...rows.map(([k, v]) => `${k}: ${v}`),
  ].join("\n");
  return { subject, html, text };
}
