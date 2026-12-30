import { format, parseISO } from "date-fns";

import { groupAssumptions } from "@/lib/estimator/assumption-groups";
import { hasCost, hasScope, hasTime } from "@/lib/estimator/constraints";
import { RUSH_WORKING_DAYS, isRush } from "@/lib/estimator/feasibility";
import type { ConstraintKey } from "@/types/proposal.types";
import { scopeAssumptions } from "@/lib/discovery/engine";
import { assumedAssumptions, unresolvedRows } from "@/lib/discovery/unresolved";
import { splitAssumed, statementFor, type StatedQuestion } from "@/lib/esther/estimate/statements";
import type { DiscoveryProject, RiskFlag } from "@/types/discovery.types";

/**
 * Risks & assumptions, shown BEFORE an estimate is built (decided 2026-12-21).
 * Esther's draft costs tokens and Generate line items replaces the lines, so
 * the coordinator first sees everything the estimate will rest on that nobody
 * is sure of — guesses, "not sure" answers, skipped questions — and the risks
 * the answers raise, then confirms they've seen it. The confirmation is logged
 * (`ReviewAck`: who, when, and the list they saw). Pure:
 * `e2e/pre-run-review.spec.ts`.
 *
 * Esther's list also carries what her rough estimate says about the deadline and
 * budget (`lib/estimator/feasibility.ts`). The real check needs real hours:
 * Review → Project constraints, after the build.
 */

export interface PreRunReview {
  /** What the estimate will take as given without anyone having confirmed it. */
  assumptions: string[];
  /** The coordinator's answers to Esther's questions, as statements: confirmed, but the estimate rests on them too. */
  answers?: string[];
  /** What could make the estimate wrong, or the project harder than it looks. */
  risks: string[];
}

/** The log: who confirmed, when, and exactly what they were shown. */
export interface ReviewAck extends PreRunReview {
  by: string;
  at: string;
}

const day = (iso: string) => {
  try {
    return format(parseISO(iso), "MMM d, yyyy");
  } catch {
    return iso;
  }
};

const money = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** What the ticked constraints add, for both paths. */
export function constraintRisks(
  keys: ConstraintKey[] | null | undefined,
  { deadline, budget, rushBefore }: { deadline?: string | null; budget?: number | null; rushBefore?: string | null } = {},
): string[] {
  const list = keys ?? [];
  const out: string[] = [];
  if (isRush(deadline, rushBefore))
    out.push(
      `Rush job: the deadline (${day(deadline!)}) is less than ${RUSH_WORKING_DAYS} working days away. Normal client reviews alone could push the launch past it.`,
    );
  if (hasTime(list) && hasScope(list) && hasCost(list))
    out.push("Time, scope and budget are all fixed — there is no room to absorb a surprise. Any change needs the client's approval.");
  if (hasTime(list))
    out.push(
      deadline
        ? `The deadline (${day(deadline)}) is fixed. If the estimate misses it, you'll choose what gives after it's built.`
        : "The deadline is fixed but no date is set yet.",
    );
  if (hasCost(list))
    out.push(
      budget
        ? `The budget (${money(budget)}) is fixed. If the estimate goes over, you'll choose what gives after it's built.`
        : "The budget is fixed but no amount is set yet.",
    );
  if (hasScope(list)) out.push("The scope is fixed: every requirement must be priced, and nothing can move to a later phase without the client's approval.");
  return out;
}

// ── Esther ────────────────────────────────────────────────────────────────

type Sourced<T> = { value: T; source: "document" | "guess" | "none" };

export interface EstherReviewInput {
  /** What Esther read (only the parts this needs). */
  scan: {
    requirements: unknown[];
    platform: Sourced<string | null>;
    starting_point: Sourced<string | null>;
    regulated_industry: Sourced<boolean | null>;
    start_date: Sourced<string | null>;
    hard_deadline: Sourced<string | null>;
    review_days: Sourced<number | null>;
    blackout: Sourced<boolean | null>;
    questions: (StatedQuestion & { affects?: string })[];
  };
  /** The coordinator's answers as they stand. */
  answers: {
    platform: string | null;
    starting_point: string | null;
    regulated_industry: boolean | null;
    regulated_type: string | null;
    start_date: string | null;
    hard_deadline: string | null;
    review_days: number | null;
    blackout: boolean | null;
    blackout_notes: string;
    extra: Record<string, string>;
    skipped: string[];
  };
  /** Display labels for the answer values ("WordPress", "Replacing their current website"). */
  labels: Partial<Record<"platform" | "starting_point", string>>;
  constraints: ConstraintKey[] | null;
  budget?: number | null;
  /** Where the rough estimate misses, or barely meets, the deadline or budget. */
  outlook?: string[];
  /** A deadline before this day is a rush job (`rushBefore`). */
  rushBefore?: string | null;
}

