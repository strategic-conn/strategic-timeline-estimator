"use client";

import { format } from "date-fns";
import { CheckCircle2, CircleAlert, Lock, Target, Undo2 } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { RoughFigure } from "@/lib/estimator/feasibility";
import { Textarea } from "@/components/ui/textarea";
import { DeadlineInput } from "@/components/features/proposals/DeadlineInput";
import { STRATEGY_OPTIONS } from "@/components/features/proposals/SchedulePlanCard";
import { formatAmount, lineAmount, quotePricing, quoteIsFrozen } from "@/lib/constants/proposal-estimator";
import { scheduleInputsOf } from "@/lib/discovery/schedule-inputs";
import {
  CONSTRAINT_INFO,
  CONSTRAINT_KEYS,
  alternativeAllowed,
  budgetOf,
  checkConstraints,
  conflictHeadline,
  constraintAnswersMissing,
  constraintLabel,
  constraintsOf,
  dealBreakersFor,
  hasCost,
  hasScope,
  hasTime,
  levelOneCandidates,
  needsClientApproval,
  revisedBudget,
  shortDay,
  withoutLines,
  type AlternativeKind,
  type ConstraintCheck,
} from "@/lib/estimator/constraints";
import type { HourlyRate } from "@/lib/pricing/hourly-rates";
import { cn } from "@/lib/utils";
import { todayIso } from "@/lib/utils/relative-dates";
import { useAuthStore } from "@/store/auth-store";
import { forecastFinish, useProposalEstimatorStore } from "@/store/proposal-estimator-store";
import type {
  ClientQuote,
  ConstraintChange,
  ConstraintKey,
  ProposalLineItem,
  ScheduleStrategy,
} from "@/types/proposal.types";

export type ConstraintDraft = {
  /** null = not answered yet; [] = None. */
  constraints: ConstraintKey[] | null;
  deadline: string;
  budget: number | null;
  requirementsComplete: boolean | null;
  strategy: ScheduleStrategy | null;
  /** The deadline knowingly accepted as a rush job; another date asks again. */
  rushFor?: string | null;
};

export const EMPTY_CONSTRAINT: ConstraintDraft = {
  constraints: null,
  deadline: "",
  budget: null,
  requirementsComplete: null,
  strategy: null,
};

/** The rush warning's state for this draft's deadline (`DeadlineInput rush`). */
export const rushOf = (d: ConstraintDraft, before: string | null, onChange: (rushFor: string | null) => void) => ({
  before,
  accepted: d.rushFor === d.deadline,
  onAccept: (on: boolean) => onChange(on ? d.deadline : null),
});

/** `floor`: the smallest job's launch and price (`useFloor`) — nothing below it can be met. */
export const constraintMissing = (d: ConstraintDraft, floor?: RoughFigure | null) =>
  constraintAnswersMissing(d, todayIso(), floor);

function Choice({
  on,
  label,
  hint,
  disabled,
  onClick,
}: {
  on: boolean;
  label: string;
  hint?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={on}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex flex-col items-start gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        "disabled:cursor-not-allowed disabled:opacity-60",
        on ? "border-primary bg-primary/10 ring-1 ring-primary" : "border-border hover:bg-muted/50",
      )}
    >
      <span className="flex items-center gap-2 text-sm font-medium">
        <span
          aria-hidden
          className={cn(
            "flex size-4 shrink-0 items-center justify-center rounded-full border",
            on ? "border-primary" : "border-muted-foreground/50",
          )}
        >
          {on ? <span className="size-2 rounded-full bg-primary" /> : null}
        </span>
        {label}
      </span>
      {hint ? <span className="pl-6 text-xs text-muted-foreground">{hint}</span> : null}
    </button>
  );
}

function Tick({
  id,
  checked,
  label,
  hint,
  disabled,
  onChange,
}: {
  id: string;
  checked: boolean;
  label: string;
  hint: string;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors",
        checked ? "border-primary bg-primary/10" : "border-border hover:bg-muted/50",
        disabled && "cursor-not-allowed opacity-60",
      )}
    >
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(c) => onChange(c === true)} className="mt-0.5" />
      <span>
        <span className="block font-medium">{label}</span>
        <span className="text-xs text-muted-foreground">{hint}</span>
      </span>
    </label>
  );
}

