import { expect, test, type Page } from "@playwright/test";

import { quotePricing } from "../lib/constants/proposal-estimator";
import { contextFromAnswers, schedulePlanFromAnswers } from "../lib/esther/estimate/build";
import type { ConfirmedAnswers, DraftResult, EstherDraftMeta } from "../lib/esther/estimate/types";
import {
  alternativeAllowed,
  checkConstraints,
  conflictHeadline,
  constraintAnswersMissing,
  constraintLabel,
  constraintPrompt,
  constraintStrategy,
  constraintsOf,
  dealBreakersFor,
  levelOneCandidates,
  lockedDealBreakers,
  needsClientApproval,
  requirementsUnclearLocked,
  revisedBudget,
  scopeGateBlocks,
  timeFallback,
  withoutLines,
} from "../lib/estimator/constraints";
import type { HourlyRate } from "../lib/pricing/hourly-rates";
import type { ClientQuote, ConstraintKey, ProposalContext, ProposalLineItem } from "../types/proposal.types";
import { env, waitForApp } from "./helpers";

/**
 * Project constraints (2026-12-21, revised: NOT exclusive). Any combination of
 * Time (fixed deadline), Scope (fixed requirements) and Cost (fixed budget),
 * or None. A conflict is reported only when the ACTUAL estimate misses one;
 * nothing is sacrificed automatically.
 */
const RATES = [
  { responsible: "IT", level: 1, rate: 100 },
  { responsible: "IT", level: 2, rate: 150 },
] as unknown as HourlyRate[];

const line = (id: string, hours: number, level: 1 | 2, catalog_id: number | null = null): ProposalLineItem =>
  ({
    id,
    title: `Task ${id}`,
    base_hours: hours,
    hours,
    quantity: 1,
    tier: "basic",
    responsible: "IT",
    level,
    rate: level === 2 ? 150 : 100,
    catalog_id,
    depends_on: [],
  }) as unknown as ProposalLineItem;

const QUOTE = (
  context: ProposalContext | null,
  lines: ProposalLineItem[] = [],
  deadline: string | null = null,
): ClientQuote =>
  ({
    id: "q1",
    title: "Q",
    platform: "wordpress",
    status: "draft",
    requirements_unclear: false,
    line_items: lines,
    addons: {},
    discovery: null,
    risk_buffer_pct: 0,
    context,
    schedule_plan: { strategy: "efficient", hard_deadline: deadline },
  }) as unknown as ClientQuote;

const ctx = (constraints: ConstraintKey[], budget?: number): ProposalContext => ({
  constraints,
  requirements_complete: true,
  deal_breakers: dealBreakersFor(null, constraints, budget ?? null),
});

/** Every combination, in the order the request lists them. */
const ALL_COMBOS: ConstraintKey[][] = [
  [],
  ["time"],
  ["scope"],
  ["cost"],
  ["time", "scope"],
  ["time", "cost"],
  ["scope", "cost"],
  ["time", "scope", "cost"],
];

