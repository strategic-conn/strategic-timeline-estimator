import {
  DEFAULT_ADDONS,
  lineEffectiveHours,
  quoteIsFrozen,
} from "@/lib/constants/proposal-estimator";
import { PHASE_META } from "@/lib/discovery/constants";
import { missingRequired, unresolvedRows } from "@/lib/discovery/unresolved";
import type { DealBreakerStatus } from "@/lib/estimator/deal-breakers";
import type { ClientQuote, ProposalLineItem } from "@/types/proposal.types";

/**
 * What to check before an estimate goes to the client — chiefly for an
 * estimate built straight from line items, which never got the questionnaire's
 * risk score, phase hours or assumptions (decided 2026-11-12, with the
 * New-estimate "how do you want to scope it?" choice).
 *
 * Pure, so the Review card, the Send to Zoho dialog and the tests all read the
 * same rules. `sendChecks` are prompts; `sendBlockers` (below) are the gates.
 */

const GUIDED_PHASE_LABELS = new Set(Object.values(PHASE_META).map((m) => m.label));

/**
 * A line somebody typed: not picked from the catalog (`catalog_id`) and not
 * generated from the questionnaire (a guided line's `module` is a phase label).
 * Its hours are a guess until a developer confirms them.
 */
export function isCustomLine(li: Pick<ProposalLineItem, "catalog_id" | "module">): boolean {
  return li.catalog_id == null && !(li.module && GUIDED_PHASE_LABELS.has(li.module));
}

/** A titled custom line with hours that nobody has confirmed yet. */
export function needsDevConfirm(
  li: Pick<ProposalLineItem, "catalog_id" | "module" | "title" | "hours" | "hours_confirmed">,
): boolean {
  return isCustomLine(li) && Boolean(li.title.trim()) && li.hours > 0 && li.hours_confirmed !== true;
}

export type SendCheck = {
  id: "dev-hours" | "unresolved" | "no-pm" | "no-qa" | "no-assumptions" | "no-content-seo";
  /** warn = probably wrong if sent as is; info = worth a look, often fine. */
  tone: "warn" | "info";
  title: string;
  detail: string;
  /** Where the fix is: an editor tab, or "add-line" = add `line` in one click. */
  fix: "lines" | "guided" | "adjust" | "review" | "add-line";
  fixLabel: string;
  /** For "add-line": the line item the fix adds. */
  line?: Partial<ProposalLineItem>;
};

/**
 * The PM / QA line a line-items-only estimate is missing, sized like the
 * add-on it replaces: its percentage (PM 10 %, QA 20 %) of the build hours —
 * every line's own-tier hours except Project Manager work. A LINE, not the
 * add-on (decided 2026-11-19): a line has a role, so the planner gives it to
 * a person like any other task; an add-on is only a price. Half-hours, min 1.
 */
export function missingRoleLine(
  lines: ProposalLineItem[],
  role: "Project Manager" | "QA Tester",
): Partial<ProposalLineItem> {
  const basis = lines
    .filter((li) => li.responsible !== "Project Manager")
    .reduce((sum, li) => sum + lineEffectiveHours(li, false), 0);
  const pct = role === "Project Manager" ? DEFAULT_ADDONS.pm_pct : DEFAULT_ADDONS.qa_pct;
  return {
    title: role === "Project Manager" ? "Project management" : "QA & testing",
    base_hours: Math.max(1, Math.round(((basis * pct) / 100) * 2) / 2),
    responsible: role,
    level: 1,
    // Sized by the workbook's own percentage, not a guess — nothing to confirm.
    hours_confirmed: true,
  };
}

const has = (lines: ProposalLineItem[], test: (li: ProposalLineItem) => boolean) =>
  lines.some((li) => li.title.trim() && test(li));

/**
 * The checks that apply right now. Empty once the estimate is approved or
 * billed (its price is agreed — `quoteIsFrozen`), and empty when nothing is
 * flagged.
 */
