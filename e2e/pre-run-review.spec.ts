import { quoteStatements, statementFor, unworded, withWording } from "../lib/esther/estimate/statements";
import { expect, test } from "@playwright/test";

import { createEmptyDiscoveryProject } from "../lib/discovery/constants";
import { DISCOVERY_QUESTIONS } from "../lib/discovery/questions";
import { assumeAnswer, skipAnswer } from "../lib/discovery/unresolved";
import {
  constraintRisks,
  estherPreRunReview,
  guidedPreRunReview,
  reviewKey,
  type EstherReviewInput,
} from "../lib/estimator/pre-run-review";
import type { DiscoveryProject } from "../types/discovery.types";

/**
 * Risks & assumptions shown and confirmed BEFORE an estimate is built
 * (2026-12-21): Esther's draft and Generate line items. Pure rules here; the
 * live flows are in esther-estimate.spec.ts and unresolved-answers.spec.ts.
 */
test.skip(({ isMobile }) => isMobile, "pure rules — run once");

const s = <T,>(value: T, source: "document" | "guess" | "none" = "document") => ({ value, source });

const input = (over: Partial<EstherReviewInput["answers"]> = {}, scanOver: Partial<EstherReviewInput["scan"]> = {}): EstherReviewInput => ({
  scan: {
    requirements: [{}, {}, {}, {}],
    platform: s<string | null>("wordpress"),
    starting_point: s<string | null>("new"),
    regulated_industry: s<boolean | null>(false),
    start_date: s<string | null>("2027-01-04"),
    hard_deadline: s<string | null>(null, "none"),
    review_days: s<number | null>(3),
    blackout: s<boolean | null>(false),
    questions: [
      { id: "Q1", question: "How many products?", suggested: "Up to 10", affects: "hours", kind: "choice", options: ["Up to 10", "10 to 30"], statements: ["The store covers up to 10 products.", "The store covers 10 to 30 products.", "Number of products: {answer}."] },
    ],
    ...scanOver,
  },
  answers: {
    platform: "wordpress",
    starting_point: "new",
    regulated_industry: false,
    regulated_type: null,
    start_date: "2027-01-04",
    hard_deadline: "2027-03-01",
    review_days: 3,
    blackout: false,
    blackout_notes: "",
    extra: { Q1: "20" },
    skipped: [],
    ...over,
  },
  labels: { platform: "WordPress", starting_point: "Brand-new website" },
  constraints: [],
});

test("a clean, fully answered brief has nothing to flag", () => {
  expect(estherPreRunReview(input())).toEqual({ assumptions: [], answers: ["Number of products: 20."], risks: [] });
});

test("answers to Esther's questions are listed; an assumed one is not confirmed", () => {
  const assumed = estherPreRunReview(input({ extra: { Q1: "Up to 10 (assumed, not confirmed)" } }));
  expect(assumed.answers).toEqual([]);
  expect(assumed.assumptions).toEqual(["The store covers up to 10 products."]);
  // The quote gets the same sentences; an unsure one is marked, a skipped one left out.
  const q = input().scan.questions;
  expect(quoteStatements(q, { Q1: "10 to 30" })).toEqual(["The store covers 10 to 30 products."]);
  expect(quoteStatements(q, {})).toEqual(["The store covers up to 10 products (to confirm)"]);
  expect(quoteStatements(q, {}, ["Q1"])).toEqual([]);
  // An older saved reading has no wording: the answer alone, unless it needs the question.
  const old = { id: "Q1", question: "Is checkout needed?", suggested: "" };
  expect([statementFor(old, "Results only"), statementFor(old, "No")]).toEqual(["Results only", "Is checkout needed? No"]);
  expect(quoteStatements([old], { Q1: "No" })).toEqual([]);
  // Changing an answer asks for the confirmation again.
  expect(reviewKey(estherPreRunReview(input({ extra: { Q1: "21" } })))).not.toBe(reviewKey(estherPreRunReview(input())));
});

