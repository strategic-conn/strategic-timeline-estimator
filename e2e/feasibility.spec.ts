import { expect, test } from "@playwright/test";

import { checkFeasibility, floorOf, isRush, outlookOf, rushBefore, whatIfQuote, type WhatIfInput } from "../lib/estimator/feasibility";
import { constraintAnswersMissing } from "../lib/estimator/constraints";
import { constraintRisks, estherPreRunReview } from "../lib/estimator/pre-run-review";
import { DEFAULT_HOURLY_RATES } from "../lib/pricing/hourly-rates";
import type { ClientQuote } from "../types/proposal.types";

/** Can the deadline / budget be met at all, before Esther spends tokens. Pure. */

test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "pure — once"));

const input: WhatIfInput = { platform: "wordpress", rates: DEFAULT_HOURLY_RATES, strategy: "quick" };
const hoursOf = (q: ClientQuote) => q.line_items.reduce((s, l) => s + l.hours, 0);
/** A stand-in plan: launches on Jan <hours> 2027, months rolling over. */
const forecast = (q: ClientQuote) => new Date(Date.UTC(2027, 0, Math.round(hoursOf(q)))).toISOString().slice(0, 10);

test("the what-if quote holds the hours asked for, priced at today's rates", () => {
  for (const h of [2, 15, 40, 135, 1000]) expect(hoursOf(whatIfQuote(h, input))).toBeCloseTo(h, 5);
  expect(floorOf(input, forecast)).toEqual({ hours: 1, price: 100, launch: "2027-01-01" });
});

test("100 rough hours become a 70-130 range", () => {
  const o = outlookOf(100, input, forecast);
  expect([o.low!.hours, o.high!.hours]).toEqual([70, 130]);
  expect(o.low!.price).toBeLessThan(o.high!.price);
  const small = outlookOf(3, input, forecast);
  expect([small.low!.hours, small.high!.hours]).toEqual([2, 4]);
  // No figure (an older saved reading): only the floor is judged.
  for (const none of [0, null, undefined, NaN]) expect(outlookOf(none, input, forecast).low).toBeNull();
});

test("a limit is impossible, missed, tight or fine", () => {
  const o = outlookOf(100, input, forecast); // floor Jan 1 · low Mar 11 · high May 10
  const time = (deadline: string) => checkFeasibility(o, { deadline });
  expect(time("2026-12-31")).toMatchObject({ time: "impossible", blocks: true, impossible: true });
  expect(time("2027-01-01")).toMatchObject({ time: "misses", blocks: true, impossible: false });
  expect(time("2027-03-11")).toMatchObject({ time: "tight", blocks: false });
  expect(time("2027-05-10")).toMatchObject({ time: "ok", blocks: false, messages: [] });
  const cost = (budget: number) => checkFeasibility(o, { budget }).cost;
  expect([cost(99), cost(100), cost(o.low!.price), cost(o.high!.price)]).toEqual(["impossible", "misses", "tight", "ok"]);
  expect(checkFeasibility(o, {})).toMatchObject({ time: null, cost: null, blocks: false });
});

test("the New-estimate dialog refuses what the smallest job can't meet", () => {
  const floor = { launch: "2027-01-20", price: 200 };
  const a = { constraints: ["time", "cost"] as ("time" | "cost")[], deadline: "2027-01-19", budget: 199, requirementsComplete: null, strategy: null };
  expect(constraintAnswersMissing(a, "2027-01-01", floor)).toEqual([
    "a deadline that can be met (Jan 20, 2027 at the earliest)",
    "a budget that covers the smallest job ($200)",
  ]);
  expect(constraintAnswersMissing({ ...a, deadline: "2027-01-20", budget: 200 }, "2027-01-01", floor)).toEqual([]);
});

test("going on anyway is on the list the coordinator confirms", () => {
  const none = { value: null, source: "none" as const };
  const r = estherPreRunReview({
    scan: { requirements: [1, 2, 3], platform: none, starting_point: none, regulated_industry: none, start_date: none, hard_deadline: none, review_days: none, blackout: none, questions: [] },
    answers: { platform: "wordpress", starting_point: "new", regulated_industry: false, regulated_type: null, start_date: "2027-01-01", hard_deadline: "2027-01-02", review_days: 3, blackout: false, blackout_notes: "", extra: {}, skipped: [] },
    labels: {},
    constraints: [],
    outlook: ["It can't be live by Jan 2, 2027."],
  });
  expect(r.risks).toContain("Rough estimate: It can't be live by Jan 2, 2027.");
});

test("under 7 working days is a rush job: weekends and holidays don't count", () => {
  // Thu Dec 31 2026: Jan 1 is a holiday, so 7 working days is Tue Jan 12.
  const before = rushBefore(new Date(2026, 11, 31));
  expect(before).toBe("2027-01-12");
  expect(isRush("2027-01-11", before)).toBe(true);
  expect(isRush("2027-01-12", before)).toBe(false);
  expect(isRush("", before)).toBe(false);
  expect(isRush("2027-01-11", null)).toBe(false); // team not loaded: no verdict
  expect(constraintRisks(["time"], { deadline: "2027-01-11", rushBefore: before })[0]).toContain("Rush job");
  expect(constraintRisks(["time"], { deadline: "2027-01-12", rushBefore: before }).join()).not.toContain("Rush job");
});