test.describe("rules (pure)", () => {
  test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "pure — once"));

  test("any combination is stored and read back; the first cut's single choice maps onto it", () => {
    for (const c of ALL_COMBOS) expect(constraintsOf({ context: { constraints: c } })).toEqual(c);
    expect(constraintsOf({ context: { constraints: ["cost", "time", "cost"] as ConstraintKey[] } })).toEqual(["time", "cost"]);
    expect(constraintsOf({ context: null })).toBeNull(); // never asked: plans as before
    expect(constraintsOf({ context: {} })).toBeNull();
    expect(constraintsOf({ context: { constraint: "all" } })).toEqual(["time", "scope", "cost"]);
    expect(constraintsOf({ context: { constraint: "none" } })).toEqual([]);
    expect(constraintsOf({ context: { constraint: "cost" } })).toEqual(["cost"]);
    expect(constraintLabel(["time", "cost"])).toBe("Time + Cost");
    expect(constraintLabel([])).toBe("None");
  });

  test("who gets each task: Time alone = Fastest; any other mix = Best-fit (Fastest fallback with Time); None = the pick", () => {
    const expected: Record<string, string | null> = {
      "": null,
      time: "quick",
      scope: "efficient",
      cost: "efficient",
      "time,scope": "efficient",
      "time,cost": "efficient",
      "scope,cost": "efficient",
      "time,scope,cost": "efficient",
    };
    for (const c of ALL_COMBOS) expect(constraintStrategy(c), c.join(",")).toBe(expected[c.join(",")]);
    expect(ALL_COMBOS.filter((c) => timeFallback(c))).toEqual([["time", "scope"], ["time", "cost"], ["time", "scope", "cost"]]);
  });

  test("deal-breakers: Time locks Deadline, Cost locks Budget cap; the rest are kept", () => {
    expect(lockedDealBreakers(["time", "cost"])).toEqual(["deadline", "budget"]);
    expect(lockedDealBreakers(["scope"])).toEqual([]);
    const db = { picked: ["deadline", "compliance"] as ("deadline" | "compliance")[], must_haves: "SSO" };
    const scope = dealBreakersFor(db, ["scope"]);
    expect(scope.picked).toEqual(["compliance"]); // unticking Time drops its deadline block
    expect(scope.must_haves).toBe("SSO");
    expect(dealBreakersFor(null, ["time", "cost"], 5000)).toMatchObject({ picked: ["deadline", "budget"], budget_cap: 5000 });
  });

  test("scope gate: blocks until 'all requirements' is Yes, in any combination with Scope", () => {
    for (const c of ALL_COMBOS) {
      const q = QUOTE({ constraints: c, requirements_complete: false });
      expect(scopeGateBlocks(q), c.join(",")).toBe(c.includes("scope"));
    }
    expect(scopeGateBlocks(QUOTE({ constraints: ["scope", "cost"], requirements_complete: true }))).toBe(false);
    expect(scopeGateBlocks(QUOTE(null))).toBe(false);
    expect(requirementsUnclearLocked(QUOTE({ constraints: ["time", "scope"], requirements_complete: true }))).toBe(true);
    expect(requirementsUnclearLocked(QUOTE({ constraints: ["cost"], requirements_complete: true }))).toBe(false);
  });

  test("no conflict when every selected constraint holds — for all 8 combinations", () => {
    const lines = [line("a", 10, 2)]; // $1,500
    for (const c of ALL_COMBOS) {
      const check = checkConstraints(QUOTE(ctx(c, 2000), lines, "2027-06-30"), "2027-06-01");
      expect(check.failing, c.join(",")).toEqual([]);
      expect(check.conflict).toBe(false);
      expect(conflictHeadline(check)).toBeNull();
    }
  });

  test("conflicts come from the actual numbers and name the constraints involved", () => {
    const lines = [line("a", 10, 2)]; // $1,500
    const late = "2027-07-10"; // deadline 2027-06-30
    const run = (c: ConstraintKey[], budget: number, launch: string) =>
      checkConstraints(QUOTE(ctx(c, budget), lines, "2027-06-30"), launch);

    // Time + Scope: the full scope can't be finished by the deadline.
    const ts = run(["time", "scope"], 0, late);
    expect(ts).toMatchObject({ failing: ["time"], involved: ["time", "scope"], conflict: true });
    expect(ts.time?.lateDays).toBe(10);
    expect(ts.reasons[0]).toMatch(/full scope can't be finished before the deadline: it launches Jul 10, 2027, 10 days after Jun 30, 2027/);
    expect(conflictHeadline(ts)).toBe("Conflict: Time + Scope");

    // Scope + Cost: every requirement costs more than the budget.
    const sc = run(["scope", "cost"], 1000, "2027-06-01");
    expect(sc).toMatchObject({ failing: ["cost"], involved: ["scope", "cost"], conflict: true });
    expect(sc.reasons[0]).toBe("Delivering every requirement costs $1,500, $500 over the $1,000 budget.");

    // Time + Cost, both missed.
    const tc = run(["time", "cost"], 1000, late);
    expect(tc).toMatchObject({ failing: ["time", "cost"], involved: ["time", "cost"], conflict: true });

    // All three: only the ones really missed (+ Scope, which rules out cutting work).
    const all = run(["time", "scope", "cost"], 2000, late);
    expect(all).toMatchObject({ failing: ["time"], involved: ["time", "scope"], conflict: true });
    expect(run(["time", "scope", "cost"], 1000, late).involved).toEqual(["time", "scope", "cost"]);

    // Time + Cost with only the deadline missed is NOT a conflict between them: cutting work helps both.
    const t = run(["time", "cost"], 2000, late);
    expect(t).toMatchObject({ failing: ["time"], involved: ["time"], conflict: false });
    expect(conflictHeadline(t)).toBe("Time isn't met");

    // Missing inputs are not conflicts (the deal-breakers ask for them).
    const blank = checkConstraints(QUOTE(ctx(["time", "cost"]), lines, null), late);
    expect(blank.failing).toEqual([]);
    expect(blank.time?.ok).toBeNull();
    expect(blank.cost?.ok).toBeNull();
  });

  test("Level 1 only where the catalog rates the work Level 1 — never custom or Level 2 work", () => {
    // Catalog 1 (Hero Section) is rated Level 1; catalog 3 (Testimonials Slider-Dynamic) Level 2.
    const lines = [line("raised", 4, 2, 1), line("needs-l2", 8, 2, 3), line("custom", 5, 2, null), line("l1", 2, 1, 1)];
    const q = QUOTE(ctx(["cost"], 100), lines);
    const c = levelOneCandidates(q, RATES)!;
    expect(c.lowered).toEqual(["raised"]);
    expect(c.line_items.find((l) => l.id === "raised")).toMatchObject({ level: 1, rate: 100 });
    expect(c.line_items.find((l) => l.id === "needs-l2")).toMatchObject({ level: 2, rate: 150 });
    expect(c.line_items.find((l) => l.id === "custom")).toMatchObject({ level: 2 });
    expect(c.saving).toBe(200); // 4 h × $50
    expect(levelOneCandidates(QUOTE(null, [line("x", 8, 2, 3)]), RATES)).toBeNull();
  });

  test("alternatives: a priority hides what would change it; fixed ones need the client's approval", () => {
    expect(alternativeAllowed("new-deadline", "time")).toBe(false);
    expect(alternativeAllowed("phase2", "scope")).toBe(false);
    expect(alternativeAllowed("new-budget", "cost")).toBe(false);
    expect(alternativeAllowed("level1", "cost")).toBe(true);
    for (const k of ["level1", "phase2", "new-deadline", "new-budget"] as const) expect(alternativeAllowed(k, "all")).toBe(true);
    expect(needsClientApproval("phase2", ["time", "cost"])).toBe(false); // scope isn't fixed
    expect(needsClientApproval("phase2", ["scope"])).toBe(true);
    expect(needsClientApproval("new-deadline", ["time"])).toBe(true);
    expect(needsClientApproval("new-budget", ["cost"])).toBe(true);
    expect(revisedBudget(1501)).toBe(1600);

    const deps = [line("a", 1, 1), { ...line("b", 1, 1), depends_on: ["a"] }] as ProposalLineItem[];
    expect(withoutLines(deps, ["a"])).toEqual([{ ...line("b", 1, 1), depends_on: [] }]);
    expect(quotePricing(QUOTE(null, withoutLines([line("a", 10, 2), line("b", 2, 1)], ["a"]))).grandAmount).toBe(200);
  });

  test("Esther: told the constraints when drafting, and they're saved on her estimate", () => {
    expect(constraintPrompt(null)).toBe("");
    expect(constraintPrompt([])).toBe("");
    const p = constraintPrompt(["time", "scope", "cost"]);
    expect(p).toMatch(/^Project constraints \(Time \+ Scope \+ Cost\)/);
    expect(p).toContain("never trim");
    expect(p).toContain("never shrink hours");
    expect(constraintPrompt(["cost"])).not.toContain("- Time:");

    const answers = (constraint: ConfirmedAnswers["constraint"]) =>
      ({
        title: "T", client_name: "", platform: "wordpress", primary_goal: null, starting_point: "new", current_url: "",
        regulated_industry: false, regulated_type: null, start_date: "", hard_deadline: "2027-05-01", review_days: 3,
        blackout: false, blackout_notes: "", extra: {}, constraint,
      }) as ConfirmedAnswers;
    const draft = { lines: [], assumptions: [], open_questions: [], requirements_unclear: false } as unknown as DraftResult;
    const meta = {} as EstherDraftMeta;

    expect(schedulePlanFromAnswers(answers({ keys: ["time"], requirements_complete: null, strategy: null })).strategy).toBe("quick");
    expect(schedulePlanFromAnswers(answers({ keys: ["time", "cost"], requirements_complete: null, strategy: null })).strategy).toBe("efficient");
    expect(schedulePlanFromAnswers(answers({ keys: [], requirements_complete: null, strategy: "quick" })).strategy).toBe("quick");
    expect(schedulePlanFromAnswers(answers(null)).strategy).toBe("efficient"); // older saved answers
    const saved = contextFromAnswers(answers({ keys: ["scope", "cost"], requirements_complete: true, strategy: null }), draft, meta);
    expect(saved).toMatchObject({ constraints: ["scope", "cost"], requirements_complete: true });
    expect(contextFromAnswers(answers(null), draft, meta).constraints).toBeUndefined();
  });

  test("new-estimate dialog: lists what the ticked constraints still need", () => {
    const base = { constraints: null, deadline: "", budget: null, requirementsComplete: null, strategy: null } as const;
    expect(constraintAnswersMissing(base)).toEqual(["the project's constraints"]);
    expect(constraintAnswersMissing({ ...base, constraints: ["time"] })).toEqual(["the client's deadline"]);
    expect(constraintAnswersMissing({ ...base, constraints: ["time"], deadline: "2027-03-01" })).toEqual([]);
    // Today is fine, yesterday isn't.
    expect(constraintAnswersMissing({ ...base, constraints: ["time"], deadline: "2027-03-01" }, "2027-03-01")).toEqual([]);
    expect(constraintAnswersMissing({ ...base, constraints: ["time"], deadline: "2027-02-28" }, "2027-03-01")).toEqual([
      "a deadline that hasn't passed",
    ]);
    expect(constraintAnswersMissing({ ...base, constraints: ["cost"], budget: 0 })).toEqual(["the client's budget"]);
    expect(constraintAnswersMissing({ ...base, constraints: ["scope"], requirementsComplete: false })).toEqual([]);
    expect(constraintAnswersMissing({ ...base, constraints: [] })).toEqual(["Best-fit or Fastest"]);
    expect(constraintAnswersMissing({ ...base, constraints: ["time", "scope", "cost"] })).toEqual([
      "the client's deadline",
      "the client's budget",
      "whether you have all the requirements",
    ]);
  });
});

