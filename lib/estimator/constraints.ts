import { differenceInCalendarDays, parseISO } from "date-fns";

import { formatAmount, lineAmount, quotePricing } from "@/lib/constants/proposal-estimator";
import { currentRate, roleOf } from "@/lib/pricing/line-pricing";
import type { DealBreakerKey, DealBreakers } from "@/lib/estimator/deal-breakers";
import type { HourlyRate } from "@/lib/pricing/hourly-rates";
import { catalogForPlatform } from "@/lib/proposal-catalog";
import type {
  ClientQuote,
  ConstraintKey,
  ProposalLineItem,
  ScheduleStrategy,
} from "@/types/proposal.types";

/**
 * Project constraints (2026-12-21, revised the same day: NOT mutually
 * exclusive). Any combination of:
 *
 *  - **Time**  — the client has a fixed deadline
 *  - **Scope** — the client has fixed requirements
 *  - **Cost**  — the client has a fixed budget
 *
 * or None. Asked in the New-estimate dialog and on Esther's first screen
 * (required), changeable on Setup until approved. Stored as
 * `proposals.context.constraints` (jsonb, no migration); estimates without it
 * plan exactly as before.
 *
 * The estimate is computed first; a conflict is only reported when the ACTUAL
 * plan / price misses a selected constraint (`checkConstraints`). Nothing is
 * sacrificed automatically: the coordinator picks a priority (or keeps all)
 * and applies one of the alternatives; changing a FIXED deadline, budget or
 * scope needs the client's approval, logged in `context.constraint_changes`.
 *
 * Pure, so the dialog, Esther, Setup, the planner, the gates and the tests
 * share it.
 */
export const CONSTRAINT_KEYS: ConstraintKey[] = ["time", "scope", "cost"];

export const CONSTRAINT_INFO: Record<ConstraintKey, { label: string; hint: string }> = {
  time: { label: "Time", hint: "The client has a fixed deadline." },
  scope: { label: "Scope", hint: "The client has fixed requirements." },
  cost: { label: "Cost", hint: "The client has a fixed budget." },
};

type List = readonly ConstraintKey[] | null | undefined;

export const hasTime = (l: List) => Boolean(l?.includes("time"));
export const hasScope = (l: List) => Boolean(l?.includes("scope"));
export const hasCost = (l: List) => Boolean(l?.includes("cost"));

/** In the fixed order Time, Scope, Cost, without duplicates. */
export const normalizeConstraints = (l: readonly string[]): ConstraintKey[] =>
  CONSTRAINT_KEYS.filter((k) => l.includes(k));

/**
 * The estimate's constraints: `null` = never asked (an estimate from before
 * the question — plans as it always did), `[]` = None. Maps the first cut's
 * single choice (`constraint`: time / scope / cost / all / none).
 */
export function constraintsOf(quote: Pick<ClientQuote, "context">): ConstraintKey[] | null {
  const ctx = quote.context;
  if (!ctx) return null;
  if (Array.isArray(ctx.constraints)) return normalizeConstraints(ctx.constraints);
  const legacy = ctx.constraint;
  if (!legacy) return null;
  if (legacy === "all") return [...CONSTRAINT_KEYS];
  if (legacy === "none") return [];
  return [legacy];
}

/** "Time + Scope", "None". */
export function constraintLabel(l: List): string {
  if (!l?.length) return "None";
  return normalizeConstraints(l).map((k) => CONSTRAINT_INFO[k].label).join(" + ");
}

/**
 * Who gets each task — the existing allocation rules, kept:
 *  - Time alone → Fastest (the deadline is the only thing fixed);
 *  - any other combination → Best-fit (the most skilled people). With Time
 *    among them, the planner switches to Fastest only when Best-fit's launch
 *    misses the deadline (`timeFallback`, in the store) — who does the work
 *    never changes the price, so this costs no other constraint anything;
 *  - None / never asked → null (the coordinator's pick).
 */
export function constraintStrategy(l: List): ScheduleStrategy | null {
  if (!l?.length) return null;
  if (l.length === 1 && l[0] === "time") return "quick";
  return "efficient";
}

/** Best-fit with a Fastest fallback when it would miss the deadline. */
export const timeFallback = (l: List) => hasTime(l) && (l?.length ?? 0) > 1;

/** The deal-breakers the constraints tick and lock (Deadline, Budget cap). */
export function lockedDealBreakers(l: List): DealBreakerKey[] {
  return [...(hasTime(l) ? (["deadline"] as const) : []), ...(hasCost(l) ? (["budget"] as const) : [])];
}

/**
 * The deal-breakers after choosing constraints: Deadline and Budget cap are
 * exactly what the constraints ask for (unticking Time drops the deadline
 * block it added); the others are left as they were.
 */
