"use client";

import { CheckCircle2, CircleAlert, ShieldAlert } from "lucide-react";
import * as React from "react";

import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { DeadlineInput } from "@/components/features/proposals/DeadlineInput";
import {
  DEAL_BREAKER_INFO,
  DEAL_BREAKER_KEYS,
  type DealBreakerKey,
  type DealBreakers,
  type DealBreakerStatus,
} from "@/lib/estimator/deal-breakers";
import { quoteIsFrozen } from "@/lib/constants/proposal-estimator";
import { constraintsOf, lockedDealBreakers } from "@/lib/estimator/constraints";
import { cn } from "@/lib/utils";
import { strategyOf, useProposalEstimatorStore } from "@/store/proposal-estimator-store";
import { scheduleInputsOf } from "@/lib/discovery/schedule-inputs";
import type { ClientQuote } from "@/types/proposal.types";

const EMPTY: DealBreakers = { picked: [] };

/**
 * The deal-breaker checklist: tick what the client won't move on, with the
 * amount / list / date each one needs. Controlled — Setup saves it on the
 * estimate, Esther's first screen keeps it until her estimate is built.
 */
export function DealBreakersFields({
  value,
  onChange,
  statuses = [],
  deadline,
  disabled,
  locked = [],
}: {
  value: DealBreakers | null | undefined;
  onChange: (next: DealBreakers) => void;
  statuses?: DealBreakerStatus[];
  /** The client's deadline, edited right here (left out where Time already asks for it). */
  deadline?: {
    value: string;
    onChange: (iso: string) => void;
    earliest?: string | null;
    rush?: React.ComponentProps<typeof DeadlineInput>["rush"];
  };
  disabled?: boolean;
  /** Ticked by the project constraint and not untickable here. */
  locked?: DealBreakerKey[];
}) {
  const db = value ?? EMPTY;
  const on = (k: DealBreakerKey) => db.picked.includes(k);
  const toggle = (k: DealBreakerKey, checked: boolean) =>
    onChange({
      ...db,
      picked: checked ? DEAL_BREAKER_KEYS.filter((x) => x === k || on(x)) : db.picked.filter((x) => x !== k),
    });

  return (
    <ul className="flex flex-col gap-3" data-testid="deal-breakers">
      {DEAL_BREAKER_KEYS.map((k) => {
        const status = statuses.find((s) => s.key === k);
        const id = `deal-breaker-${k}`;
        return (
          <li key={k} className="flex flex-col gap-2" data-deal-breaker={k}>
            <label htmlFor={id} className="flex min-h-6 items-start gap-2.5 text-sm">
              <Checkbox
                id={id}
                checked={on(k) || locked.includes(k)}
                disabled={disabled || locked.includes(k)}
                onCheckedChange={(c) => toggle(k, c === true)}
                className="mt-0.5"
              />
              <span>
                <span className="font-medium">{DEAL_BREAKER_INFO[k].label}</span>
                <span className="text-muted-foreground">{` · ${DEAL_BREAKER_INFO[k].hint}`}</span>
                {locked.includes(k) ? (
                  <span className="text-muted-foreground">{" (set by the project constraint)"}</span>
                ) : null}
              </span>
            </label>
            {on(k) ? (
              <div className="flex flex-col gap-2 pl-7">
                {k === "deadline" && deadline ? (
                  <DeadlineInput
                    aria-label="Client's deadline"
                    className="h-8 w-44"
                    value={deadline.value}
                    disabled={disabled}
                    earliest={deadline.earliest}
                    rush={deadline.rush}
                    onChange={deadline.onChange}
                  />
                ) : null}
                {k === "budget" ? (
                  <div className="flex items-center gap-2 text-sm">
                    <span className="text-muted-foreground">Up to $</span>
                    <Input
                      type="number"
                      inputMode="numeric"
                      min={0}
                      step={100}
                      aria-label="Budget cap in dollars"
                      className="h-8 w-36"
                      value={db.budget_cap ?? ""}
                      disabled={disabled}
                      onChange={(e) =>
                        onChange({ ...db, budget_cap: e.target.value === "" ? null : Math.max(0, Number(e.target.value)) })
                      }
                    />
                  </div>
                ) : null}
                {k === "must_haves" || k === "other" ? (
                  <Textarea
                    aria-label={k === "must_haves" ? "Must-have features" : "Other deal-breaker"}
                    rows={2}
                    maxLength={1000}
                    disabled={disabled}
                    placeholder={
                      k === "must_haves"
                        ? "e.g. Online booking and the members' area must be in the first launch"
                        : "e.g. Must stay on their current hosting"
                    }
                    value={(k === "must_haves" ? db.must_haves : db.other) ?? ""}
                    onChange={(e) => onChange({ ...db, [k]: e.target.value })}
                  />
                ) : null}
                {/* A typed list's "status" is just its own text, already on screen. */}
                {status && !(status.ok === null && (k === "must_haves" || k === "other")) ? (
                  <p
                    className={cn(
                      "flex items-start gap-1.5 text-xs",
                      status.ok === true && "text-emerald-700 dark:text-emerald-400",
                      status.ok === false && "text-destructive",
                      status.ok === null && "text-muted-foreground",
                    )}
                    data-testid={`deal-breaker-status-${k}`}
                  >
                    {status.ok === true ? <CheckCircle2 className="mt-px size-3.5 shrink-0" aria-hidden /> : null}
                    {status.ok === false ? <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden /> : null}
                    {status.text}
                  </p>
                ) : null}
              </div>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** Setup → Deal-breakers. Saved on `proposals.context.deal_breakers`. */
export function DealBreakersCard({
  quote,
  statuses,
  help,
}: {
  quote: ClientQuote;
  statuses: DealBreakerStatus[];
  help?: React.ReactNode;
}) {
  const updateProposal = useProposalEstimatorStore((s) => s.updateProposal);
  const frozen = quoteIsFrozen(quote);
  const broken = statuses.filter((s) => s.ok === false).length;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldAlert className="size-4 text-muted-foreground" aria-hidden />
          Deal-breakers
        </CardTitle>
        <CardDescription>
          {broken
            ? `${broken} not met. Send to Zoho waits until each one is met, or unticked.`
            : "What the client won't move on. Esther drafts around them, and Send to Zoho waits until each one is met."}
        </CardDescription>
        {help ? <CardAction>{help}</CardAction> : null}
      </CardHeader>
      <CardContent>
        <DealBreakersFields
          value={quote.context?.deal_breakers}
          statuses={statuses}
          disabled={frozen}
          locked={lockedDealBreakers(constraintsOf(quote))}
          onChange={(next) =>
            updateProposal(quote.id, { context: { ...(quote.context ?? {}), deal_breakers: next } })
          }
          deadline={{
            value: scheduleInputsOf(quote).hardDeadline,
            onChange: (iso) =>
              updateProposal(quote.id, {
                schedule_plan: { ...(quote.schedule_plan ?? { strategy: strategyOf(quote) }), hard_deadline: iso },
              }),
          }}
        />
      </CardContent>
    </Card>
  );
}
