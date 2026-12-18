import { expect, test } from "@playwright/test";

import { dealBreakerStatus, dealBreakersPrompt, type DealBreakers } from "../lib/estimator/deal-breakers";
import { confirmedAnswersSchema } from "../lib/esther/estimate/types";
import type { ClientQuote } from "../types/proposal.types";
import { env, waitForApp } from "./helpers";

/**
 * Deal-breakers (2026-12-18): what the client won't move on, ticked per
 * estimate. A ticked one that isn't met blocks Send to Zoho; Esther is told.
 */
const QUOTE = (deal_breakers: DealBreakers | null, over: Partial<ClientQuote> = {}): ClientQuote =>
  ({
    id: "q1",
    title: "Q",
    platform: "wordpress",
    status: "draft",
    requirements_unclear: false,
    // 10 h Ã— $100 = $1,000
    line_items: [{ id: "l1", title: "Build", base_hours: 10, hours: 10, quantity: 1, tier: "basic", rate: 100 }],
    addons: {},
    discovery: null,
    risk_buffer_pct: 0,
    context: { deal_breakers },
    ...over,
  }) as unknown as ClientQuote;

const status = (q: ClientQuote, launch: string | null = null) =>
  Object.fromEntries(dealBreakerStatus(q, launch).map((s) => [s.key, s]));

test.describe("rules (pure)", () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "pure â€” once"));

  test("nothing ticked, nothing to check", () => {
    expect(dealBreakerStatus(QUOTE(null), "2027-01-01")).toEqual([]);
    expect(dealBreakerStatus(QUOTE({ picked: [] }), "2027-01-01")).toEqual([]);
  });

  test("deadline: needs a date, then the planned launch must be on or before it", () => {
    const db: DealBreakers = { picked: ["deadline"] };
    expect(status(QUOTE(db), "2027-03-01").deadline.ok).toBe(false); // no date
    const dated = (launch: string | null) =>
      status(QUOTE(db, { schedule_plan: { strategy: "best", hard_deadline: "2027-03-01" } as never }), launch).deadline;
    expect(dated(null).ok).toBeNull(); // nothing planned yet
    expect(dated("2027-03-01").ok).toBe(true); // on the day is fine
    const late = dated("2027-03-04");
    expect(late.ok).toBe(false);
    expect(late.text).toContain("3 days after the deadline");
  });

  test("budget: needs an amount, then the price (buffer included) must fit", () => {
    expect(status(QUOTE({ picked: ["budget"] })).budget.ok).toBe(false);
    expect(status(QUOTE({ picked: ["budget"], budget_cap: 1000 })).budget.ok).toBe(true);
    const over = status(QUOTE({ picked: ["budget"], budget_cap: 900 })).budget;
    expect(over.ok).toBe(false);
    expect(over.text).toContain("$100 over");
    // A 20% risk buffer is part of the price.
    expect(status(QUOTE({ picked: ["budget"], budget_cap: 1000 }, { risk_buffer_pct: 20 })).budget.ok).toBe(false);
  });

  test("must-haves / other need text; compliance needs the regulated industry", () => {
    const s = status(QUOTE({ picked: ["must_haves", "other", "compliance"] }));
    expect([s.must_haves.ok, s.other.ok, s.compliance.ok]).toEqual([false, false, false]);
    const filled = status(
      QUOTE(
        { picked: ["must_haves", "other", "compliance"], must_haves: "Booking", other: "Their hosting" },
        { context: { regulated_industry: true, deal_breakers: { picked: ["must_haves", "other", "compliance"], must_haves: "Booking", other: "Their hosting" } } },
      ),
    );
    expect([filled.must_haves.ok, filled.other.ok, filled.compliance.ok]).toEqual([null, null, null]);
  });

  test("Esther is told, and her answers carry them to the estimate", () => {
    const db: DealBreakers = { picked: ["deadline", "budget", "must_haves"], budget_cap: 15000, must_haves: "Online booking" };
    const prompt = dealBreakersPrompt(db, "2027-04-01");
    expect(prompt).toContain("live by 2027-04-01");
    expect(prompt).toContain("$15,000");
    expect(prompt).toContain("Online booking");
    expect(dealBreakersPrompt({ picked: [] }, "")).toBe("");
    // The draft route accepts them; unknown keys are refused.
    const base = {
      title: "T", client_name: "", platform: "wordpress", primary_goal: null, starting_point: "new",
      current_url: "", regulated_industry: false, regulated_type: null, start_date: "", hard_deadline: "2027-04-01",
      review_days: 3, blackout: false, blackout_notes: "", extra: {},
    };
    expect(confirmedAnswersSchema.safeParse({ ...base, deal_breakers: db }).success).toBe(true);
    expect(confirmedAnswersSchema.safeParse({ ...base, deal_breakers: { picked: ["price"] } }).success).toBe(false);
  });
});

test("Setup: a budget cap the price goes over shows red, and Before you send says so", async ({ page }, info) => {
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
      title: "[E2E] deal-breakers",
      platform: "wordpress",
      status: "draft",
      requirements_unclear: false,
      risk_buffer_pct: 0,
      addons: {},
      line_items: [{ id: "l1", title: "Build", base_hours: 10, hours: 10, quantity: 1, tier: "basic", rate: 100, depends_on: [] }],
    }),
  });
  const id = (await res.json())[0].id as string;
  try {
    await page.goto(`/proposals/${id}`);
    await waitForApp(page);
    await page.getByRole("tab", { name: /^setup/i }).click();
    const card = page.getByTestId("deal-breakers");
    await card.getByRole("checkbox", { name: /budget cap/i }).click();
    await expect(page.getByTestId("deal-breaker-status-budget")).toContainText("No budget amount");
    await card.getByLabel("Budget cap in dollars").fill("500");
    await expect(page.getByTestId("deal-breaker-status-budget")).toContainText("over the $500 cap");

    await page.getByRole("tab", { name: /^review/i }).click();
    await expect(page.locator('[data-check="deal-budget"]')).toContainText("Deal-breaker not met: Budget cap");

    // Saved on the estimate, so it's there after a reload.
    await page.reload();
    await waitForApp(page);
    await page.getByRole("tab", { name: /^setup/i }).click();
    await expect(page.getByLabel("Budget cap in dollars")).toHaveValue("500");
  } finally {
    await fetch(`${url}/rest/v1/proposals?id=eq.${id}`, { method: "DELETE", headers: h });
  }
});