export function sendChecks(
  quote: Pick<ClientQuote, "line_items" | "addons" | "discovery" | "context" | "status" | "pbs">,
): SendCheck[] {
  if (quoteIsFrozen(quote)) return [];
  const out: SendCheck[] = [];
  const lines = quote.line_items;

  const unconfirmed = lines.filter(needsDevConfirm);
  if (unconfirmed.length) {
    const names = unconfirmed.slice(0, 3).map((li) => `"${li.title.trim()}"`).join(", ");
    out.push({
      id: "dev-hours",
      tone: "warn",
      title: `${unconfirmed.length} custom line${unconfirmed.length === 1 ? "" : "s"} not confirmed by a developer`,
      detail: `${names}${unconfirmed.length > 3 ? ` and ${unconfirmed.length - 3} more` : ""}. Not in the catalog, so the hours are a guess until a developer confirms them.`,
      fix: "lines",
      fixLabel: "Review lines",
    });
  }

  // Revision 3: the second "are you sure?" — required answers someone assumed
  // or skipped, with who and when.
  const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const unresolved = [
    ...(quote.discovery ? unresolvedRows(quote.discovery) : []).map(
      (r) => `${r.q.label}: ${r.entry.kind === "assumed" ? `assumed ${r.value}` : "skipped"} (${r.entry.by}, ${day(r.entry.at)})`,
    ),
    ...(quote.context?.esther?.skipped ?? []).map((k) => `"${k.question}": skipped (${k.by}, ${day(k.at)})`),
  ];
  if (unresolved.length) {
    out.push({
      id: "unresolved",
      tone: "warn",
      title: `${unresolved.length} required answer${unresolved.length === 1 ? "" : "s"} assumed or skipped`,
      detail: `${unresolved.join("; ")}. Assumed ones print on the quote as "to confirm". Sure they're right?`,
      fix: quote.discovery ? "guided" : "lines",
      fixLabel: "Review answers",
    });
  }

  // The rest is what the questionnaire would have covered. A guided estimate
  // has phase hours and generated assumptions, so these don't apply to it.
  if (quote.discovery) return out;

  if (!quote.addons?.pm_enabled && !has(lines, (li) => li.responsible === "Project Manager")) {
    const line = missingRoleLine(lines, "Project Manager");
    out.push({
      id: "no-pm",
      tone: "warn",
      title: "No project management time is priced",
      detail: `No Project Manager lines, so meetings, planning and client updates would be free. Adds "${line.title}": ${line.base_hours} h (10% of the build), planned and assigned like any task.`,
      fix: "add-line",
      fixLabel: "Add PM line",
      line,
    });
  }
  if (!quote.addons?.qa_enabled && !has(lines, (li) => li.responsible === "QA Tester")) {
    const line = missingRoleLine(lines, "QA Tester");
    out.push({
      id: "no-qa",
      tone: "warn",
      title: "No QA / testing time is priced",
      detail: `No QA Tester lines. Adds "${line.title}": ${line.base_hours} h (20% of the build), split into a test task after each build task.`,
      fix: "add-line",
      fixLabel: "Add QA line",
      line,
    });
  }
  if (!quote.context?.assumptions?.length) {
    out.push({
      id: "no-assumptions",
      tone: "warn",
      title: "No scope assumptions on the quote",
      detail: "Assumptions (\"client supplies all copy\", \"two rounds of revisions\") are what stop scope creep later.",
      fix: "review",
      fixLabel: "Add assumptions",
    });
  }
  const contentOrSeo = has(
    lines,
    (li) =>
      li.responsible === "Project Coordinator" ||
      /\b(seo|content|copy)/i.test(`${li.title} ${li.module ?? ""}`),
  );
  if (!contentOrSeo) {
    out.push({
      id: "no-content-seo",
      tone: "info",
      title: "No content or SEO work priced",
      detail: "Fine if the client handles it — then say so in the assumptions.",
      fix: "lines",
      fixLabel: "Browse the catalog",
    });
  }
  return out;
}

/**
 * What STOPS Send to Zoho (revision 1, decided 2026-12-21 — Abby: "blocked").
 * Unlike `sendChecks` these are gates: a ticked deal-breaker not met, a task
 * the people plan can't give to anyone, or a required questionnaire answer
 * that is still blank (not answered, assumed or skipped). The way out is
 * fixing it — no admin skip. Frozen (approved / billed) quotes aren't judged.
 */
export type SendBlocker = {
  key: string;
  title: string;
  text: string;
  fix: "setup" | "adjust" | "guided";
  fixLabel: string;
};

export function sendBlockers(
  quote: ClientQuote,
  dealBroken: DealBreakerStatus[],
  /** The people plan's tasks (`useQuoteSchedule().preview.tasks`); null = not planned yet. */
  planned: { title: string; assigneeName: string | null; reason: string }[] | null,
): SendBlocker[] {
  if (quoteIsFrozen(quote)) return [];
  const out: SendBlocker[] = dealBroken.map((d) => ({
    key: `deal-${d.key}`,
    title: `Deal-breaker not met: ${d.label}`,
    text: d.text,
    fix: d.fix,
    fixLabel: d.fix === "adjust" ? "Go to Adjust" : "Go to Setup",
  }));
  // Client checkpoints aren't in `planned` (they're the client's time, unstaffed by design).
  const nobody = (planned ?? []).filter((t) => t.title.trim() && !t.assigneeName);
  if (nobody.length) {
    const shown = nobody.slice(0, 3).map((t) => (t.reason ? `${t.title} (${t.reason})` : t.title));
    out.push({
      key: "unstaffed",
      title: `${nobody.length} task${nobody.length === 1 ? "" : "s"} nobody can take`,
      text: `${shown.join("; ")}${nobody.length > 3 ? `; and ${nobody.length - 3} more` : ""}. Switch to Fastest, cut the work, or ask an admin to give someone the work key.`,
      fix: "adjust",
      fixLabel: "Go to Adjust",
    });
  }
  const missing = quote.discovery ? missingRequired(quote.discovery) : [];
  if (missing.length) {
    out.push({
      key: "required",
      title: `${missing.length} required question${missing.length === 1 ? "" : "s"} unanswered`,
      text: `${missing.map((q) => q.label).join(", ")}. Answer, assume or skip each on Scope & risk.`,
      fix: "guided",
      fixLabel: "Go to Scope & risk",
    });
  }
  return out;
}