export function dealBreakersFor(db: DealBreakers | null | undefined, l: List, budget?: number | null): DealBreakers {
  const want = new Set(lockedDealBreakers(l));
  const picked = (db?.picked ?? []).filter((k) => k !== "deadline" && k !== "budget");
  const next: DealBreakers = {
    ...(db ?? { picked: [] }),
    picked: [
      ...(want.has("deadline") ? (["deadline"] as const) : []),
      ...(want.has("budget") ? (["budget"] as const) : []),
      ...picked,
    ],
  };
  if (budget !== undefined) next.budget_cap = budget;
  return next;
}

/**
 * Scope's gate: with Scope fixed, nothing is estimated until the coordinator
 * says every requirement is in hand. No override.
 */
export function scopeGateBlocks(quote: Pick<ClientQuote, "context">): boolean {
  return hasScope(constraintsOf(quote)) && quote.context?.requirements_complete !== true;
}

/** "Requirements not pinned down" is locked off once Scope's "Yes" is given. */
export function requirementsUnclearLocked(quote: Pick<ClientQuote, "context">): boolean {
  return hasScope(constraintsOf(quote)) && quote.context?.requirements_complete === true;
}

/** The fixed budget, or null when none is set. */
export function budgetOf(quote: Pick<ClientQuote, "context">): number | null {
  const cap = quote.context?.deal_breakers?.budget_cap;
  return typeof cap === "number" && cap > 0 ? cap : null;
}

// ── Checking the estimate against its constraints ───────────────────────────

export interface ConstraintCheck {
  selected: ConstraintKey[];
  /** Time: the planned launch against the deadline. `ok` null = can't tell yet (no date or no plan). */
  time: { deadline: string | null; launch: string | null; ok: boolean | null; lateDays: number } | null;
  /** Cost: the price (risk buffer included) against the budget. `ok` null = no budget yet. */
  cost: { budget: number | null; price: number; ok: boolean | null; over: number } | null;
  /** Selected constraints the ACTUAL estimate misses. */
  failing: ConstraintKey[];
  /**
   * The constraints in the conflict: what fails, plus Scope when it's fixed
   * (it rules out cutting work). One = a constraint not met; two or more =
   * a conflict between them, and the coordinator is asked for a priority.
   */
  involved: ConstraintKey[];
  conflict: boolean;
  /** Plain-language reasons, one per failing constraint, with the numbers. */
  reasons: string[];
}

