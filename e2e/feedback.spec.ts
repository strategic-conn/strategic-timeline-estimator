import { expect, test } from "@playwright/test";

import { feedbackSchema, renderFeedbackEmail } from "../lib/email/feedback-email";
import { waitForApp } from "./helpers";

/**
 * "Report a problem" (? menu → POST /api/feedback → email to FEEDBACK_TO).
 * The UI test mocks the route, so nothing is ever emailed.
 */

const ME = { name: "Ann Tester", email: "ann@x.test", role: "member" };

test("the report email escapes everything the tester typed", () => {
  const f = feedbackSchema.parse({
    kind: "bug",
    summary: "<script>alert(1)</script> broke",
    details: "<img src=x onerror=alert(1)>",
    page: "/proposals?tab=lines",
    browser: "<b>UA</b>",
  });
  const m = renderFeedbackEmail(f, { ...ME, name: "<i>Ann</i>" }, "https://app.test");
  expect(m.html).not.toContain("<script>");
  expect(m.html).not.toContain("<img");
  expect(m.html).not.toContain("<b>UA</b>");
  expect(m.html).not.toContain("<i>Ann</i>");
  expect(m.html).toContain("https://app.test/proposals?tab=lines");
  expect(m.subject).toMatch(/^\[Something's broken\] /);
  // Negative control: a raw tag really does turn into its escaped form.
  expect(m.html).toContain("&lt;script&gt;");
});

test("the form is validated: a summary, a known kind, an in-app page only", () => {
  expect(feedbackSchema.safeParse({ kind: "bug", summary: "ok" }).success).toBe(false);
  expect(feedbackSchema.safeParse({ kind: "rant", summary: "long enough" }).success).toBe(false);
  for (const page of ["//evil.test", "https://evil.test", "javascript:alert(1)"]) {
    expect(feedbackSchema.safeParse({ kind: "idea", summary: "long enough", page }).success).toBe(false);
  }
  expect(feedbackSchema.safeParse({ kind: "idea", summary: "long enough", page: "/team" }).success).toBe(true);
});

test("signed out, the route refuses", async ({ playwright, baseURL }) => {
  const anon = await playwright.request.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
  const res = await anon.post("/api/feedback", { data: { kind: "bug", summary: "hello there" } });
  expect(res.status()).toBe(401);
  await anon.dispose();
});

test("? menu → Report a problem sends the page and closes", async ({ page }) => {
  let sent: Record<string, unknown> | null = null;
  await page.route("**/api/feedback", async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ json: { sent: true } });
  });
  await page.goto("/team");
  await waitForApp(page);
  await page.getByRole("button", { name: /help and tours/i }).first().click();
  await page.getByRole("menuitem", { name: /report a problem/i }).click();

  const dialog = page.getByRole("dialog", { name: /report a problem/i });
  await expect(dialog).toBeVisible();
  const submit = dialog.getByRole("button", { name: /send report/i });
  await expect(submit).toBeDisabled();
  await dialog.getByText("An idea").click();
  await dialog.getByLabel(/in a few words/i).fill("[E2E] Team page idea");
  await dialog.getByLabel(/what did you do/i).fill("Clicked around.");
  await submit.click();

  await expect(page.getByText(/sent to the team/i)).toBeVisible();
  await expect(dialog).toBeHidden();
  expect(sent).toMatchObject({ kind: "idea", summary: "[E2E] Team page idea", page: "/team" });
});
