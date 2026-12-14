import { expect, test } from "@playwright/test";

import {
  applyLineChanges,
  cleanReviewLines,
  csvToLines,
  diffLines,
  holdsDiscipline,
  linesToCsv,
  parseCsv,
  requiredDisciplines,
  reviewGate,
  toReviewLines,
  type EstimateReview,
} from "../lib/estimator/review";
import { DEFAULT_HOURLY_RATES } from "../lib/pricing/hourly-rates";
import type { ProposalLineItem } from "../types/proposal.types";

/**
 * Team review of an estimate's hours + the CSV round trip (0056). Pure — no
 * browser, no live data.
 */
const LINE = (over: Partial<ProposalLineItem> = {}): ProposalLineItem => ({
  id: Math.random().toString(36).slice(2),
  title: "Build page",
  module: null,
  category_id: null,
  catalog_id: null,
  base_hours: 8,
  tier: "basic",
  quantity: 1,
  hours: 8,
  depends_on: [],
  responsible: "IT",
  level: 1,
  rate: 100,
  ...over,
});

const REVIEW = (over: Partial<EstimateReview>): EstimateReview => ({
  id: "r",
  proposal_id: "p",
  reviewer_id: "u",
  discipline: "dev",
  status: "accepted",
  request_note: "",
  reply_note: "",
  base_lines: [],
  proposed_lines: [],
  requested_by: null,
  requested_at: "2026-12-15T00:00:00Z",
  submitted_at: null,
  accepted_at: null,
  ...over,
});

test("who must review follows the lines' roles", () => {
  expect(requiredDisciplines([LINE()], "wordpress")).toEqual(["dev"]);
  expect(requiredDisciplines([LINE(), LINE({ responsible: "Creative" })], "wordpress")).toEqual([
    "dev",
    "creative",
  ]);
  expect(requiredDisciplines([LINE({ responsible: "Project Manager" })], "wordpress")).toEqual([]);
  expect(holdsDiscipline(["Creative|Level 2"], "creative")).toBe(true);
  expect(holdsDiscipline(["IT|Level 1"], "creative")).toBe(false);
});

test("the gate opens only when every discipline has an accepted review and none is open", () => {
  const lines = [LINE(), LINE({ responsible: "Creative" })];
  expect(reviewGate([], lines, "wordpress").ok).toBe(false);
  expect(reviewGate([REVIEW({})], lines, "wordpress").missing).toEqual(["creative"]);
  const both = [REVIEW({}), REVIEW({ id: "c", discipline: "creative" })];
  expect(reviewGate(both, lines, "wordpress").ok).toBe(true);
  // A review still with someone holds it, even when another is accepted.
  expect(reviewGate([...both, REVIEW({ id: "x", status: "pending" })], lines, "wordpress").ok).toBe(false);
  // Nothing to review → nothing required.
  expect(reviewGate([], [LINE({ responsible: "Project Manager" })], "wordpress").ok).toBe(true);
});

test("reviewer lines carry no price", () => {
  const [l] = toReviewLines([LINE({ rate: 120 })], "wordpress");
  expect(Object.keys(l)).not.toContain("rate");
  expect(JSON.stringify(l)).not.toContain("120");
});

test("diff + apply: edits, adds and removes onto the CURRENT lines, keeping the creator's edits", () => {
  const a = LINE({ id: "a", title: "Home" });
  const b = LINE({ id: "b", title: "About", depends_on: ["a"] });
  const c = LINE({ id: "c", title: "Contact", depends_on: ["b"] });
  const base = toReviewLines([a, b, c], "wordpress");
  const proposed = base
    .filter((l) => l.id !== "b")
    .map((l) => (l.id === "a" ? { ...l, base_hours: 12, hours: 12 } : l));
  proposed.push({ ...base[0], id: "", title: "Checkout", base_hours: 6, hours: 6 });
  const changes = diffLines(base, proposed);
  expect(changes.updated.map((u) => u.id)).toEqual(["a"]);
  expect(changes.added.map((l) => l.title)).toEqual(["Checkout"]);
  expect(changes.removed.map((l) => l.id)).toEqual(["b"]);

  // Meanwhile the creator renamed Contact; that survives.
  const current = [a, b, { ...c, title: "Contact us" }];
  const next = applyLineChanges(current, changes, "wordpress", DEFAULT_HOURLY_RATES, ["dev"]);
  expect(next.map((l) => l.title)).toEqual(["Home", "Contact us", "Checkout"]);
  expect(next[0].hours).toBe(12);
  expect(next[1].depends_on).toEqual([]); // "b" is gone
  expect(next.every((l) => l.hours_confirmed)).toBe(true);
  expect(next[2].id).not.toBe("");
  expect(next[2].rate).toBeGreaterThan(0);
});

test("a role change re-snapshots the rate; an unchanged role keeps the old one", () => {
  const a = LINE({ id: "a", rate: 77 });
  const base = toReviewLines([a], "wordpress");
  const same = applyLineChanges([a], diffLines(base, [{ ...base[0], base_hours: 10 }]), "wordpress", DEFAULT_HOURLY_RATES);
  expect(same[0].rate).toBe(77);
  const moved = applyLineChanges(
    [a],
    diffLines(base, [{ ...base[0], responsible: "Creative", level: 2 }]),
    "wordpress",
    DEFAULT_HOURLY_RATES,
  );
  expect(moved[0].rate).not.toBe(77);
});

test("CSV round trip: unchanged file = no changes; edits come back by ID", () => {
  const base = toReviewLines(
    [LINE({ id: "a", title: 'Hero, "big"', module: "Home" }), LINE({ id: "b", title: "Footer", quantity: 2, hours: 16 })],
    "wordpress",
  );
  const csv = linesToCsv(base);
  const same = csvToLines(csv, base);
  expect(same.errors).toEqual([]);
  const none = diffLines(base, same.lines);
  expect(none.updated.length + none.added.length + none.removed.length).toBe(0);

  // Edit Footer's TOTAL only, drop Hero, add a row with no ID.
  const rows = parseCsv(csv);
  rows[2][8] = "20";
  const edited = [rows[0], rows[2], ["", "Shop", "Cart", "IT", "2", "Advanced", "1", "4", ""]]
    .map((r) => r.map((c) => (/[",]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(","))
    .join("\n");
  const back = csvToLines(edited, base);
  expect(back.errors).toEqual([]);
  const ch = diffLines(base, back.lines);
  expect(ch.removed.map((l) => l.id)).toEqual(["a"]);
  expect(ch.updated[0].after.base_hours).toBe(10); // 20 total ÷ qty 2
  expect(ch.added[0]).toMatchObject({ title: "Cart", level: 2, tier: "advanced", hours: 6 });
});

test("bad input is refused with a reason", () => {
  expect(cleanReviewLines([{ title: "", base_hours: 1 }]).errors[0]).toMatch(/no name/);
  expect(cleanReviewLines([{ title: "X", base_hours: -1 }]).errors[0]).toMatch(/hours/);
  expect(cleanReviewLines([{ title: "X", base_hours: 1, responsible: "CEO" }]).errors[0]).toMatch(/role/);
  expect(csvToLines("a,b\n1,2", []).errors[0]).toMatch(/estimate CSV/);
});
