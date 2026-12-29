"use client";

import * as React from "react";
import { CircleAlert, CircleCheck } from "lucide-react";

import { DeadlineInput } from "@/components/features/proposals/DeadlineInput";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { formatAmount } from "@/lib/constants/proposal-estimator";
import { revisedBudget, shortDay } from "@/lib/estimator/constraints";
import type { Feasibility, Outlook } from "@/lib/estimator/feasibility";
import { cn } from "@/lib/utils";

/**
 * Esther's rough estimate, shown before her questions, against the client's
 * deadline and budget. When it can't fit, she stops: change the limit, or
 * tick "Continue anyway" (not offered for something no job could meet).
 */
export function EstherOutlook({
  outlook,
  check,
  deadlineFixed,
  accepted,
  onAccept,
  onDeadline,
  onBudget,
}: {
  outlook: Outlook;
  check: Feasibility;
  /** Time / the Deadline deal-breaker is ticked: "no fixed deadline" isn't a way out. */
  deadlineFixed: boolean;
  accepted: boolean;
  onAccept: (on: boolean) => void;
  onDeadline: (iso: string) => void;
  onBudget: (amount: number) => void;
}) {
  const { low, high, floor } = outlook;
  const [date, setDate] = React.useState("");
  const [amount, setAmount] = React.useState("");
  // Offer the high end: the limit that also survives a bigger job.
  const safeDate = high?.launch ?? floor.launch;
  const safeBudget = revisedBudget(high?.price ?? floor.price);
  const timeMisses = check.time === "misses" || check.time === "impossible";
  const costMisses = check.cost === "misses" || check.cost === "impossible";
  const dateOk = /^20\d{2}-\d{2}-\d{2}$/.test(date) && (!floor.launch || date >= floor.launch);
  const range = (a: string, b: string) => (a === b ? a : `${a} – ${b}`);

  if (!low && !check.messages.length) return null;
  return (
    <section
      aria-label="Rough estimate"
      className={cn(
        "flex flex-col gap-3 rounded-xl border p-3.5 text-sm",
        check.blocks ? "border-destructive/40 bg-destructive/5" : check.messages.length ? "border-amber-500/40 bg-amber-500/10" : "border-border bg-muted/30",
      )}
      data-testid="esther-outlook"
      data-blocks={check.blocks}
    >
      {low && high ? (
        <>
          <p className="font-medium">Rough estimate, before any questions</p>
          <dl className="grid gap-2 sm:grid-cols-3">
            {[
              ["Work", `${range(String(low.hours), String(high.hours))} hours`],
              ["Price", range(formatAmount(low.price), formatAmount(high.price))],
              ["Launch", low.launch && high.launch ? range(shortDay(low.launch), shortDay(high.launch)) : "Not known yet"],
            ].map(([label, value]) => (
              <div key={label}>
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-medium tabular-nums">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="text-xs text-muted-foreground">
            {"From one reading of the document, with today's rates and your team's calendar. The real estimate can differ."}
          </p>
        </>
      ) : null}

      {check.messages.map((m) => (
        <p key={m} className={cn("flex items-start gap-2", check.blocks && "text-destructive")} role={check.blocks ? "alert" : undefined}>
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          {m}
        </p>
      ))}
      {!check.messages.length && (check.time === "ok" || check.cost === "ok") ? (
        <p className="flex items-start gap-2 text-emerald-700 dark:text-emerald-300">
          <CircleCheck className="mt-0.5 size-4 shrink-0" aria-hidden />
          {`Fits the ${[check.time === "ok" ? "deadline" : "", check.cost === "ok" ? "budget" : ""].filter(Boolean).join(" and the ")} so far.`}
        </p>
      ) : null}

      {timeMisses ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">New deadline</span>
          {safeDate ? (
            <Button type="button" size="sm" variant="outline" onClick={() => onDeadline(safeDate)}>
              {`Use ${shortDay(safeDate)}`}
            </Button>
          ) : null}
          <DeadlineInput aria-label="New deadline" className="h-8 w-40" value={date} onChange={setDate} earliest={floor.launch} />
          <Button type="button" size="sm" variant="outline" disabled={!dateOk} onClick={() => onDeadline(date)}>
            Use this date
          </Button>
          {deadlineFixed ? null : (
            <Button type="button" size="sm" variant="ghost" onClick={() => onDeadline("")}>
              No fixed deadline
            </Button>
          )}
        </div>
      ) : null}
      {costMisses ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-medium">New budget</span>
          <Button type="button" size="sm" variant="outline" onClick={() => onBudget(safeBudget)}>
            {`Use ${formatAmount(safeBudget)}`}
          </Button>
          <Input
            type="number"
            inputMode="numeric"
            min={0}
            step={100}
            aria-label="New budget in dollars"
            className="h-8 w-32"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <Button type="button" size="sm" variant="outline" disabled={!(Number(amount) >= floor.price)} onClick={() => onBudget(Number(amount))}>
            Use this budget
          </Button>
        </div>
      ) : null}
      {check.blocks ? (
        <p className="text-xs text-muted-foreground">
          {"Agree any change with the client first. You can also go Back to change what's fixed, or save and finish later."}
        </p>
      ) : null}
      {check.blocks && !check.impossible ? (
        <label className="flex min-h-6 items-start gap-2">
          <Checkbox
            className="mt-0.5"
            checked={accepted}
            onCheckedChange={(v) => onAccept(v === true)}
            data-testid="esther-outlook-accept"
          />
          <span>Continue anyway. I know the estimate will probably miss it.</span>
        </label>
      ) : null}
    </section>
  );
}