const GUESS_LABEL: Record<string, string> = {
  platform: "Platform",
  starting_point: "Starting point",
  regulated_industry: "Regulated industry",
  start_date: "Start date",
  hard_deadline: "Deadline",
  review_days: "Client review time",
  blackout: "Blackout periods",
};

export function estherPreRunReview(i: EstherReviewInput): PreRunReview {
  const { scan, answers: a } = i;
  const assumptions: string[] = [];
  const risks: string[] = [];
  const answered: string[] = [];

  // Her guesses the coordinator kept as they were: nobody has confirmed them.
  const shown = (k: keyof typeof GUESS_LABEL): string => {
    const v = a[k as keyof typeof a];
    if (k === "platform" || k === "starting_point") return i.labels[k] ?? String(v);
    if (typeof v === "boolean") return v ? "Yes" : "No";
    if (k === "review_days") return `${v} working day${v === 1 ? "" : "s"}`;
    if (k === "start_date" || k === "hard_deadline") return v ? day(String(v)) : k === "start_date" ? "As soon as approved" : "No fixed deadline";
    return String(v);
  };
  for (const k of Object.keys(GUESS_LABEL) as (keyof typeof GUESS_LABEL)[]) {
    const f = scan[k as keyof EstherReviewInput["scan"]] as Sourced<unknown>;
    const v = a[k as keyof typeof a];
    if (f?.source === "guess" && v !== null && String(v) === String(f.value ?? ""))
      assumptions.push(`${GUESS_LABEL[k]}: ${shown(k)} (Esther's guess — not in the document)`);
  }
  if (a.start_date === "") assumptions.push("Work starts as soon as the estimate is approved (no start date given).");
  if (a.hard_deadline === "" && !hasTime(i.constraints)) assumptions.push("No fixed deadline.");

  for (const q of scan.questions) {
    const given = a.extra[q.id]?.trim();
    if (given) {
      const { answer, assumed } = splitAssumed(given);
      (assumed ? assumptions : answered).push(statementFor(q, answer));
      continue;
    }
    if (a.skipped.includes(q.id)) {
      risks.push(`Skipped: "${q.question}" — marked as not changing the hours or dates.`);
      continue;
    }
    assumptions.push(
      q.suggested.trim()
        ? statementFor(q, q.suggested)
        : `${q.question} — not sure; Esther will assume an answer.`,
    );
  }

  risks.push(...(i.outlook ?? []).map((m) => `Rough estimate: ${m}`));
  if (scan.requirements.length < 3)
    risks.push(
      `The document lists only ${scan.requirements.length} requirement${scan.requirements.length === 1 ? "" : "s"}, so the estimate may miss work the client expects.`,
    );
  if (a.regulated_industry)
    risks.push(`Regulated industry${a.regulated_type ? ` (${a.regulated_type})` : ""}: a compliance review adds time, and its findings can add work.`);
  if (a.starting_point === "replace")
    risks.push("Replacing a live website: content moves, redirects and old integrations often hide extra work.");
  if (a.starting_point === "change")
    risks.push("Changes to a live site: the existing code and setup are unknown until a developer looks.");
  if (a.blackout) risks.push(`Blackout periods${a.blackout_notes.trim() ? ` (${a.blackout_notes.trim()})` : ""}: work or reviews pause, which pushes the launch.`);
  risks.push(...constraintRisks(i.constraints, { deadline: a.hard_deadline, budget: i.budget, rushBefore: i.rushBefore }));

  return { assumptions, answers: answered, risks };
}

// ── Questionnaire (Generate line items) ───────────────────────────────────

export function guidedPreRunReview(
  p: DiscoveryProject,
  flags: RiskFlag[],
  constraints: ConstraintKey[] | null,
  { deadline, budget, rushBefore }: { deadline?: string | null; budget?: number | null; rushBefore?: string | null } = {},
): PreRunReview {
  const assumed = assumedAssumptions(p);
  // The generated "still to confirm" lines (minus the assumed ones, listed already).
  const toConfirm = (groupAssumptions(scopeAssumptions(p)).find((g) => g.id === "confirm")?.items ?? []).filter(
    (x) => !assumed.some((s) => s.startsWith(x.split(":")[0])),
  );
  const assumptions = [...assumed, ...toConfirm];
  const risks = [
    ...unresolvedRows(p)
      .filter((r) => r.entry.kind === "skipped")
      .map((r) => `Skipped: "${r.q.label}" — ${r.entry.by} marked it as not changing the hours or dates.`),
    ...flags.map((f) => f.label),
    ...constraintRisks(constraints, { deadline, budget, rushBefore }),
  ];
  return { assumptions, risks };
}

/** Stable key: a changed list needs a fresh confirmation. */
export const reviewKey = (r: PreRunReview) => JSON.stringify([r.assumptions, r.answers ?? [], r.risks]);
