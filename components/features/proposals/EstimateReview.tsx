"use client";

import * as React from "react";
import { CheckCircle2, Download, Upload, UserCheck, Users } from "lucide-react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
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
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import type { EstimateReviewsApi } from "@/hooks/useEstimateReviews";
import { formatHours } from "@/lib/discovery";
import {
  csvToLines,
  diffLines,
  DISCIPLINE_LABEL,
  hasChanges,
  holdsDiscipline,
  linesToCsv,
  reviewGate,
  type Discipline,
  type EstimateReview,
  type LineChanges,
  type ReviewLine,
} from "@/lib/estimator/review";
import { cn } from "@/lib/utils";
import { useActiveTeamMembers } from "@/store/team-store";
import type { ClientQuote } from "@/types/proposal.types";

// ------------------------------------------------------------ changes view

const hrs = (n: number) => `${formatHours(n)} h`;

/** What a review or a CSV changes: updated / added / removed lines. */
export function ReviewChangesList({ changes }: { changes: LineChanges }) {
  if (!hasChanges(changes)) {
    return <p className="text-sm text-muted-foreground">No changes to the tasks.</p>;
  }
  const before = changes.updated.reduce((s, u) => s + u.before.hours, 0) +
    changes.removed.reduce((s, l) => s + l.hours, 0);
  const after = changes.updated.reduce((s, u) => s + u.after.hours, 0) +
    changes.added.reduce((s, l) => s + l.hours, 0);
  return (
    <div className="flex flex-col gap-3 text-sm" data-testid="review-changes">
      <p className="text-muted-foreground">
        {`${changes.updated.length} changed · ${changes.added.length} added · ${changes.removed.length} removed · ${hrs(before)} → ${hrs(after)} on these tasks`}
      </p>
      <ul className="flex max-h-[50vh] flex-col divide-y divide-border/60 overflow-y-auto rounded-lg border">
        {changes.updated.map((u) => (
          <li key={`u-${u.id}`} className="flex flex-wrap items-baseline gap-x-2 px-3 py-2">
            <Badge variant="outline" className="shrink-0">Changed</Badge>
            <span className="min-w-0 flex-1 wrap-break-word">
              {u.fields.includes("title") ? `${u.before.title} → ${u.after.title}` : u.after.title}
            </span>
            <span className="tabular-nums text-muted-foreground">
              {u.fields.includes("hours") ? `${hrs(u.before.hours)} → ${hrs(u.after.hours)}` : hrs(u.after.hours)}
            </span>
            {u.fields.some((f) => f === "responsible" || f === "level" || f === "module") ? (
              <span className="w-full text-xs text-muted-foreground">
                {`${u.after.responsible} L${u.after.level}${u.after.module ? ` · ${u.after.module}` : ""}`}
              </span>
            ) : null}
          </li>
        ))}
        {changes.added.map((l, i) => (
          <li key={`a-${l.id}-${i}`} className="flex flex-wrap items-baseline gap-x-2 px-3 py-2">
            <Badge className="shrink-0 bg-emerald-600 text-white">Added</Badge>
            <span className="min-w-0 flex-1 wrap-break-word">{l.title}</span>
            <span className="tabular-nums text-muted-foreground">{hrs(l.hours)}</span>
          </li>
        ))}
        {changes.removed.map((l) => (
          <li key={`r-${l.id}`} className="flex flex-wrap items-baseline gap-x-2 px-3 py-2 text-muted-foreground">
            <Badge variant="destructive" className="shrink-0">Removed</Badge>
            <span className="min-w-0 flex-1 wrap-break-word line-through">{l.title}</span>
            <span className="tabular-nums">{hrs(l.hours)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Preview → confirm, for an accepted review and for an uploaded CSV. */
export function ReviewChangesDialog({
  open,
  onOpenChange,
  title,
  description,
  changes,
  errors = [],
  note,
  applyLabel,
  onApply,
  secondary,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  changes: LineChanges | null;
  errors?: string[];
  note?: string;
  applyLabel: string;
  onApply: () => void | Promise<void>;
  secondary?: React.ReactNode;
}) {
  const [busy, setBusy] = React.useState(false);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {note ? (
          <blockquote className="rounded-lg border-l-4 border-primary/50 bg-muted/40 px-3 py-2 text-sm whitespace-pre-wrap">
            {note}
          </blockquote>
        ) : null}
        {errors.length ? (
          <ul className="rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-destructive">
            {errors.slice(0, 8).map((e) => (
              <li key={e}>{e}</li>
            ))}
            {errors.length > 8 ? <li>{`…and ${errors.length - 8} more`}</li> : null}
          </ul>
        ) : null}
        {changes ? <ReviewChangesList changes={changes} /> : null}
        <DialogFooter className="gap-2">
          {secondary}
          <Button
            disabled={busy || !changes || errors.length > 0}
            onClick={async () => {
              setBusy(true);
              try {
                await onApply();
              } finally {
                setBusy(false);
              }
            }}
          >
            {applyLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ------------------------------------------------------------ CSV

function download(text: string, filename: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function csvFilename(title: string) {
  return `${title.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-") || "estimate"}-tasks.csv`;
}

/**
 * Download the tasks as CSV / upload an edited one. The upload is parsed and
 * diffed against `before`, then handed to `onImport` for a preview — nothing
 * is applied here.
 */
export function LinesCsvActions({
  before,
  filename,
  onImport,
  canUpload = true,
}: {
  before: ReviewLine[];
  filename: string;
  onImport: (result: { after: ReviewLine[]; changes: LineChanges; errors: string[] }) => void;
  canUpload?: boolean;
}) {
  const input = React.useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="gap-1.5"
        onClick={() => download(linesToCsv(before), filename)}
      >
        <Download className="size-3.5" aria-hidden />
        Download CSV
      </Button>
      {canUpload ? (
        <>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="gap-1.5"
            onClick={() => input.current?.click()}
          >
            <Upload className="size-3.5" aria-hidden />
            Upload CSV
          </Button>
          <input
            ref={input}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            data-testid="csv-upload"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              if (file.size > 2_000_000) {
                toast.error("That file is too big for a task list (2 MB max).");
                return;
              }
              const { lines, errors } = csvToLines(await file.text(), before);
              onImport({ after: lines, changes: diffLines(before, lines), errors });
            }}
          />
        </>
      ) : null}
    </div>
  );
}

// ------------------------------------------------------------ creator card

const STATUS: Record<EstimateReview["status"], { label: string; cls: string }> = {
  pending: { label: "With reviewer", cls: "border-amber-500/40 text-amber-800 dark:text-amber-300" },
  submitted: { label: "Ready for you", cls: "border-primary/50 text-primary" },
  accepted: { label: "Accepted", cls: "border-emerald-500/40 text-emerald-700 dark:text-emerald-300" },
};

/**
 * Review tab → "Team review": who checks the hours before Send to Zoho /
 * Approve, and the returned reviews to accept.
 */
export function EstimateReviewCard({
  quote,
  api,
  frozen,
}: {
  quote: ClientQuote;
  api: EstimateReviewsApi;
  frozen: boolean;
}) {
  const members = useActiveTeamMembers();
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? "Former member";
  const [requestOpen, setRequestOpen] = React.useState(false);
  const [askAgain, setAskAgain] = React.useState<EstimateReview | null>(null);
  const [viewing, setViewing] = React.useState<EstimateReview | null>(null);

  if (api.notSetUp || !api.loaded) return null;
  const gate = reviewGate(api.reviews, quote.line_items, quote.platform);
  if (!gate.required.length && !api.reviews.length) return null;

  return (
    <section
      aria-label="Team review"
      className="rounded-xl border border-border/70 bg-muted/30 px-3 py-2.5"
      data-testid="team-review"
    >
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="flex min-w-0 flex-1 items-center gap-2 text-sm font-medium">
          {gate.ok ? (
            <CheckCircle2 className="size-4 shrink-0 text-emerald-600" aria-hidden />
          ) : (
            <Users className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          )}
          {gate.ok
            ? "Team review · done"
            : `Team review · needed from ${gate.required.map((d) => DISCIPLINE_LABEL[d]).join(" and ")}`}
        </h3>
        {!frozen ? (
          <Button size="sm" variant="outline" className="h-7 gap-1.5" onClick={() => setRequestOpen(true)}>
            <UserCheck className="size-3.5" aria-hidden />
            Request review
          </Button>
        ) : null}
      </div>
      <p className="mt-1 text-xs text-muted-foreground">
        Send to Zoho and Approve wait until a developer{gate.required.includes("creative") ? " and a creative" : ""} have
        checked the hours. Reviewers see hours only, never prices.
      </p>
      {api.reviews.length ? (
        <ul className="mt-2 flex flex-col divide-y divide-border/60">
          {api.reviews.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2 text-sm" data-review={r.status}>
              <span className="min-w-0 flex-1">
                <span className="font-medium">{nameOf(r.reviewer_id)}</span>
                <span className="text-muted-foreground">{` · ${DISCIPLINE_LABEL[r.discipline]}`}</span>
                {r.reply_note && r.status !== "pending" ? (
                  <span className="block text-xs text-muted-foreground wrap-break-word">{`“${r.reply_note}”`}</span>
                ) : null}
              </span>
              <Badge variant="outline" className={cn("shrink-0", STATUS[r.status].cls)}>
                {STATUS[r.status].label}
              </Badge>
              {!frozen && r.status === "submitted" ? (
                <Button size="sm" className="h-7" onClick={() => setViewing(r)}>
                  See changes
                </Button>
              ) : null}
              {!frozen && r.status === "accepted" ? (
                <Button size="sm" variant="ghost" className="h-7" onClick={() => setAskAgain(r)}>
                  Ask again
                </Button>
              ) : null}
              {!frozen && r.status === "pending" ? (
                <Button size="sm" variant="ghost" className="h-7" onClick={() => void api.cancel(r.id)}>
                  Cancel
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <RequestReviewDialog
        open={requestOpen || askAgain !== null}
        onOpenChange={(o) => {
          if (!o) {
            setRequestOpen(false);
            setAskAgain(null);
          }
        }}
        required={gate.required}
        again={askAgain}
        api={api}
      />

      <ReviewChangesDialog
        open={viewing !== null}
        onOpenChange={(o) => !o && setViewing(null)}
        title={viewing ? `${nameOf(viewing.reviewer_id)}'s review` : "Review"}
        description="Accepting applies these changes to the estimate as it is now, and marks the reviewer's lines as hours confirmed."
        changes={viewing ? diffLines(viewing.base_lines, viewing.proposed_lines) : null}
        note={viewing?.reply_note || undefined}
        applyLabel="Accept changes"
        onApply={async () => {
          if (!viewing) return;
          await api.accept(viewing);
          setViewing(null);
          toast.success("Review accepted");
        }}
        secondary={
          <Button
            variant="outline"
            onClick={() => {
              setAskAgain(viewing);
              setViewing(null);
            }}
          >
            Send back with a note
          </Button>
        }
      />
    </section>
  );
}

function RequestReviewDialog({
  open,
  onOpenChange,
  required,
  again,
  api,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  required: Discipline[];
  /** Re-send this review (a new copy of the current lines) instead of picking. */
  again: EstimateReview | null;
  api: EstimateReviewsApi;
}) {
  const members = useActiveTeamMembers();
  const [picked, setPicked] = React.useState<Set<string>>(new Set());
  const [note, setNote] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setNote("");
    // Pre-tick one suggested person per discipline not yet asked.
    const asked = new Set(api.reviews.map((r) => r.discipline));
    const next = new Set<string>();
    for (const d of required) {
      if (asked.has(d)) continue;
      const s = members.find((m) => m.role !== "viewer" && holdsDiscipline(m.work_keys, d));
      if (s) next.add(`${d}|${s.id}`);
    }
    setPicked(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reset on open only
  }, [open]);

  const disciplines: Discipline[] = required.length ? required : ["dev"];
  const people = members.filter((m) => m.role !== "viewer");

  const submit = async () => {
    const picks = again
      ? [{ reviewer_id: again.reviewer_id, discipline: again.discipline }]
      : [...picked].map((k) => {
          const [discipline, reviewer_id] = k.split("|") as [Discipline, string];
          return { discipline, reviewer_id };
        });
    if (!picks.length) return;
    setBusy(true);
    const ok = await api.request(picks, note);
    setBusy(false);
    if (ok) {
      toast.success(picks.length === 1 ? "Review requested" : `${picks.length} reviews requested`);
      onOpenChange(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{again ? "Send back for another look" : "Request a review"}</DialogTitle>
          <DialogDescription>
            {again
              ? "They get a fresh copy of the estimate's tasks as they are now, with your note."
              : "Each person gets an email and a copy of the tasks with their hours, never the prices. They can change hours, add or remove tasks, then send it back to you."}
          </DialogDescription>
        </DialogHeader>
        {!again ? (
          <div className="flex max-h-[45vh] flex-col gap-4 overflow-y-auto">
            {disciplines.map((d) => {
              const sorted = [...people].sort(
                (a, b) =>
                  Number(holdsDiscipline(b.work_keys, d)) - Number(holdsDiscipline(a.work_keys, d)) ||
                  a.name.localeCompare(b.name),
              );
              return (
                <fieldset key={d} className="flex flex-col gap-1.5">
                  <legend className="mb-1 text-sm font-medium">{`${DISCIPLINE_LABEL[d]} reviewer`}</legend>
                  {sorted.map((m) => {
                    const key = `${d}|${m.id}`;
                    const suggested = holdsDiscipline(m.work_keys, d);
                    return (
                      <Label key={key} className="flex min-h-8 items-center gap-2 font-normal">
                        <Checkbox
                          checked={picked.has(key)}
                          onCheckedChange={(c) =>
                            setPicked((s) => {
                              const n = new Set(s);
                              if (c) n.add(key);
                              else n.delete(key);
                              return n;
                            })
                          }
                        />
                        <span className="min-w-0 flex-1 truncate">{m.name}</span>
                        {suggested ? (
                          <Badge variant="secondary" className="shrink-0">
                            Suggested
                          </Badge>
                        ) : null}
                      </Label>
                    );
                  })}
                </fieldset>
              );
            })}
          </div>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="review-note">{again ? "What to look at" : "Note (optional)"}</Label>
          <Textarea
            id="review-note"
            value={note}
            maxLength={1000}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Please check the checkout and integration hours."
          />
        </div>
        <DialogFooter>
          <Button onClick={() => void submit()} disabled={busy || (!again && picked.size === 0)}>
            {again ? "Send back" : "Send request"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