/**
 * "What has the client fixed?" — tick any of Time, Scope and Cost (they are
 * not exclusive), or None. Plus what each asks for: the deadline (Time), the
 * budget (Cost), "all the requirements?" (Scope), or Best-fit / Fastest
 * (None). No priority is asked here — only if the estimate turns out to break
 * them (Review → Project constraints).
 */
export function ConstraintFields({
  value,
  onChange,
  disabled,
  idPrefix = "constraint",
  hideBudget = false,
  earliest,
  rushBefore,
}: {
  value: ConstraintDraft;
  onChange: (next: ConstraintDraft) => void;
  disabled?: boolean;
  idPrefix?: string;
  /** Esther's first screen asks the budget on the (locked) Budget cap deal-breaker. */
  hideBudget?: boolean;
  /** New estimates only: the earliest launch any job could have. */
  earliest?: string | null;
  /** New estimates only: a deadline before this day asks for the rush-job tick. */
  rushBefore?: string | null;
}) {
  const list = value.constraints;
  const set = (patch: Partial<ConstraintDraft>) => onChange({ ...value, ...patch });
  const toggle = (k: ConstraintKey, on: boolean) => {
    const next = CONSTRAINT_KEYS.filter((x) => (x === k ? on : Boolean(list?.includes(x))));
    // Unticking the last one = not answered (None is its own box).
    set({ constraints: next.length ? next : null });
  };
  return (
    <div className="flex flex-col gap-3" data-testid="constraint-fields">
      <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="Project constraints">
        {CONSTRAINT_KEYS.map((k) => (
          <Tick
            key={k}
            id={`${idPrefix}-${k}`}
            checked={Boolean(list?.includes(k))}
            label={CONSTRAINT_INFO[k].label}
            hint={CONSTRAINT_INFO[k].hint}
            disabled={disabled}
            onChange={(on) => toggle(k, on)}
          />
        ))}
        <Tick
          id={`${idPrefix}-none`}
          checked={list !== null && list.length === 0}
          label="None of these"
          hint="Nothing is fixed. You pick Best-fit or Fastest."
          disabled={disabled}
          onChange={(on) => set({ constraints: on ? [] : null })}
        />
      </div>

      {hasTime(list) ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor={`${idPrefix}-deadline`} className="font-medium">
            {"Client's deadline"}
          </label>
          <DeadlineInput
            id={`${idPrefix}-deadline`}
            className="h-8 w-44"
            value={value.deadline}
            disabled={disabled}
            earliest={earliest}
            rush={rushBefore ? rushOf(value, rushBefore, (rushFor) => set({ rushFor })) : undefined}
            onChange={(deadline) => set({ deadline })}
          />
        </div>
      ) : null}

      {hasCost(list) && !hideBudget ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <label htmlFor={`${idPrefix}-budget`} className="font-medium">
            {"Client's budget"}
          </label>
          <span className="text-muted-foreground">Up to $</span>
          <Input
            id={`${idPrefix}-budget`}
            type="number"
            inputMode="numeric"
            min={0}
            step={100}
            className="h-8 w-36"
            value={value.budget ?? ""}
            disabled={disabled}
            onChange={(e) => set({ budget: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) })}
          />
        </div>
      ) : null}

      {hasScope(list) ? (
        <div className="flex flex-col gap-2">
          <span id={`${idPrefix}-req`} className="text-sm font-medium">
            Do you have all the requirements from the client?
          </span>
          <div className="grid max-w-sm grid-cols-2 gap-2" role="radiogroup" aria-labelledby={`${idPrefix}-req`}>
            <Choice on={value.requirementsComplete === true} label="Yes" disabled={disabled} onClick={() => set({ requirementsComplete: true })} />
            <Choice on={value.requirementsComplete === false} label="No" disabled={disabled} onClick={() => set({ requirementsComplete: false })} />
          </div>
          {value.requirementsComplete === false ? (
            <p className="text-xs text-destructive" data-testid="scope-gate-note">
              {"Scope is fixed, so nothing can be estimated until every requirement is in. Gather them, then answer Yes."}
            </p>
          ) : null}
        </div>
      ) : null}

      {list !== null && list.length === 0 ? (
        <div className="flex flex-col gap-2">
          <span id={`${idPrefix}-strategy`} className="text-sm font-medium">
            Who gets each task?
          </span>
          <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-labelledby={`${idPrefix}-strategy`}>
            {STRATEGY_OPTIONS.map(([v, label, hint]) => (
              <Choice key={v} on={value.strategy === v} label={label} hint={hint} disabled={disabled} onClick={() => set({ strategy: v })} />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Line items, when Scope's question isn't a Yes: nothing can be estimated
 * until every requirement is in (no override). Answering Yes here is the same
 * answer as on Setup.
 */
export function ScopeGateCard({ quote, onSetup }: { quote: ClientQuote; onSetup: () => void }) {
  const updateProposal = useProposalEstimatorStore((s) => s.updateProposal);
  const no = quote.context?.requirements_complete === false;
  return (
    <Card className="border-destructive/40 bg-destructive/5" data-testid="scope-gate">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <Lock className="size-4 text-destructive" aria-hidden />
          Gather every requirement first
        </CardTitle>
        <CardDescription>
          {`The client's scope is fixed, so this can't be estimated until you have all the requirements.${no ? " You answered No." : ""} Once you have them, answer Yes.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          onClick={() =>
            updateProposal(quote.id, {
              context: { ...(quote.context ?? {}), requirements_complete: true },
              ...(quote.requirements_unclear ? { requirements_unclear: false } : {}),
            })
          }
        >
          Yes, we have all the requirements
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onSetup}>
          Go to Setup
        </Button>
      </CardContent>
    </Card>
  );
}

/** What a saved estimate's constraints look like as a draft. */
export function draftOf(quote: ClientQuote): ConstraintDraft {
  return {
    constraints: constraintsOf(quote),
    deadline: scheduleInputsOf(quote).hardDeadline,
    budget: budgetOf(quote),
    requirementsComplete: quote.context?.requirements_complete ?? null,
    strategy: quote.schedule_plan?.strategy && quote.schedule_plan.strategy !== "none" ? quote.schedule_plan.strategy : null,
  };
}

/**
 * Setup → Project constraints. Every change saves in ONE write (context,
 * schedule plan and the requirements box together — separate writes of the
 * same quote race). Locked once approved, with the price.
 */
export function ProjectConstraintCard({ quote, help }: { quote: ClientQuote; help?: React.ReactNode }) {
  const updateProposal = useProposalEstimatorStore((s) => s.updateProposal);
  const frozen = quoteIsFrozen(quote);
  const draft = draftOf(quote);
  const missing = draft.constraints ? constraintAnswersMissing(draft, frozen ? "" : todayIso()) : [];

  const save = (next: ConstraintDraft) => {
    // Unticking everything isn't saved: an estimate keeps an answer (None is a box).
    if (!next.constraints) return;
    const scopeYes = hasScope(next.constraints) && next.requirementsComplete === true;
    updateProposal(quote.id, {
      context: {
        ...(quote.context ?? {}),
        constraints: next.constraints,
        constraint: null,
        requirements_complete: next.requirementsComplete,
        deal_breakers: dealBreakersFor(quote.context?.deal_breakers, next.constraints, next.budget),
      },
      schedule_plan: {
        ...(quote.schedule_plan ?? { strategy: "efficient" }),
        ...(!next.constraints.length && next.strategy ? { strategy: next.strategy } : {}),
        hard_deadline: next.deadline || null,
      },
      // "We have all the requirements" and "requirements not pinned down" can't both hold.
      ...(scopeYes && quote.requirements_unclear ? { requirements_unclear: false } : {}),
    });
  };

  return (
    <Card data-testid="project-constraint-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Target className="size-4 text-muted-foreground" aria-hidden />
          Project constraints
        </CardTitle>
        <CardDescription>
          {frozen
            ? "Locked with the price once approved."
            : missing.length
              ? `Still needed: ${missing.join(", ")}.`
              : "What the client has fixed. Tick every one that applies. A conflict between them shows on the Review tab, with the alternatives."}
        </CardDescription>
        {help ? <CardAction>{help}</CardAction> : null}
      </CardHeader>
      <CardContent>
        {frozen ? (
          <p className="mb-3 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock className="size-3.5" aria-hidden />
            Approved
          </p>
        ) : null}
        <ConstraintFields value={draft} onChange={save} disabled={frozen} idPrefix="setup-constraint" />
      </CardContent>
    </Card>
  );
}

// ── Review → Project constraints: the check, the conflict, the alternatives ──

type Approval = Pick<ConstraintChange, "client_contact" | "method" | "approved_on" | "note">;

const METHODS = ["Email", "Call", "Meeting", "Signed change order"];

/** Who at the client approved a change to a fixed constraint, how and when. */
function ApprovalFields({
  required,
  value,
  onChange,
}: {
  required: boolean;
  value: Approval;
  onChange: (next: Approval) => void;
}) {
  const set = (patch: Partial<Approval>) => onChange({ ...value, ...patch });
  return (
    <div className="grid gap-3" data-testid="client-approval">
      {required ? (
        <>
          <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
            This changes something the client fixed. Record their approval; it&apos;s logged on the estimate.
          </p>
          <div className="grid gap-1.5">
            <Label htmlFor="approval-contact">Approved by (at the client)</Label>
            <Input
              id="approval-contact"
              value={value.client_contact ?? ""}
              onChange={(e) => set({ client_contact: e.target.value })}
              placeholder="e.g. Sarah Lee, Marketing Director"
            />
          </div>
          <div className="flex flex-wrap gap-3">
            <div className="grid gap-1.5">
              <Label htmlFor="approval-method">How</Label>
              <select
                id="approval-method"
                className="h-9 rounded-md border border-input bg-transparent px-2 text-sm"
                value={value.method ?? ""}
                onChange={(e) => set({ method: e.target.value || null })}
              >
                <option value="">Choose…</option>
                {METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="approval-date">Approved on</Label>
              <Input
                id="approval-date"
                type="date"
                className="w-44"
                value={value.approved_on ?? ""}
                onChange={(e) => set({ approved_on: e.target.value || null })}
              />
            </div>
          </div>
        </>
      ) : null}
      <div className="grid gap-1.5">
        <Label htmlFor="approval-note">{required ? "Note" : "Note (optional)"}</Label>
        <Textarea
          id="approval-note"
          rows={2}
          maxLength={500}
          value={value.note}
          onChange={(e) => set({ note: e.target.value })}
          placeholder={required ? "e.g. Agreed on our call; confirmed by email the same day" : "Why this change"}
        />
      </div>
    </div>
  );
}

const approvalComplete = (a: Approval, required: boolean) =>
  !required || Boolean(a.client_contact?.trim() && a.method && a.approved_on && a.note.trim());

const freshApproval = (): Approval => ({
  client_contact: "",
  method: null,
  approved_on: format(new Date(), "yyyy-MM-dd"),
  note: "",
});

/** What the coordinator entered, as it is logged (no approval fields when none was needed). */
const recorded = (a: Approval, required: boolean): Approval =>
  required
    ? { ...a, client_contact: a.client_contact?.trim() || null, note: a.note.trim() }
    : { client_contact: null, method: null, approved_on: null, note: a.note.trim() };

/** The what-if of one alternative: the price and launch it would give, and what that does to each constraint. */
type WhatIf = { price: number; launch: string | null; check: ConstraintCheck };

function whatIf(quote: ClientQuote): WhatIf {
  const launch = forecastFinish(quote);
  return { price: quotePricing(quote).grandAmount, launch, check: checkConstraints(quote, launch) };
}

function EffectLine({ before, after }: { before: ConstraintCheck; after: WhatIf }) {
  const parts: string[] = [];
  if (before.cost) {
    parts.push(
      `Price ${formatAmount(before.cost.price)} → ${formatAmount(after.price)}${after.check.cost?.ok ? " (fits the budget)" : after.check.cost?.ok === false ? ` (still ${formatAmount(after.check.cost.over)} over)` : ""}`,
    );
  }
  if (before.time && after.launch) {
    parts.push(
      `Launch ${after.launch !== before.time.launch && before.time.launch ? `${shortDay(before.time.launch)} → ` : ""}${shortDay(after.launch)}${after.check.time?.ok ? " (meets the deadline)" : after.check.time?.ok === false ? ` (${after.check.time.lateDays} days late)` : ""}`,
    );
  }
  return (
    <p className="text-xs text-muted-foreground" data-testid="what-if">
      {parts.join(" · ")}
    </p>
  );
}

/**
 * Review → Project constraints. Checks the ACTUAL estimate against every
 * selected constraint. When one is missed it says which and why, with the
 * numbers; when two or more are involved it asks which takes priority (or
 * keep all). Then it offers alternatives, each with its effect computed —
 * nothing is applied until the coordinator picks one, and a change to a fixed
 * deadline / budget / scope needs the client's documented approval. Send to
 * Zoho stays blocked until every constraint holds (the locked deal-breakers).
 */
export function ConstraintCheckCard({
  quote,
  launch,
  rates,
}: {
  quote: ClientQuote;
  /** The people plan's launch (`useQuoteSchedule().finish`). */
  launch: string | null;
  rates: HourlyRate[];
}) {
  const updateProposal = useProposalEstimatorStore((s) => s.updateProposal);
  const setLineItems = useProposalEstimatorStore((s) => s.setLineItems);
  const who = useAuthStore((s) => s.user.name);
  const selected = constraintsOf(quote);
  const check = React.useMemo(() => checkConstraints(quote, launch), [quote, launch]);
  const [pending, setPending] = React.useState<null | { kind: "new-deadline" | "new-budget"; to: string }>(null);
  const [phase2Open, setPhase2Open] = React.useState(false);

  const priority = quote.context?.constraint_priority ?? null;
  const costFailing = check.failing.includes("cost");
  const level1 = React.useMemo(() => {
    if (!costFailing) return null;
    const c = levelOneCandidates(quote, rates);
    return c ? { ...c, after: whatIf({ ...quote, line_items: c.line_items }) } : null;
  }, [quote, rates, costFailing]);

  if (!selected?.length || quoteIsFrozen(quote)) return null;

  const log = (change: Omit<ConstraintChange, "by" | "at">) => [
    ...(quote.context?.constraint_changes ?? []),
    { ...change, by: who || null, at: new Date().toISOString() },
  ];

  const applyLevel1 = () => {
    if (!level1) return;
    setLineItems(quote.id, level1.line_items);
    updateProposal(quote.id, {
      context: {
        ...(quote.context ?? {}),
        constraint_changes: log({
          kind: "scope",
          from: `${level1.lowered.length} line${level1.lowered.length === 1 ? "" : "s"} at Level 2`,
          to: "Level 1 (work the catalog rates Level 1)",
          client_contact: null,
          method: null,
          approved_on: null,
          note: `Saves ${formatAmount(level1.saving)}`,
        }),
      },
    });
    toast.success(`${level1.lowered.length} line${level1.lowered.length === 1 ? "" : "s"} moved to Level 1`, {
      description: "Only tasks the catalog rates as Level 1 work. Checked against every constraint again.",
    });
  };

  const showAlternatives = check.failing.length > 0 && (!check.conflict || priority !== null);
  const allow = (k: AlternativeKind) => alternativeAllowed(k, check.conflict ? priority : "all");
  const phase2 = quote.context?.phase2_lines ?? [];

  return (
    <Card
      data-testid="constraint-check"
      className={cn(check.failing.length ? "border-destructive/40" : "border-emerald-500/30")}
    >
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          {check.failing.length ? (
            <CircleAlert className="size-4 text-destructive" aria-hidden />
          ) : (
            <CheckCircle2 className="size-4 text-emerald-600" aria-hidden />
          )}
          {check.failing.length ? conflictHeadline(check) : `Project constraints met: ${constraintLabel(selected)}`}
        </CardTitle>
        <CardDescription>
          {check.failing.length
            ? check.conflict
              ? "We found a conflict between the selected project constraints. Send to Zoho waits until it's resolved."
              : "The estimate misses a fixed constraint. Send to Zoho waits until it's met."
            : [
                check.time?.ok && check.time.launch && check.time.deadline
                  ? `Launches ${shortDay(check.time.launch)}, by the ${shortDay(check.time.deadline)} deadline.`
                  : check.time
                    ? "Deadline: checked once a date and a plan exist."
                    : "",
                check.cost?.ok
                  ? `${formatAmount(check.cost.price)}, within the ${formatAmount(check.cost.budget!)} budget.`
                  : check.cost
                    ? "Budget: checked once an amount is set."
                    : "",
                hasScope(selected) ? "Every requirement is in scope." : "",
              ]
                .filter(Boolean)
                .join(" ")}
        </CardDescription>
      </CardHeader>
      {check.failing.length || phase2.length ? (
        <CardContent className="flex flex-col gap-4">
          {check.failing.length ? (
            <ul className="flex flex-col gap-1 text-sm" data-testid="constraint-reasons">
              {check.reasons.map((r) => (
                <li key={r} className="flex gap-2">
                  <span aria-hidden className="text-destructive">
                    •
                  </span>
                  {r}
                </li>
              ))}
            </ul>
          ) : null}

          {check.conflict ? (
            <div className="flex flex-col gap-2">
              <p id="constraint-priority" className="text-sm font-medium">
                Which constraint should take priority?
              </p>
              <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-labelledby="constraint-priority">
                {check.involved.map((k) => (
                  <Choice
                    key={k}
                    on={priority === k}
                    label={`Keep the ${k === "time" ? "deadline" : k === "cost" ? "budget" : "scope"}`}
                    hint={`${CONSTRAINT_INFO[k].label} stays fixed; the alternatives change something else.`}
                    onClick={() => updateProposal(quote.id, { context: { ...(quote.context ?? {}), constraint_priority: k } })}
                  />
                ))}
                <Choice
                  on={priority === "all"}
                  label="Keep all and review alternatives"
                  hint="Nothing is given up; see every option."
                  onClick={() => updateProposal(quote.id, { context: { ...(quote.context ?? {}), constraint_priority: "all" } })}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                A priority changes nothing by itself, and never changes what the client approved. It only narrows the alternatives below.
              </p>
            </div>
          ) : null}

          {showAlternatives ? (
            <div className="flex flex-col gap-2" data-testid="constraint-alternatives">
              <p className="text-sm font-medium">Alternatives</p>
              <ul className="flex flex-col divide-y divide-border/60 rounded-lg border">
                {level1 && allow("level1") ? (
                  <li className="flex flex-wrap items-start gap-3 p-3" data-alternative="level1">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{`Use Level 1 where the catalog rates the work Level 1 (${level1.lowered.length} line${level1.lowered.length === 1 ? "" : "s"}, saves ${formatAmount(level1.saving)})`}</p>
                      <EffectLine before={check} after={level1.after} />
                    </div>
                    <Button type="button" size="sm" variant="outline" onClick={applyLevel1}>
                      Apply
                    </Button>
                  </li>
                ) : null}
                {allow("phase2") ? (
                  <li className="flex flex-wrap items-start gap-3 p-3" data-alternative="phase2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">Move some work to a phase 2</p>
                      <p className="text-xs text-muted-foreground">
                        {`Choose the lines; you'll see the price and launch before anything changes.${hasScope(selected) ? " Scope is fixed, so this needs the client's approval." : ""}`}
                      </p>
                    </div>
                    <Button type="button" size="sm" variant="outline" onClick={() => setPhase2Open(true)}>
                      Choose lines
                    </Button>
                  </li>
                ) : null}
                {check.time?.ok === false && check.time.launch && allow("new-deadline") ? (
                  <li className="flex flex-wrap items-start gap-3 p-3" data-alternative="new-deadline">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{`Ask the client to move the deadline to ${shortDay(check.time.launch)}`}</p>
                      <p className="text-xs text-muted-foreground">{`${check.time.lateDays} days later than today's deadline. Needs the client's approval.`}</p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setPending({ kind: "new-deadline", to: check.time!.launch! })}
                    >
                      Record approval
                    </Button>
                  </li>
                ) : null}
                {check.cost?.ok === false && allow("new-budget") ? (
                  <li className="flex flex-wrap items-start gap-3 p-3" data-alternative="new-budget">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{`Ask the client to raise the budget to ${formatAmount(revisedBudget(check.cost.price))}`}</p>
                      <p className="text-xs text-muted-foreground">{`${formatAmount(revisedBudget(check.cost.price) - check.cost.budget!)} more than today's budget. Needs the client's approval.`}</p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setPending({ kind: "new-budget", to: String(revisedBudget(check.cost!.price)) })}
                    >
                      Record approval
                    </Button>
                  </li>
                ) : null}
              </ul>
              <p className="text-xs text-muted-foreground">
                Each one is checked against every constraint again once applied.
              </p>
            </div>
          ) : null}

          {phase2.length ? (
            <div className="flex flex-col gap-1.5 rounded-lg bg-muted/40 p-3 text-sm" data-testid="phase2-lines">
              <p className="font-medium">{`In a phase 2 (${phase2.length} line${phase2.length === 1 ? "" : "s"})`}</p>
              <ul className="flex flex-col gap-1">
                {phase2.map((li) => (
                  <li key={li.id} className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate">{li.title}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 gap-1"
                      onClick={() => {
                        setLineItems(quote.id, [...quote.line_items, li]);
                        updateProposal(quote.id, {
                          context: { ...(quote.context ?? {}), phase2_lines: phase2.filter((x) => x.id !== li.id) },
                        });
                      }}
                    >
                      <Undo2 className="size-3.5" aria-hidden />
                      Restore
                    </Button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </CardContent>
      ) : null}

      {pending ? (
        <ChangeConstraintDialog
          quote={quote}
          kind={pending.kind}
          initial={pending.to}
          onClose={() => setPending(null)}
          onApply={(value, approval) => {
            if (pending.kind === "new-deadline") {
              updateProposal(quote.id, {
                schedule_plan: { ...(quote.schedule_plan ?? { strategy: "efficient" }), hard_deadline: value },
                context: {
                  ...(quote.context ?? {}),
                  constraint_changes: log({ kind: "deadline", from: check.time?.deadline ?? "", to: value, ...approval }),
                },
              });
            } else {
              const budget = Number(value);
              updateProposal(quote.id, {
                context: {
                  ...(quote.context ?? {}),
                  deal_breakers: { ...(quote.context?.deal_breakers ?? { picked: ["budget"] }), budget_cap: budget },
                  constraint_changes: log({
                    kind: "budget",
                    from: formatAmount(check.cost?.budget ?? 0),
                    to: formatAmount(budget),
                    ...approval,
                  }),
                },
              });
            }
            toast.success("Change recorded", { description: "Checked against every constraint again." });
            setPending(null);
          }}
        />
      ) : null}

      {phase2Open ? (
        <PhaseTwoDialog
          quote={quote}
          before={check}
          onClose={() => setPhase2Open(false)}
          onApply={(ids, approval) => {
            const moved = quote.line_items.filter((li) => ids.includes(li.id));
            setLineItems(quote.id, withoutLines(quote.line_items, ids));
            updateProposal(quote.id, {
              context: {
                ...(quote.context ?? {}),
                phase2_lines: [...phase2, ...moved],
                constraint_changes: log({
                  kind: "scope",
                  from: moved.map((li) => li.title).join(", "),
                  to: "Moved to a phase 2",
                  ...approval,
                }),
              },
            });
            toast.success(`${moved.length} line${moved.length === 1 ? "" : "s"} moved to a phase 2`, {
              description: "Restore them any time from Review → Project constraints.",
            });
            setPhase2Open(false);
          }}
        />
      ) : null}
    </Card>
  );
}

/** A new deadline or budget the client agreed to — with their approval, logged. */
function ChangeConstraintDialog({
  quote,
  kind,
  initial,
  onClose,
  onApply,
}: {
  quote: ClientQuote;
  kind: "new-deadline" | "new-budget";
  initial: string;
  onClose: () => void;
  onApply: (value: string, approval: Approval) => void;
}) {
  const required = needsClientApproval(kind, constraintsOf(quote));
  const [value, setValue] = React.useState(initial);
  const [approval, setApproval] = React.useState<Approval>(freshApproval);
  const valid =
    (kind === "new-deadline" ? /^\d{4}-\d{2}-\d{2}$/.test(value) : Number(value) > 0) && approvalComplete(approval, required);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{kind === "new-deadline" ? "The client agreed a new deadline" : "The client agreed a new budget"}</DialogTitle>
          <DialogDescription>
            {kind === "new-deadline"
              ? "Pre-filled with the plan's launch date. Send to Zoho unlocks only if the plan makes the new date."
              : "Pre-filled with the current price. Send to Zoho unlocks only if the price fits the new budget."}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="constraint-new-value">{kind === "new-deadline" ? "New deadline" : "New budget ($)"}</Label>
            <Input
              id="constraint-new-value"
              type={kind === "new-deadline" ? "date" : "number"}
              className="w-44"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
          <ApprovalFields required={required} value={approval} onChange={setApproval} />
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={!valid} onClick={() => onApply(value, recorded(approval, required))}>
            {kind === "new-deadline" ? "Save new deadline" : "Save new budget"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Pick lines for a phase 2, see what it does to the price and the launch, then (if Scope is fixed) record approval. */
function PhaseTwoDialog({
  quote,
  before,
  onClose,
  onApply,
}: {
  quote: ClientQuote;
  before: ConstraintCheck;
  onClose: () => void;
  onApply: (ids: string[], approval: Approval) => void;
}) {
  const required = needsClientApproval("phase2", constraintsOf(quote));
  const [ids, setIds] = React.useState<string[]>([]);
  const [approval, setApproval] = React.useState<Approval>(freshApproval);
  const lines: ProposalLineItem[] = quote.line_items.filter((li) => li.title.trim());
  const after = React.useMemo(
    () => (ids.length ? whatIf({ ...quote, line_items: withoutLines(quote.line_items, ids) }) : null),
    [quote, ids],
  );
  const valid = ids.length > 0 && approvalComplete(approval, required);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Move work to a phase 2</DialogTitle>
          <DialogDescription>
            The lines come off this estimate and are kept, so you can restore them. Nothing changes until you save.
          </DialogDescription>
        </DialogHeader>
        <ul className="-mx-1 flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto px-1" data-testid="phase2-picker">
          {lines.map((li) => (
            <li key={li.id}>
              <label className="flex cursor-pointer items-center gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50">
                <Checkbox
                  checked={ids.includes(li.id)}
                  aria-label={li.title}
                  onCheckedChange={(c) => setIds((cur) => (c === true ? [...cur, li.id] : cur.filter((x) => x !== li.id)))}
                />
                <span className="min-w-0 flex-1 truncate">{li.title}</span>
                <span className="shrink-0 tabular-nums text-muted-foreground">
                  {formatAmount(lineAmount(li, quote.requirements_unclear))}
                </span>
              </label>
            </li>
          ))}
        </ul>
        {after ? <EffectLine before={before} after={after} /> : null}
        <ApprovalFields required={required} value={approval} onChange={setApproval} />
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" disabled={!valid} onClick={() => onApply(ids, recorded(approval, required))}>
            {ids.length ? `Move ${ids.length} to phase 2` : "Move to phase 2"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
