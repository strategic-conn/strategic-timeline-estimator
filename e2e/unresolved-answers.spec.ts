import { expect, test } from "@playwright/test";

import { createEmptyDiscoveryProject } from "../lib/discovery/constants";
import { generatedAssumptions } from "../lib/discovery/engine";
import { DISCOVERY_QUESTIONS } from "../lib/discovery/questions";
import {
  assumeAnswer,
  assumeLabel,
  clearUnresolved,
  missingRequired,
  skipAnswer,
} from "../lib/discovery/unresolved";
import { sendChecks } from "../lib/estimator/send-checks";
import type { DiscoveryProject } from "../types/discovery.types";
import type { ClientQuote } from "../types/proposal.types";
import { env, waitForApp } from "./helpers";

/**
 * Revision 3 (2026-12-19): blank required answers are answered, assumed
 * ("Not sure — assume 10", printed as to confirm) or skipped after an
 * "Are you sure?", logged who + when. Before you send asks again.
 */
const project = (over: Partial<DiscoveryProject> = {}): DiscoveryProject =>
  ({ ...createEmptyDiscoveryProject(), platform: "wordpress", id: "d", created_at: "", updated_at: "", ...over }) as DiscoveryProject;
const q = (id: string) => DISCOVERY_QUESTIONS.find((x) => x.id === id)!;
const AT = "2026-12-19T10:00:00.000Z";

test.describe("rules (pure)", () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "pure — once"));

  test("missing = required, visible, blank and not skipped", () => {
    const ids = missingRequired(project()).map((x) => x.id);
    expect(ids).toEqual(expect.arrayContaining(["total_pages", "unique_templates", "hosting_environment"]));
    // Setup's own questions are asked on Setup, not here.
    expect(ids).not.toContain("current_url");
    expect(missingRequired(project({ total_pages: 8 })).map((x) => x.id)).not.toContain("total_pages");
    const skipped = skipAnswer(project(), q("total_pages"), "Daniel", AT);
    expect(missingRequired(skipped).map((x) => x.id)).not.toContain("total_pages");
    expect(skipped.total_pages).toBeNull();
  });

  test("assume writes the stand-in value, logs it and prints it as to confirm", () => {
    const p = project({ total_pages: 6 });
    expect(assumeLabel(q("unique_templates"), p)).toBe("4");
    const a = assumeAnswer(project(), q("total_pages"), "Daniel", AT);
    expect(a.total_pages).toBe(10);
    expect(a.unresolved?.total_pages).toEqual({ kind: "assumed", by: "Daniel", at: AT });
    expect(generatedAssumptions(a)).toContain("Total Pages: 10 (assumed, not confirmed)");
    // A real answer clears the log.
    expect(clearUnresolved(a, "total_pages").unresolved?.total_pages).toBeUndefined();
  });

  test("Before you send lists every assumption and skip, with who", () => {
    let d = assumeAnswer(project(), q("total_pages"), "Daniel", AT);
    d = skipAnswer(d, q("hosting_environment"), "Abby", AT);
    const checks = sendChecks({ line_items: [], addons: {}, discovery: d, context: null, status: "draft", pbs: null } as unknown as ClientQuote);
    const c = checks.find((x) => x.id === "unresolved")!;
    expect(c.title).toBe("2 required answers assumed or skipped");
    expect(c.detail).toContain("Total Pages: assumed 10 (Daniel, Dec 19)");
    expect(c.detail).toContain("skipped (Abby, Dec 19)");
    // Esther's skipped questions count too.
    const esther = sendChecks({
      line_items: [], addons: {}, discovery: null, status: "draft", pbs: null,
      context: { esther: { skipped: [{ question: "How many cakes?", by: "Daniel", at: AT }] } },
    } as unknown as ClientQuote);
    expect(esther.find((x) => x.id === "unresolved")?.detail).toContain('"How many cakes?": skipped (Daniel');
  });
});

test("Generate line items asks for the missing answers first", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop", "desktop only");
  const e = env();
  const url = (e.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
  const key = e.SUPABASE_SERVICE_ROLE_KEY || "";
  test.skip(!url || !key, "needs the live database");
  const h = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=representation" };
  const res = await fetch(`${url}/rest/v1/proposals`, {
    method: "POST",
    headers: h,
    body: JSON.stringify({
      title: "[E2E] missing answers",
      platform: "wordpress",
      status: "draft",
      requirements_unclear: false,
      addons: {},
      line_items: [],
      // Copy is ready, so the only blanks are pages, templates and hosting.
      discovery: project({ copy_ready: true }),
    }),
  });
  const id = (await res.json())[0].id as string;
  try {
    await page.goto(`/proposals/${id}`);
    await waitForApp(page);
    await page.getByRole("tab", { name: /^scope/i }).click();
    await page.getByRole("button", { name: /^generate line items/i }).click();

    const list = page.getByTestId("missing-answers");
    await expect(list.locator("li")).toHaveCount(3);
    await list.locator('[data-answer="total_pages"]').getByRole("button", { name: "Not sure — assume 10" }).click();
    await list.locator('[data-answer="unique_templates"]').getByRole("button", { name: /^not sure — assume/i }).click();
    const hosting = list.locator('[data-answer="hosting_environment"]');
    await hosting.getByRole("button", { name: "Skip" }).click();
    await expect(hosting).toContainText("Are you sure this won't change the timeline or the price?");
    await hosting.getByRole("button", { name: "Yes, skip it" }).click();
    await expect(hosting).toHaveAttribute("data-state", "skipped");

    await page.getByRole("dialog").getByRole("button", { name: "Generate line items" }).click();

    // Then the risks & assumptions, confirmed before anything is generated.
    const risks = page.getByTestId("risk-review");
    await expect(risks.getByTestId("risk-review-assumptions")).toContainText("Total Pages: 10");
    await expect(risks.getByTestId("risk-review-risks")).toContainText('Skipped: "');
    const generate = page.getByRole("dialog").getByRole("button", { name: "Generate line items" });
    await expect(generate).toBeDisabled();
    await risks.getByTestId("risk-review-ack").click();
    await generate.click();
    await expect(page.getByText("Line items generated from scope")).toBeVisible();
    await expect
      .poll(async () => {
        const r = await fetch(`${url}/rest/v1/proposals?id=eq.${id}&select=discovery`, { headers: h });
        return (await r.json())[0]?.discovery?.review_ack?.risks?.length ?? 0;
      })
      .toBeGreaterThan(0);

    await page.getByRole("tab", { name: /^review/i }).click();
    await expect(page.locator('[data-check="unresolved"]')).toContainText("3 required answers assumed or skipped");
    await expect(page.getByText("Total Pages: 10 (assumed, not confirmed)").first()).toBeVisible();
  } finally {
    await fetch(`${url}/rest/v1/proposals?id=eq.${id}`, { method: "DELETE", headers: h });
  }
});
