import { differenceInCalendarDays, format, parseISO } from "date-fns";

import { formatAmount, quotePricing } from "@/lib/constants/proposal-estimator";
import { contextOf } from "@/lib/discovery/context-inputs";
import { scheduleInputsOf } from "@/lib/discovery/schedule-inputs";
import type { ClientQuote } from "@/types/proposal.types";

/**
 * Deal-breakers (decided 2026-12-18): what the client won't move on, ticked
 * per estimate before it's built — on Setup, or on Esther's first screen.
 * Stored in `proposals.context.deal_breakers` (jsonb, no migration).
 *
 * A ticked one that isn't met blocks Send to Zoho (fix it, or untick it on
 * Setup); Esther is told about them before she drafts. Pure, so Setup, Before
 * you send, the Send to Zoho gate and the tests read the same rules.
 */
export const DEAL_BREAKER_KEYS = ["deadline", "budget", "must_haves", "compliance", "other"] as const;
export type DealBreakerKey = (typeof DEAL_BREAKER_KEYS)[number];

export type DealBreakers = {
  picked: DealBreakerKey[];
  /** Budget cap in dollars — the most the client will pay. */
  budget_cap?: number | null;
  /** What can't move to a phase 2, in the coordinator's words. */
  must_haves?: string;
  other?: string;
};

export const DEAL_BREAKER_INFO: Record<DealBreakerKey, { label: string; hint: string }> = {
  deadline: { label: "Deadline", hint: "The launch date can't move." },
  budget: { label: "Budget cap", hint: "The price can't go over an amount." },
  must_haves: { label: "Must-have features", hint: "Things that can't move to a phase 2." },
  compliance: { label: "Compliance", hint: "Industry rules must be met (healthcare, finance, legal…)." },
  other: { label: "Other", hint: "Anything else that would end the deal." },
};

export type DealBreakerStatus = {
  key: DealBreakerKey;
  label: string;
  /** false = not met (blocks Send to Zoho); true = met; null = nothing to measure. */
  ok: boolean | null;
  text: string;
  /** Where the fix is. */
  fix: "setup" | "adjust";
};

const day = (iso: string) => format(parseISO(iso), "MMM d, yyyy");

/**
 * Each ticked deal-breaker, checked against the estimate. `launch` is the
 * people plan's launch day (ISO) — `useQuoteSchedule().finish` — or null when
 * nothing is planned yet.
 */
export function dealBreakerStatus(
  quote: ClientQuote,
  launch: string | null,
): DealBreakerStatus[] {
  const db = quote.context?.deal_breakers;
  if (!db?.picked.length) return [];
  return DEAL_BREAKER_KEYS.filter((k) => db.picked.includes(k)).map((key) => {
    const label = DEAL_BREAKER_INFO[key].label;
    const s = (ok: boolean | null, text: string, fix: DealBreakerStatus["fix"] = "setup") => ({ key, label, ok, text, fix });
    switch (key) {
      case "deadline": {
        const deadline = scheduleInputsOf(quote).hardDeadline;
        if (!deadline) return s(false, "No deadline date set yet.", "adjust");
        if (!launch) return s(null, `Must launch by ${day(deadline)}. No launch date planned yet.`, "adjust");
        const late = differenceInCalendarDays(parseISO(launch), parseISO(deadline));
        return late > 0
          ? s(false, `Launches ${day(launch)}, ${late} day${late === 1 ? "" : "s"} after the deadline (${day(deadline)}).`, "adjust")
          : s(true, `Launches ${day(launch)}, meets the deadline (${day(deadline)}).`, "adjust");
      }
      case "budget": {
        const cap = db.budget_cap ?? 0;
        if (!(cap > 0)) return s(false, "No budget amount entered yet.");
        const price = quotePricing(quote).grandAmount;
        return price > cap
          ? s(false, `${formatAmount(price)} is ${formatAmount(price - cap)} over the ${formatAmount(cap)} cap.`)
          : s(true, `${formatAmount(price)}, within the ${formatAmount(cap)} cap.`);
      }
      case "must_haves":
        return db.must_haves?.trim() ? s(null, db.must_haves.trim()) : s(false, "List the must-haves.");
      case "compliance":
        return contextOf(quote).regulated_industry
          ? s(null, "Compliance review is part of the estimate.")
          : s(false, "Mark the regulated industry under Project context, so the compliance review is priced.");
      case "other":
        return db.other?.trim() ? s(null, db.other.trim()) : s(false, "Describe it.");
    }
  });
}

/** The ticked deal-breakers in a few plain lines — Esther's draft prompt. */
export function dealBreakersPrompt(db: DealBreakers | null | undefined, hardDeadline: string): string {
  if (!db?.picked.length) return "";
  const out: string[] = [];
  for (const k of DEAL_BREAKER_KEYS) {
    if (!db.picked.includes(k)) continue;
    if (k === "deadline") out.push(`- Deadline: the site must be live by ${hardDeadline || "the client's deadline"}. The date can't move.`);
    if (k === "budget" && db.budget_cap) out.push(`- Budget cap: the price can't go over ${formatAmount(db.budget_cap)}.`);
    if (k === "must_haves" && db.must_haves?.trim()) out.push(`- Must-haves (can't move to a phase 2): ${db.must_haves.trim()}`);
    if (k === "compliance") out.push("- Compliance: the industry's rules must be met; include the compliance work.");
    if (k === "other" && db.other?.trim()) out.push(`- Other: ${db.other.trim()}`);
  }
  return out.join("\n");
}
