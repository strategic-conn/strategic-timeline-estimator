"use client";

import * as React from "react";

import { Input } from "@/components/ui/input";
import { tooSoonText } from "@/lib/estimator/feasibility";
import { isPastDay, todayIso } from "@/lib/utils/relative-dates";

/**
 * The client's deadline, wherever it is asked. The calendar offers today
 * onwards; `min` doesn't stop a typed date, so a past one also says so (the
 * screens around it hold their button back with `isPastDay`). A locked
 * (approved) estimate's old deadline isn't judged.
 */
export function DeadlineInput({
  value,
  onChange,
  disabled,
  earliest,
  "aria-invalid": invalid,
  ...props
}: Omit<React.ComponentProps<typeof Input>, "value" | "onChange" | "type" | "min"> & {
  value: string;
  onChange: (iso: string) => void;
  /** The earliest launch any job could have (`useFloor`): a date before it is refused too. */
  earliest?: string | null;
}) {
  // A half-typed year reads "0002-12-28"; don't shout until it's a real one.
  const past = !disabled && /^(19|20)\d{2}-/.test(value) && isPastDay(value);
  const tooSoon = !disabled && !past && Boolean(earliest) && /^20\d{2}-/.test(value) && value < earliest!;
  return (
    <>
      <Input
        {...props}
        type="date"
        min={earliest ?? todayIso()}
        value={value}
        disabled={disabled}
        aria-invalid={past || tooSoon || invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
      />
      {past ? (
        <p role="alert" className="basis-full text-xs text-destructive" data-testid="deadline-past">
          This date has already passed. Pick today or later.
        </p>
      ) : null}
      {tooSoon ? (
        <p role="alert" className="basis-full text-xs text-destructive" data-testid="deadline-too-soon">
          {tooSoonText(value, earliest!)}
        </p>
      ) : null}
    </>
  );
}
