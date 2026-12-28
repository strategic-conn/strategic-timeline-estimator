import { expect, test } from "@playwright/test";

import { isCustomLine, missingRoleLine, needsDevConfirm, sendBlockers, sendChecks } from "../lib/estimator/send-checks";
import { missingRequired } from "../lib/discovery/unresolved";
import { NEW_ESTIMATE_ADDONS } from "../lib/constants/proposal-estimator";
import type { ClientQuote, ProposalLineItem } from "../types/proposal.types";

/**
 * The "Before you send" rules (2026-11-12): custom lines need a developer's
 * confirmation, and a line-items-only estimate is checked for what the
 * questionnaire would have covered. Pure — no browser, no live data.
 */
const LINE = (over: Partial<ProposalLineItem> = {}): ProposalLineItem => ({
  id: Math.random().toString(36).slice(2),
  title: "Custom widget",
  module: null,
  category_id: null,
  catalog_id: null,
  base_hours: 8,
  tier: "basic",
  quantity: 1,
  hours: 8,
  depends_on: [],
  ...over,
});

const QUOTE = (over: Partial<ClientQuote> = {}): ClientQuote =>
  ({
    id: "q",
    title: "Q",
    platform: "wordpress",
    status: "draft",
    requirements_unclear: false,
    line_items: [],
    addons: { ...NEW_ESTIMATE_ADDONS },
    discovery: null,
    context: null,
    ...over,
  }) as unknown as ClientQuote;

const ids = (q: ClientQuote) => sendChecks(q).map((c) => c.id);

test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "pure — once"));

test("only a titled custom line with hours needs a developer, until confirmed", () => {
  expect(needsDevConfirm(LINE())).toBe(true);
  expect(needsDevConfirm(LINE({ hours_confirmed: true }))).toBe(false);
  expect(needsDevConfirm(LINE({ catalog_id: 12 }))).toBe(false); // from the catalog
  expect(needsDevConfirm(LINE({ module: "Development" }))).toBe(false); // from the questionnaire
  expect(needsDevConfirm(LINE({ title: "  " }))).toBe(false); // the blank starter row
  expect(isCustomLine(LINE({ module: "Homepage - Standard" }))).toBe(true); // a catalog MODULE name isn't a phase
});

test("a bare line-items estimate gets every check; each fix clears its own", () => {
  const bare = QUOTE({ line_items: [LINE()] });
  expect(ids(bare)).toEqual(["dev-hours", "no-pm", "no-qa", "no-assumptions", "no-content-seo"]);

  const fixed = QUOTE({
    line_items: [LINE({ hours_confirmed: true }), LINE({ title: "SEO setup", catalog_id: 40 })],
    addons: { ...NEW_ESTIMATE_ADDONS, pm_enabled: true, qa_enabled: true },
    context: { assumptions: ["Client supplies all copy"] },
  });
  expect(ids(fixed)).toEqual([]);
  // A Project Manager / QA Tester LINE counts as much as the add-on.
  const byLines = QUOTE({
    line_items: [
      LINE({ hours_confirmed: true, responsible: "Project Manager", level: 1, title: "Kickoff & planning" }),
      LINE({ hours_confirmed: true, responsible: "QA Tester", level: 1, title: "Browser testing" }),
    ],
  });
  expect(ids(byLines)).not.toContain("no-pm");
  expect(ids(byLines)).not.toContain("no-qa");
});

test("PM / QA fixes add a LINE sized like the add-on, and adding it clears the check", () => {
  // 40 h of build (a 16 h Advanced line counts 24) + an existing 6 h PM line,
  // which is not part of the build basis.
  const lines = [
    LINE({ base_hours: 16, tier: "advanced", hours_confirmed: true }),
    LINE({ base_hours: 16, hours_confirmed: true }),
  ];
  const pm = missingRoleLine(lines, "Project Manager");
  expect(pm).toMatchObject({ title: "Project management", base_hours: 4, responsible: "Project Manager", level: 1, hours_confirmed: true });
  const qa = missingRoleLine([...lines, LINE({ base_hours: 6, responsible: "Project Manager" })], "QA Tester");
  expect(qa).toMatchObject({ title: "QA & testing", base_hours: 8, responsible: "QA Tester" });
  expect(missingRoleLine([LINE({ base_hours: 2 })], "Project Manager").base_hours).toBe(1); // min 1 h

  const q = QUOTE({ line_items: lines });
  const checks = sendChecks(q);
  for (const id of ["no-pm", "no-qa"] as const) {
    const c = checks.find((x) => x.id === id)!;
    expect(c.fix).toBe("add-line");
    q.line_items.push(LINE({ ...c.line, id: id }));
  }
  expect(ids(q)).not.toContain("no-pm");
  expect(ids(q)).not.toContain("no-qa");
});

test("a guided estimate is only checked for custom hours; an approved one for nothing", () => {
  const guided = QUOTE({ discovery: {} as never, line_items: [LINE()] });
  expect(ids(guided)).toEqual(["dev-hours"]);
  expect(ids(QUOTE({ status: "approved", line_items: [LINE()] }))).toEqual([]);
});

test("Send to Zoho is blocked by a task nobody can take and by blank required answers (revision 1)", () => {
  type Planned = { title: string; assigneeName: string | null; reason: string };
  const staffed: Planned = { title: "Homepage", assigneeName: "Ana", reason: "IT L2" };
  const nobody: Planned = { title: "Checkout", assigneeName: null, reason: "Nobody holds IT Level 2 — assign manually" };
  const keys = (q: ClientQuote, planned: Planned[] | null) =>
    sendBlockers(q, [], planned).map((b) => b.key);

  const lines = QUOTE({ line_items: [LINE()] });
  expect(keys(lines, [staffed])).toEqual([]);
  expect(keys(lines, null)).toEqual([]); // not planned yet = not judged
  const [b] = sendBlockers(lines, [], [staffed, nobody]);
  expect(b).toMatchObject({ key: "unstaffed", fix: "adjust", title: "1 task nobody can take" });
  expect(b.text).toContain("Checkout (Nobody holds IT Level 2");

  // Guided: blank required answers block until each is answered, assumed or skipped.
  const guided = QUOTE({ discovery: { platform: "wordpress" } as never, line_items: [LINE()] });
  expect(keys(guided, [staffed])).toEqual(["required"]);
  const skipped = Object.fromEntries(
    missingRequired(guided.discovery!).map((q) => [q.id, { kind: "skipped" as const, by: "D", at: "2026-12-21" }]),
  );
  expect(keys(QUOTE({ ...guided, discovery: { ...guided.discovery!, unresolved: skipped } }), [staffed])).toEqual([]);

  // Deal-breakers lead; an approved quote is never re-judged.
  const deal = { key: "budget", label: "Budget cap", ok: false, text: "Over.", fix: "setup" } as const;
  expect(sendBlockers(lines, [deal], [nobody]).map((x) => x.key)).toEqual(["deal-budget", "unstaffed"]);
  expect(keys(QUOTE({ status: "approved", line_items: [LINE()] }), [nobody])).toEqual([]);
});