test("an older reading is worded once: the given answer, then any other answer", () => {
  const old = { id: "Q1", question: "Add-to-cart, or only results?", suggested: "", kind: "choice", options: ["Results only", "Full checkout"] };
  const asked = [{ id: "Q1", question: old.question, answer: "Results only for now" }];
  const reply = [
    {
      id: "Q1",
      said: "The calculator will show results only for now.",
      statements: ["The calculator will show results only.", "The calculator will include a full checkout.", "Add-to-cart is not included.", "The calculator will handle checkout as follows: {answer}."],
    },
  ];
  expect(unworded([old])).toHaveLength(1);
  const [q] = withWording([old], asked, reply);
  expect(unworded([q])).toHaveLength(0);
  expect(statementFor(q, "Results only for now")).toBe("The calculator will show results only for now.");
  expect(statementFor(q, "Full checkout")).toBe("The calculator will include a full checkout.");
  expect(statementFor(q, "No")).toBe("Add-to-cart is not included.");
  expect(statementFor(q, "Ask for a quote.")).toBe("The calculator will handle checkout as follows: Ask for a quote.");
  // A different question under the same id (another document was read) is left alone.
  expect(withWording([{ ...old, question: "How many pages?" }], asked, reply)[0]).not.toHaveProperty("said");
});

test("guesses kept as-is, not-sure and skipped questions are listed", () => {
  const r = estherPreRunReview(
    input({ extra: {}, start_date: "" }, { platform: s<string | null>("wordpress", "guess") }),
  );
  expect(r.assumptions).toContain("Platform: WordPress (Esther's guess — not in the document)");
  expect(r.assumptions).toContain("The store covers up to 10 products.");
  expect(r.assumptions.join(" ")).toContain("as soon as the estimate is approved");

  // A guess the coordinator changed is their answer, not a guess.
  const changed = estherPreRunReview(input({ platform: "shopify" }, { platform: s<string | null>("wordpress", "guess") }));
  expect(changed.assumptions.join(" ")).not.toContain("Esther's guess");

  const skipped = estherPreRunReview(input({ extra: {}, skipped: ["Q1"] }));
  expect(skipped.risks[0]).toContain('Skipped: "How many products?"');
});

test("risky answers and constraints become risks", () => {
  const r = estherPreRunReview({
    ...input({ regulated_industry: true, regulated_type: "healthcare", starting_point: "replace", blackout: true, blackout_notes: "December" }, { requirements: [{}] }),
    constraints: ["time", "scope", "cost"],
    budget: 12000,
  });
  const all = r.risks.join("\n");
  expect(all).toContain("only 1 requirement");
  expect(all).toContain("Regulated industry (healthcare)");
  expect(all).toContain("Replacing a live website");
  expect(all).toContain("Blackout periods (December)");
  expect(all).toContain("all fixed");
  expect(all).toContain("Mar 1, 2027");
  expect(all).toContain("$12,000");
  expect(constraintRisks([])).toEqual([]);
  expect(constraintRisks(["cost"])[0]).toContain("no amount is set");
});

test("the questionnaire: assumed answers, skips, risk flags", () => {
  const q = (id: string) => DISCOVERY_QUESTIONS.find((x) => x.id === id)!;
  let p = { ...createEmptyDiscoveryProject(), platform: "wordpress", id: "d", created_at: "", updated_at: "" } as DiscoveryProject;
  p = assumeAnswer(p, q("total_pages"), "Ana", "2026-12-21T00:00:00Z");
  p = skipAnswer(p, q("hosting_environment"), "Ana", "2026-12-21T00:00:00Z");
  const r = guidedPreRunReview(p, [{ label: "First-time client", points: 2 }], ["time"], { deadline: "2027-02-01" });
  expect(r.assumptions.filter((a) => a.startsWith("Total Pages"))).toHaveLength(1); // not listed twice
  expect(r.risks.join("\n")).toContain("Ana marked it as not changing");
  expect(r.risks).toContain("First-time client");
  expect(r.risks.join("\n")).toContain("Feb 1, 2027");
});

test("a changed list needs a fresh confirmation", () => {
  const a = estherPreRunReview(input());
  const b = estherPreRunReview(input({ regulated_industry: true }));
  expect(reviewKey(a)).toBe(reviewKey(estherPreRunReview(input())));
  expect(reviewKey(a)).not.toBe(reviewKey(b));
});
