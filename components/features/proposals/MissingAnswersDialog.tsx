"use client";

import * as React from "react";
import { Check } from "lucide-react";

import { DiscoveryField } from "@/components/features/discovery/DiscoveryField";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DISCOVERY_QUESTIONS, isBlank, type DiscoveryFieldId } from "@/lib/discovery/questions";
import { assumeAnswer, assumeLabel, skipAnswer } from "@/lib/discovery/unresolved";
import type { DiscoveryProject } from "@/types/discovery.types";

/**
 * Revision 3: before Generate line items, each blank required answer is
 * answered here, assumed ("Not sure — assume 10") or skipped after an
 * "Are you sure?". Never a dead end: every row has a way through.
 */
export function MissingAnswersDialog({
  open,
  ids,
  project,
  by,
  onChange,
  onSave,
  onClose,
  onContinue,
}: {
  open: boolean;
  /** The questions that were missing when it opened — fixed, so a row doesn't vanish mid-typing. */
  ids: DiscoveryFieldId[];
  project: DiscoveryProject;
  by: string;
  onChange: (id: DiscoveryFieldId, value: string | number | boolean | null) => void;
  onSave: (next: DiscoveryProject) => void;
  onClose: () => void;
  onContinue: () => void;
}) {
  const [confirmSkip, setConfirmSkip] = React.useState<DiscoveryFieldId | null>(null);
  const questions = ids.map((id) => DISCOVERY_QUESTIONS.find((q) => q.id === id)!).filter(Boolean);
  const state = (id: DiscoveryFieldId) => {
    const q = questions.find((x) => x.id === id)!;
    const u = project.unresolved?.[id];
    if (u?.kind === "skipped") return "skipped";
    if (isBlank(project[id], q.type)) return "open";
    return u?.kind === "assumed" ? "assumed" : "answered";
  };
  const left = ids.filter((id) => state(id) === "open").length;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {left ? `${left} answer${left === 1 ? "" : "s"} the estimate needs` : "All set"}
          </DialogTitle>
          <DialogDescription>
            These change the hours or the dates. Answer them, assume a value (it goes on the quote as
            &ldquo;to confirm&rdquo;), or skip one if it won&apos;t change anything.
          </DialogDescription>
        </DialogHeader>

        <ul className="flex flex-col gap-3" data-testid="missing-answers">
          {questions.map((q) => {
            const st = state(q.id);
            const assume = assumeLabel(q, project);
            const at = new Date().toISOString();
            return (
              <li key={q.id} data-answer={q.id} data-state={st} className="rounded-lg border p-3">
                {st === "open" ? (
                  <>
                    <DiscoveryField question={q} project={project} onChange={onChange} />
                    {confirmSkip === q.id ? (
                      <div className="mt-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-xs">
                        <p className="font-medium">Are you sure this won&apos;t change the timeline or the price?</p>
                        <p className="text-muted-foreground">{`Skipping is logged with your name (${by}).`}</p>
                        <div className="mt-2 flex gap-2">
                          <Button size="sm" variant="outline" onClick={() => setConfirmSkip(null)}>
                            Cancel
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => {
                              onSave(skipAnswer(project, q, by, at));
                              setConfirmSkip(null);
                            }}
                          >
                            Yes, skip it
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <div className="mt-2 flex flex-wrap gap-2">
                        {assume ? (
                          <Button size="sm" variant="outline" onClick={() => onSave(assumeAnswer(project, q, by, at))}>
                            {`Not sure — assume ${assume}`}
                          </Button>
                        ) : null}
                        <Button size="sm" variant="ghost" onClick={() => setConfirmSkip(q.id)}>
                          Skip
                        </Button>
                      </div>
                    )}
                  </>
                ) : (
                  <p className="flex items-center gap-2 text-sm">
                    <Check className="size-4 text-emerald-600" aria-hidden />
                    <span className="font-medium">{q.label}</span>
                    <span className="text-muted-foreground">
                      {st === "skipped" ? "— skipped" : st === "assumed" ? "— assumed, to confirm" : "— answered"}
                    </span>
                  </p>
                )}
              </li>
            );
          })}
        </ul>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Back to the questions
          </Button>
          <Button disabled={left > 0} onClick={onContinue}>
            Generate line items
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