export const shortDay = (iso: string) => {
  const d = parseISO(iso);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

/**
 * Does the actual estimate meet every selected constraint? `launch` is the
 * people plan's launch date (`useQuoteSchedule().finish`). Missing inputs (no
 * deadline / budget yet) are not conflicts — the deal-breakers already ask
 * for them.
 */
export function checkConstraints(quote: ClientQuote, launch: string | null): ConstraintCheck {
  const selected = constraintsOf(quote) ?? [];
  let time: ConstraintCheck["time"] = null;
  let cost: ConstraintCheck["cost"] = null;
  const failing: ConstraintKey[] = [];
  const reasons: string[] = [];
  const scopeFixed = hasScope(selected);

  if (hasTime(selected)) {
    const deadline = quote.schedule_plan?.hard_deadline ?? null;
    const ok = deadline && launch ? launch <= deadline : null;
    const lateDays = ok === false ? differenceInCalendarDays(parseISO(launch!), parseISO(deadline!)) : 0;
    time = { deadline, launch, ok, lateDays };
    if (ok === false) {
      failing.push("time");
      reasons.push(
        `${scopeFixed ? "The full scope can't be finished before the deadline" : "The plan misses the deadline"}: it launches ${shortDay(launch!)}, ${lateDays} day${lateDays === 1 ? "" : "s"} after ${shortDay(deadline!)}.`,
      );
    }
  }
  if (hasCost(selected)) {
    const budget = budgetOf(quote);
    const price = quotePricing(quote).grandAmount;
    const ok = budget == null ? null : price <= budget;
    const over = ok === false ? price - budget! : 0;
    cost = { budget, price, ok, over };
    if (ok === false) {
      failing.push("cost");
      reasons.push(
        `${scopeFixed ? "Delivering every requirement" : "The estimate"} costs ${formatAmount(price)}, ${formatAmount(over)} over the ${formatAmount(budget!)} budget.`,
      );
    }
  }
  const involved = failing.length ? normalizeConstraints([...failing, ...(scopeFixed ? ["scope"] : [])]) : [];
  return { selected, time, cost, failing, involved, conflict: involved.length >= 2, reasons };
}

/** "Conflict: Time + Scope" / "Cost isn't met", or null when every constraint holds. */
export function conflictHeadline(check: ConstraintCheck): string | null {
  if (!check.failing.length) return null;
  if (!check.conflict) return `${CONSTRAINT_INFO[check.failing[0]].label} isn't met`;
  return `Conflict: ${constraintLabel(check.involved)}`;
}

// ── Alternatives ────────────────────────────────────────────────────────────

export type AlternativeKind = "level1" | "phase2" | "new-deadline" | "new-budget";

/**
 * Lines at Level 2 whose catalog task is rated Level 1 — the only lines that
 * may move to Level 1 without risking quality (the catalog says Level 1 can do
 * it). Custom lines and tasks the catalog rates Level 2 are never touched.
 * Returns the lowered lines and the saving, or null when there are none.
 */
export function levelOneCandidates(
  quote: ClientQuote,
  rates: HourlyRate[],
): { line_items: ProposalLineItem[]; lowered: string[]; saving: number } | null {
  const catalog = new Map(catalogForPlatform(quote.platform).map((c) => [c.id, c]));
  const unclear = quote.requirements_unclear;
  const lowered: string[] = [];
  const line_items = quote.line_items.map((li) => {
    const role = roleOf(li);
    const row = li.catalog_id != null ? catalog.get(li.catalog_id) : undefined;
    if (!li.title.trim() || role?.level !== 2 || row?.level !== 1) return li;
    lowered.push(li.id);
    return { ...li, level: 1 as const, rate: currentRate(rates, { responsible: role.responsible, level: 1 }) };
  });
  if (!lowered.length) return null;
  const before = quote.line_items.reduce((s, li) => s + lineAmount(li, unclear), 0);
  const after = line_items.reduce((s, li) => s + lineAmount(li, unclear), 0);
  const saving = before - after;
  return saving > 0 ? { line_items, lowered, saving } : null;
}

/** Lines moved to a phase 2: removed from the estimate, with dependencies on them dropped. */
export function withoutLines(lines: ProposalLineItem[], ids: readonly string[]): ProposalLineItem[] {
  const gone = new Set(ids);
  return lines
    .filter((li) => !gone.has(li.id))
    .map((li) =>
      li.depends_on?.some((d) => gone.has(d)) ? { ...li, depends_on: li.depends_on.filter((d) => !gone.has(d)) } : li,
    );
}

/** A budget the current price fits, rounded up to the next $100. */
export const revisedBudget = (price: number) => Math.ceil(price / 100) * 100;

/**
 * Which alternatives a priority allows: protecting a constraint hides the
 * alternatives that would change it. "all" (or no priority) shows every one.
 */
export function alternativeAllowed(kind: AlternativeKind, priority: ConstraintKey | "all" | null | undefined): boolean {
  if (priority === "time") return kind !== "new-deadline";
  if (priority === "scope") return kind !== "phase2";
  if (priority === "cost") return kind !== "new-budget";
  return true;
}

/** Changing this needs the client's approval: it's one of the fixed constraints. */
export function needsClientApproval(kind: Exclude<AlternativeKind, "level1">, l: List): boolean {
  if (kind === "new-deadline") return hasTime(l);
  if (kind === "new-budget") return hasCost(l);
  return hasScope(l);
}

// ── Asking ──────────────────────────────────────────────────────────────────

/** What the New-estimate dialog / Esther's first screen still needs. `today` (yyyy-MM-dd): a deadline before it is refused. */
export function constraintAnswersMissing(a: {
  constraints: readonly ConstraintKey[] | null;
  deadline: string;
  budget: number | null;
  requirementsComplete: boolean | null;
  strategy: ScheduleStrategy | null;
}, today = "", floor?: { launch: string | null; price: number } | null): string[] {
  if (!a.constraints) return ["the project's constraints"];
  const out: string[] = [];
  if (hasTime(a.constraints) && !/^\d{4}-\d{2}-\d{2}$/.test(a.deadline)) out.push("the client's deadline");
  else if (hasTime(a.constraints) && a.deadline < today) out.push("a deadline that hasn't passed");
  else if (hasTime(a.constraints) && floor?.launch && a.deadline < floor.launch)
    out.push(`a deadline that can be met (${shortDay(floor.launch)} at the earliest)`);
  if (hasCost(a.constraints) && !(a.budget && a.budget > 0)) out.push("the client's budget");
  else if (hasCost(a.constraints) && floor && a.budget! < floor.price)
    out.push(`a budget that covers the smallest job ($${floor.price.toLocaleString("en-US")})`);
  if (hasScope(a.constraints) && a.requirementsComplete === null) out.push("whether you have all the requirements");
  if (!a.constraints.length && !a.strategy) out.push("Best-fit or Fastest");
  return out;
}

/**
 * What Esther is told when she drafts (the deadline and budget themselves
 * travel as deal-breakers). Empty for None / never asked.
 */
export function constraintPrompt(l: List): string {
  if (!l?.length) return "";
  const out: string[] = [];
  if (hasTime(l)) out.push("- Time: the client has a fixed deadline. Size the work so it can launch by then.");
  if (hasScope(l))
    out.push(
      "- Scope: the client has fixed requirements. Cover each one fully with its own lines; never trim or merge one away. The coordinator confirmed all the requirements are in.",
    );
  if (hasCost(l))
    out.push("- Cost: the client has a fixed budget. Price the work lean, with Level 2 roles only where the work needs them.");
  return `Project constraints (${constraintLabel(l)}) — fixed by the client:
${out.join("\n")}
Estimate honestly: never shrink hours below what the work needs just to fit. If the constraints likely can't all be met together, say so in an open question naming which one is at risk and what could move to a phase 2; the coordinator resolves it with the client.`;
}