// ── The UI, live (Zoho lookup mocked; everything it creates is deleted) ────

const e = env();
const sbUrl = (e.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
const sbKey = e.SUPABASE_SERVICE_ROLE_KEY || "";
const svc = { apikey: sbKey, Authorization: `Bearer ${sbKey}` };
const PREFIX = "[E2E] constraint";

type Row = {
  context: ProposalContext;
  schedule_plan: Record<string, unknown>;
  requirements_unclear: boolean;
  line_items: ProposalLineItem[];
};
async function row(id: string): Promise<Row> {
  const r = await fetch(
    `${sbUrl}/rest/v1/proposals?id=eq.${id}&select=context,schedule_plan,requirements_unclear,line_items`,
    { headers: svc },
  );
  return ((await r.json()) as Row[])[0];
}

async function startNewEstimate(page: Page, title: string) {
  await page.route("**/api/zoho/accounts**", (r) =>
    r.fulfill({
      json: r.request().url().includes("contactsOf")
        ? { contacts: [] }
        : { accounts: [{ id: "e2e-constraint-acc", name: "Constraint Co", phone: null, website: null, city: null, owner: null, webUrl: null, deals: [] }] },
    }),
  );
  await page.goto("/proposals");
  await waitForApp(page);
  await page.getByRole("button", { name: /^new estimate$/i }).first().click();
  const chooser = page.getByTestId("estimate-chooser");
  if (await chooser.count()) await chooser.getByRole("button", { name: /build it myself/i }).click();
  const dialog = page.getByRole("dialog", { name: "New estimate" });
  await dialog.getByLabel("Estimate title").fill(title);
  await dialog.locator("#quote-client").click();
  const lookup = page.getByRole("dialog", { name: /find the client in zoho/i });
  await lookup.getByText("Constraint Co").first().click();
  await page.getByRole("button", { name: /use the company only/i }).click();
  await dialog.getByRole("radio", { name: /straight to line items/i }).click();
  return dialog;
}

async function openedId(page: Page) {
  await page.waitForURL(/\/proposals\/[0-9a-f-]{36}/, { timeout: 20_000 });
  return page.url().match(/\/proposals\/([0-9a-f-]{36})/)![1];
}

test.describe("live", () => {
  test.skip(!sbUrl || !sbKey, "needs the live database");
  test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "desktop only"));
  test.afterAll(async () => {
    if (!sbUrl || !sbKey) return;
    await fetch(`${sbUrl}/rest/v1/proposals?title=like.${encodeURIComponent(PREFIX)}*`, { method: "DELETE", headers: svc });
  });

  test("Time + Scope + Cost ticked together: Create waits for each one's answer; saved and locked", async ({ page }) => {
    test.setTimeout(90_000);
    const dialog = await startNewEstimate(page, `${PREFIX} all ${Date.now()}`);
    const create = dialog.getByRole("button", { name: /create and open/i });
    await expect(create).toBeDisabled();

    await dialog.getByRole("checkbox", { name: /^time/i }).click();
    await dialog.getByRole("checkbox", { name: /^scope/i }).click();
    await dialog.getByRole("checkbox", { name: /^cost/i }).click();
    await expect(dialog.getByText(/still needed:.*deadline.*budget.*requirements/i)).toBeVisible();
    await expect(create).toBeDisabled();
    await dialog.getByLabel("Client's deadline").fill("2020-01-15");
    await expect(dialog.getByTestId("deadline-past")).toBeVisible();
    await expect(dialog.getByTestId("constraint-missing")).toContainText("a deadline that hasn't passed");
    await expect(dialog.getByRole("button", { name: /create and open/i })).toBeDisabled();
    // The first possible day is a rush job: it waits for the tick.
    await dialog.getByLabel("Client's deadline").fill((await dialog.getByLabel("Client's deadline").getAttribute("min"))!);
    await expect(dialog.getByTestId("constraint-missing")).toContainText("rush job");
    await dialog.getByTestId("deadline-rush").getByRole("checkbox").click();
    await expect(dialog.getByTestId("constraint-missing")).not.toContainText("rush job");
    await dialog.getByLabel("Client's deadline").fill("2035-06-29");
    await dialog.getByLabel("Client's budget").fill("50000");
    await dialog.getByRole("radio", { name: /^yes$/i }).click();
    await expect(create).toBeEnabled();
    await create.click();

    const id = await openedId(page);
    await expect.poll(async () => (await row(id))?.context?.constraints ?? null).toEqual(["time", "scope", "cost"]);
    const r = await row(id);
    expect(r.context.requirements_complete).toBe(true);
    expect(r.context.deal_breakers?.picked).toEqual(expect.arrayContaining(["deadline", "budget"]));
    expect(r.context.deal_breakers?.budget_cap).toBe(50000);
    expect(r.schedule_plan.hard_deadline).toBe("2035-06-29");
    expect(r.schedule_plan.strategy).toBe("efficient");

    await page.getByRole("tab", { name: /^setup/i }).click();
    const card = page.getByTestId("project-constraint-card");
    await expect(card.getByRole("checkbox", { name: /^time/i })).toBeChecked();
    await expect(card.getByRole("checkbox", { name: /^cost/i })).toBeChecked();
    await expect(page.locator("#deal-breaker-deadline")).toBeDisabled();
    await expect(page.locator("#deal-breaker-budget")).toBeDisabled();

    await page.getByRole("tab", { name: /^adjust/i }).click();
    await expect(page.getByTestId("strategy-by-constraint")).toContainText("Time + Scope + Cost");
    await expect(page.locator("#requirements-unclear")).toBeDisabled();
  });

  test("a real conflict: reasons, a priority, alternatives — and a client-approved change re-checks it", async ({ page }) => {
    test.setTimeout(120_000);
    const dialog = await startNewEstimate(page, `${PREFIX} conflict ${Date.now()}`);
    await dialog.getByRole("checkbox", { name: /^scope/i }).click();
    await dialog.getByRole("checkbox", { name: /^cost/i }).click();
    await dialog.getByLabel("Client's budget").fill("100");
    await dialog.getByRole("radio", { name: /^yes$/i }).click();
    await dialog.getByRole("button", { name: /create and open/i }).click();
    const id = await openedId(page);

    // One priced line ($1,500) — way over a $100 budget. Nothing is lowered automatically.
    await fetch(`${sbUrl}/rest/v1/proposals?id=eq.${id}`, {
      method: "PATCH",
      headers: { ...svc, "Content-Type": "application/json" },
      // No risk buffer, so the price is exactly the line's $1,500.
      body: JSON.stringify({ line_items: [{ ...line("e2e-a", 10, 2, 1), title: "Hero Section" }], risk_buffer_pct: 0 }),
    });
    await page.reload();
    await waitForApp(page);
    await page.getByRole("tab", { name: /^review/i }).click();

    const check = page.getByTestId("constraint-check");
    await expect(check).toContainText("Conflict: Scope + Cost");
    await expect(check.getByTestId("constraint-reasons")).toContainText(
      "Delivering every requirement costs $1,500, $1,400 over the $100 budget.",
    );
    expect((await row(id)).line_items[0].level).toBe(2);

    // Alternatives wait for a priority; keeping the scope hides "phase 2".
    await expect(check.getByTestId("constraint-alternatives")).toHaveCount(0);
    await check.getByRole("radio", { name: /keep the scope/i }).click();
    const alts = check.getByTestId("constraint-alternatives");
    await expect(alts.locator('[data-alternative="phase2"]')).toHaveCount(0);
    await expect(alts.locator('[data-alternative="level1"]')).toContainText("saves $500");
    await expect(alts.locator('[data-alternative="new-budget"]')).toContainText("$1,500");

    // The client agrees a new budget — documented approval required.
    await alts.locator('[data-alternative="new-budget"]').getByRole("button", { name: /record approval/i }).click();
    const approve = page.getByRole("dialog", { name: /agreed a new budget/i });
    const save = approve.getByRole("button", { name: /save new budget/i });
    await expect(save).toBeDisabled();
    await approve.getByLabel("Approved by (at the client)").fill("Pat Client");
    await approve.getByLabel("How").selectOption("Email");
    await approve.getByLabel("Note").fill("Approved by email");
    await save.click();

    await expect(check).toContainText("Project constraints met: Scope + Cost");
    const r = await row(id);
    expect(r.context.deal_breakers?.budget_cap).toBe(1500);
    expect(r.context.constraint_changes?.[0]).toMatchObject({
      kind: "budget",
      from: "$100",
      to: "$1,500",
      client_contact: "Pat Client",
      method: "Email",
      note: "Approved by email",
    });
  });

  test("Scope with requirements missing: no line items until Yes (no override)", async ({ page }) => {
    test.setTimeout(90_000);
    const dialog = await startNewEstimate(page, `${PREFIX} scope ${Date.now()}`);
    await dialog.getByRole("checkbox", { name: /^scope/i }).click();
    await dialog.getByRole("radio", { name: /^no$/i }).click();
    await expect(dialog.getByTestId("scope-gate-note")).toBeVisible();
    await dialog.getByRole("button", { name: /create and open/i }).click();

    const id = await openedId(page);
    await page.getByRole("tab", { name: /line items/i }).click();
    const gate = page.getByTestId("scope-gate");
    await expect(gate).toBeVisible();
    await gate.getByRole("button", { name: /yes, we have all the requirements/i }).click();
    await expect(gate).toHaveCount(0);
    await expect.poll(async () => (await row(id))?.context?.requirements_complete ?? null).toBe(true);
  });
});
