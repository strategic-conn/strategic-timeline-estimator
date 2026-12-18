import { expect, test } from "@playwright/test";

import { analyzeDiscovery } from "../lib/discovery";
import { createEmptyDiscoveryProject } from "../lib/discovery/constants";
import { contextOf, withQuoteAnswers } from "../lib/discovery/context-inputs";
import {
  DISCOVERY_QUESTIONS,
  DISCOVERY_SECTIONS,
  SETUP_SECTION,
} from "../lib/discovery/questions";
import type { DiscoveryProject } from "../types/discovery.types";
import type { ClientQuote } from "../types/proposal.types";

/**
 * Goal, starting point and regulated industry moved from questionnaire section 1 to
 * Setup (2026-11-12, `proposals.context`), and section 7's leftovers merged
 * into section 1. Pure: no browser, no live data.
 */
const DISC = (over: Partial<DiscoveryProject> = {}) =>
  ({
    ...createEmptyDiscoveryProject(),
    id: "d",
    platform: "wordpress",
    total_pages: 8,
    unique_templates: 3,
    created_at: "",
    updated_at: "",
    ...over,
  }) as DiscoveryProject;

const QUOTE = (over: Partial<ClientQuote> = {}): ClientQuote =>
  ({
    id: "q1",
    title: "Q",
    platform: "wordpress",
    status: "draft",
    requirements_unclear: false,
    line_items: [],
    addons: {},
    discovery: null,
    ...over,
  }) as unknown as ClientQuote;

test.beforeEach(({}, info) => test.skip(info.project.name !== "desktop", "pure — once"));

test("Setup wins, the old questionnaire answer is the fallback, the platform's goal beats both", () => {
  const discovery = DISC({ primary_goal: "lead_gen", starting_point: "replace", current_url: "https://old.example" });
  // Nothing on Setup yet: an existing guided estimate keeps its answers.
  expect(contextOf(QUOTE({ discovery }))).toMatchObject({
    primary_goal: "lead_gen",
    starting_point: "replace",
    is_redesign: true,
    current_url: "https://old.example",
  });
  // Set on Setup: that is the answer.
  expect(
    contextOf(QUOTE({ discovery, context: { primary_goal: "brand_awareness", starting_point: "new" } })),
  ).toMatchObject({ primary_goal: "brand_awareness", starting_point: "new", is_redesign: false });
  // Shopify implies e-commerce, whatever was stored (the goal is hidden there).
  expect(contextOf(QUOTE({ platform: "shopify" as never, context: { primary_goal: "lead_gen" } })).primary_goal).toBe(
    "ecommerce",
  );
});

test("an old redesign yes/no reads as Replacing / Brand-new; a new estimate starts blank", () => {
  // Saved before the question was three-way: no starting_point key at all.
  const old = (is_redesign: boolean) => {
    const { starting_point: _, ...d } = DISC({ is_redesign });
    return d as DiscoveryProject;
  };
  expect(contextOf(QUOTE({ discovery: old(true) })).starting_point).toBe("replace");
  expect(contextOf(QUOTE({ discovery: old(false) })).starting_point).toBe("new");
  expect(contextOf(QUOTE({ context: { is_redesign: true } })).starting_point).toBe("replace");
  // Setup's old yes beats a questionnaire attached later.
  expect(contextOf(QUOTE({ discovery: DISC(), context: { is_redesign: true } })).starting_point).toBe("replace");
  expect(contextOf(QUOTE({ discovery: DISC() })).starting_point).toBe("");
  expect(contextOf(QUOTE()).starting_point).toBe("");
});

test("Replacing adds the site audit; small changes drop the new-site setup", () => {
  const discovery = DISC();
  const analyze = (q: ClientQuote) => analyzeDiscovery(withQuoteAnswers(q.discovery!, q)).estimate;
  const tasks = (q: ClientQuote) => analyze(q).phases.flatMap((p) => p.tasks.map((t) => t.name));
  const plain = QUOTE({ discovery, context: { starting_point: "new" } });
  const replace = QUOTE({ discovery, context: { starting_point: "replace", current_url: "https://x.example" } });
  const change = QUOTE({ discovery, context: { starting_point: "change", current_url: "https://x.example" } });

  const disc = (q: ClientQuote) => analyze(q).phases.find((p) => p.id === "discovery")!.mid;
  expect(disc(replace)).toBeGreaterThan(disc(plain));
  expect(tasks(replace)).toContain("Existing site audit");
  expect(tasks(change)).not.toContain("Existing site audit");

  for (const t of ["Development setup & architecture", "Platform setup", "DNS / SSL configuration"]) {
    expect(tasks(plain)).toContain(t);
    expect(tasks(change)).not.toContain(t);
  }
  expect(analyze(change).total.mid).toBeLessThan(analyze(plain).total.mid);
  expect(analyze(change).assumptions.join(" ")).toContain("Changes to the live site https://x.example");
});

test("the questionnaire is 7 steps and never asks what Setup asks", () => {
  expect(DISCOVERY_SECTIONS.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 8]);
  expect(DISCOVERY_SECTIONS[0].title).toBe("Client & Context");
  const setupIds = DISCOVERY_QUESTIONS.filter((q) => q.section === SETUP_SECTION).map((q) => q.id);
  expect(setupIds).toEqual(
    expect.arrayContaining(["primary_goal", "starting_point", "current_url", "regulated_industry", "regulated_type"]),
  );
  // Stakeholders and first-time client moved into section 1.
  const s1 = DISCOVERY_QUESTIONS.filter((q) => q.section === 1).map((q) => q.id);
  expect(s1).toEqual(expect.arrayContaining(["stakeholder_count", "first_time_client"]));
  expect(DISCOVERY_QUESTIONS.some((q) => q.section === 7)).toBe(false);
});
