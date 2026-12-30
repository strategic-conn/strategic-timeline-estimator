"use client";

import * as React from "react";
import { AlertTriangle, CheckCircle2, HelpCircle } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { PreRunReview } from "@/lib/estimator/pre-run-review";

/**
 * The risks & assumptions an estimate is about to rest on, with the "I've
 * reviewed these" box the coordinator ticks before it's built
 * (`lib/estimator/pre-run-review.ts`). Used on Esther's review screen and by
 * the questionnaire's Generate line items.
 */
export function RiskReviewPanel({
  review,
  acknowledged,
  onAcknowledge,
  answersNote,
  riskAction,
  busy = false,
}: {
  review: PreRunReview;
  /** Said under the answers (Esther is wording them, or couldn't). */
  answersNote?: string | null;
  /** A way to fix a risk right beside it (null = none for this one). */
  riskAction?: (risk: string) => React.ReactNode;
  /** The list is about to change: the box waits. */
  busy?: boolean;
  acknowledged: boolean;
  onAcknowledge: (checked: boolean) => void;
}) {
  const answers = review.answers ?? [];
  const empty = !answers.length && !review.assumptions.length && !review.risks.length;
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-amber-500/40 bg-amber-500/5 p-3.5" data-testid="risk-review">
      <h3 className="text-sm font-semibold">Risks &amp; assumptions</h3>
      {empty ? (
        <p className="text-sm text-muted-foreground">Nothing uncertain found in the answers.</p>
      ) : null}
      {review.risks.length ? (
        <div>
          <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-amber-800 dark:text-amber-300">
            <AlertTriangle className="size-3.5" aria-hidden />
            {`Risks (${review.risks.length})`}
          </p>
          <ul className="list-disc space-y-1 pl-5 text-sm" data-testid="risk-review-risks">
            {review.risks.map((r) => (
              <li key={r}>
                {r}
                {riskAction?.(r)}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {review.assumptions.length ? (
        <div>
          <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <HelpCircle className="size-3.5" aria-hidden />
            {`Assumptions — not confirmed (${review.assumptions.length})`}
          </p>
          <ul className="list-disc space-y-1 pl-5 text-sm" data-testid="risk-review-assumptions">
            {review.assumptions.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {answers.length ? (
        <div>
          <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <CheckCircle2 className="size-3.5" aria-hidden />
            {`Assumptions — from your answers (${answers.length})`}
          </p>
          <ul className="list-disc space-y-1 pl-5 text-sm" data-testid="risk-review-answers">
            {answers.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {answersNote ? (
        <p className="text-xs text-muted-foreground" role="status" data-testid="risk-review-answers-note">
          {answersNote}
        </p>
      ) : null}
      <label className="flex min-h-6 cursor-pointer items-start gap-2 text-sm font-medium">
        <Checkbox
          className="mt-0.5"
          checked={acknowledged}
          disabled={busy}
          onCheckedChange={(v) => onAcknowledge(v === true)}
          data-testid="risk-review-ack"
        />
        <span>I&apos;ve reviewed these risks and assumptions (logged with my name).</span>
      </label>
    </section>
  );
}

/** Before Generate line items: the same panel, and Generate waits for the box. */
export function RiskReviewDialog({
  open,
  review,
  onClose,
  onConfirm,
}: {
  open: boolean;
  review: PreRunReview;
  onClose: () => void;
  onConfirm: () => void;
}) {
  const [ack, setAck] = React.useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) {
          setAck(false);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Before the estimate is built</DialogTitle>
          <DialogDescription>
            This is what the estimate will rest on that nobody has confirmed, and what could make it wrong.
            Review it before generating the line items.
          </DialogDescription>
        </DialogHeader>
        <RiskReviewPanel review={review} acknowledged={ack} onAcknowledge={setAck} />
        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => {
              setAck(false);
              onClose();
            }}
          >
            Back to the questions
          </Button>
          <Button
            disabled={!ack}
            onClick={() => {
              setAck(false);
              onConfirm();
            }}
          >
            Generate line items
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
