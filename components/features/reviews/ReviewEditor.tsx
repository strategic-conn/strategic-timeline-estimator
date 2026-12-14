"use client";

import * as React from "react";
import Link from "next/link";
import { format, parseISO } from "date-fns";
import { ArrowLeft, Plus, Send, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { ListSkeleton } from "@/components/common/list-skeleton";
import {
  csvFilename,
  LinesCsvActions,
  ReviewChangesDialog,
  ReviewChangesList,
} from "@/components/features/proposals/EstimateReview";
import { WorkspacePageHeader } from "@/components/layouts/workspace-page-header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { notifyUsers } from "@/lib/activity/workspace-push";
import { computeLineHours } from "@/lib/constants/proposal-estimator";
import { formatHours } from "@/lib/discovery";
import {
  diffLines,
  disciplineOfRole,
  DISCIPLINE_LABEL,
  hasChanges,
  type EstimateReview,
  type LineChanges,
  type ReviewLine,
} from "@/lib/estimator/review";
import { RESPONSIBLE_ROLES } from "@/lib/pricing/hourly-rates";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/store/auth-store";
import type { ProposalTier } from "@/types/proposal.types";

type Loaded = {
  review: EstimateReview;
  estimate: { title: string; client_name: string | null };
  requested_by_name: string | null;
};

const TIERS: { value: ProposalTier; label: string }[] = [
  { value: "basic", label: "Basic" },
  { value: "advanced", label: "Advanced ×1.5" },
  { value: "custom", label: "Custom ×2" },
];

function newLine(): ReviewLine {
  return {
    id: "",
    title: "",
    module: null,
    responsible: "IT",
    level: 1,
    tier: "basic",
    quantity: 1,
    base_hours: 1,
    hours: 1,
    catalog: false,
  };
}

/**
 * /reviews/[id] — a developer / creative checks an estimate's hours. They edit
 * their own COPY (no prices anywhere), then send it back; the estimate itself
 * only changes when its creator accepts.
 */
export function ReviewEditor({ reviewId }: { reviewId: string }) {
  const me = useAuthStore((s) => s.user.name);
  const [data, setData] = React.useState<Loaded | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [lines, setLines] = React.useState<ReviewLine[]>([]);
  const [note, setNote] = React.useState("");
  const [dirty, setDirty] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [csv, setCsv] = React.useState<null | { after: ReviewLine[]; changes: LineChanges; errors: string[] }>(null);
  // Rows added here have no id until saved; key them locally.
  const keys = React.useRef(new WeakMap<ReviewLine, string>());
  const keyOf = (l: ReviewLine, i: number) => {
    if (l.id) return l.id;
    if (!keys.current.has(l)) keys.current.set(l, `new-${i}-${Math.random()}`);
    return keys.current.get(l)!;
  };

  React.useEffect(() => {
    fetch(`/api/estimate-reviews/${reviewId}`)
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error ?? "Couldn't load this review.");
        setData(body);
        setLines(body.review.proposed_lines);
        setNote(body.review.reply_note ?? "");
      })
      .catch((e: Error) => setError(e.message));
  }, [reviewId]);

  // Leaving with unsaved edits loses them.
  React.useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const edit = (i: number, patch: Partial<ReviewLine>) => {
    setLines((ls) =>
      ls.map((l, j) => {
        if (j !== i) return l;
        const n = { ...l, ...patch };
        n.hours = computeLineHours(n.base_hours, n.tier, n.quantity);
        // Keep the row's identity for its React key.
        const k = keys.current.get(l);
        if (k) keys.current.set(n, k);
        return n;
      }),
    );
    setDirty(true);
  };

  const save = async (submit: boolean) => {
    if (!data) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/estimate-reviews/${reviewId}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lines, note, submit }),
      });
      const body = await r.json();
      if (!r.ok) {
        toast.error(submit ? "Couldn't send it back" : "Couldn't save", { description: body.error });
        return;
      }
      setData({ ...data, review: body.review });
      setLines(body.review.proposed_lines);
      setDirty(false);
      if (submit) {
        if (body.review.requested_by) {
          notifyUsers(
            [body.review.requested_by],
            `${me || "Someone"} sent back their review of "${data.estimate.title}"`,
            `/proposals/${body.review.proposal_id}`,
            null,
            { email: true },
          );
        }
        toast.success(`Sent back to ${data.requested_by_name ?? "the estimate's creator"}`);
      } else toast.success("Saved");
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return (
      <div className="flex flex-col gap-4">
        <BackLink />
        <p className="text-sm text-destructive">{error}</p>
      </div>
    );
  }
  if (!data) return <ListSkeleton rows={6} />;

  const { review, estimate } = data;
  const open = review.status === "pending";
  const changes = diffLines(review.base_lines, lines);
  const total = lines.reduce((s, l) => s + l.hours, 0);
  const startTotal = review.base_lines.reduce((s, l) => s + l.hours, 0);

  return (
    <div className="flex flex-col gap-6">
      <BackLink />
      <WorkspacePageHeader
        eyebrow={`${DISCIPLINE_LABEL[review.discipline]} review`}
        title={<span className="wrap-break-word">{estimate.title}</span>}
        description={[
          estimate.client_name ? `Client: ${estimate.client_name}` : null,
          data.requested_by_name ? `Asked by ${data.requested_by_name}` : null,
          format(parseISO(review.requested_at), "MMM d, yyyy"),
        ]
          .filter(Boolean)
          .join(" · ")}
      />

      {review.request_note ? (
        <blockquote className="rounded-lg border-l-4 border-primary/50 bg-muted/40 px-3 py-2 text-sm whitespace-pre-wrap">
          {review.request_note}
        </blockquote>
      ) : null}

      {!open ? (
        <p className="rounded-lg border bg-muted/30 px-3 py-2 text-sm" role="status">
          {review.status === "accepted"
            ? "Accepted: your changes are on the estimate. Nothing more to do."
            : `Sent back${review.submitted_at ? ` on ${format(parseISO(review.submitted_at), "MMM d")}` : ""}. Waiting for ${data.requested_by_name ?? "the creator"} to accept it.`}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          Check each task&apos;s hours, fix what&apos;s off, add what&apos;s missing and remove what doesn&apos;t
          belong. {`Your ${DISCIPLINE_LABEL[review.discipline].toLowerCase()} tasks are highlighted.`} Nothing
          changes on the estimate until it&apos;s accepted. You can also edit it as a spreadsheet: download the CSV,
          edit it, upload it back.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 flex-1 text-base font-semibold">
          {`Tasks · ${formatHours(total)} h`}
          {total !== startTotal ? (
            <span className="ml-2 text-sm font-normal text-muted-foreground">{`(was ${formatHours(startTotal)} h)`}</span>
          ) : null}
        </h2>
        <LinesCsvActions
          before={lines}
          filename={csvFilename(estimate.title)}
          canUpload={open}
          onImport={setCsv}
        />
      </div>

      <div className="overflow-x-auto rounded-xl border">
        <table className="w-full min-w-[52rem] text-sm">
          <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Task</th>
              <th className="px-2 py-2 font-medium">Role</th>
              <th className="px-2 py-2 font-medium">Tier</th>
              <th className="px-2 py-2 font-medium">Qty</th>
              <th className="px-2 py-2 font-medium">Hours each</th>
              <th className="px-2 py-2 text-right font-medium">Total</th>
              <th className="w-10" />
            </tr>
          </thead>
          <tbody className="divide-y">
            {lines.map((l, i) => {
              const mine = disciplineOfRole(l.responsible) === review.discipline;
              return (
                <tr key={keyOf(l, i)} className={cn(mine && "bg-primary/5")}>
                  <td className="px-3 py-1.5">
                    <Input
                      aria-label="Task"
                      value={l.title}
                      disabled={!open}
                      onChange={(e) => edit(i, { title: e.target.value })}
                    />
                    {l.module ? <span className="text-xs text-muted-foreground">{l.module}</span> : null}
                  </td>
                  <td className="px-2 py-1.5">
                    <Select
                      disabled={!open}
                      value={`${l.responsible}|${l.level}`}
                      onValueChange={(v) => {
                        const [responsible, level] = v.split("|");
                        edit(i, { responsible, level: Number(level) === 2 ? 2 : 1 });
                      }}
                    >
                      <SelectTrigger size="sm" className="w-44" aria-label="Role">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {RESPONSIBLE_ROLES.flatMap((r) =>
                          [1, 2].map((lv) => (
                            <SelectItem key={`${r}|${lv}`} value={`${r}|${lv}`}>
                              {`${r} L${lv}`}
                            </SelectItem>
                          )),
                        )}
                      </SelectContent>
                    </Select>
                  </td>
                  <td className="px-2 py-1.5">
                    <Select
                      disabled={!open}
                      value={l.tier}
                      onValueChange={(v) => edit(i, { tier: v as ProposalTier })}
                    >
                      <SelectTrigger size="sm" className="w-36" aria-label="Tier">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {TIERS.map((t) => (
                          <SelectItem key={t.value} value={t.value}>
                            {t.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      aria-label="Quantity"
                      type="number"
                      min={1}
                      step={1}
                      className="w-20"
                      disabled={!open}
                      value={l.quantity}
                      onChange={(e) => edit(i, { quantity: Math.max(1, Number(e.target.value) || 1) })}
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <Input
                      aria-label="Hours each"
                      type="number"
                      min={0}
                      step={0.25}
                      className="w-24"
                      disabled={!open}
                      value={l.base_hours}
                      onChange={(e) => edit(i, { base_hours: Math.max(0, Number(e.target.value) || 0) })}
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right tabular-nums">{`${formatHours(l.hours)} h`}</td>
                  <td className="px-1 py-1.5">
                    {open ? (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-8"
                        aria-label={`Remove ${l.title || "task"}`}
                        onClick={() => {
                          setLines((ls) => ls.filter((_, j) => j !== i));
                          setDirty(true);
                        }}
                      >
                        <Trash2 className="size-4" aria-hidden />
                      </Button>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {open ? (
        <Button
          variant="outline"
          size="sm"
          className="w-fit gap-1.5"
          onClick={() => {
            setLines((ls) => [
              ...ls,
              {
                ...newLine(),
                responsible: review.discipline === "creative" ? "Creative" : "IT",
              },
            ]);
            setDirty(true);
          }}
        >
          <Plus className="size-3.5" aria-hidden />
          Add task
        </Button>
      ) : null}

      <section className="flex flex-col gap-2">
        <h2 className="text-base font-semibold">Your changes</h2>
        <ReviewChangesList changes={changes} />
      </section>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor="reply-note">{`Note to ${data.requested_by_name ?? "the creator"}`}</Label>
        <Textarea
          id="reply-note"
          value={note}
          maxLength={2000}
          disabled={!open}
          placeholder="e.g. The checkout needs a custom payment step; I added 6 h for it."
          onChange={(e) => {
            setNote(e.target.value);
            setDirty(true);
          }}
        />
      </div>

      {open ? (
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" disabled={busy || !dirty} onClick={() => void save(false)}>
            Save draft
          </Button>
          <Button className="gap-1.5" disabled={busy} onClick={() => void save(true)}>
            <Send className="size-3.5" aria-hidden />
            {hasChanges(changes) ? "Send back with changes" : "Send back: hours look right"}
          </Button>
        </div>
      ) : null}

      <ReviewChangesDialog
        open={csv !== null}
        onOpenChange={(o) => !o && setCsv(null)}
        title="Upload CSV"
        description="Rows are matched to tasks by the ID column. A row without an ID is a new task; a task missing from the file is removed. This only changes your copy, until you send it back."
        changes={csv?.changes ?? null}
        errors={csv?.errors}
        applyLabel="Use these tasks"
        onApply={() => {
          if (!csv) return;
          setLines(csv.after);
          setDirty(true);
          setCsv(null);
        }}
      />
    </div>
  );
}

function BackLink() {
  return (
    <Button variant="ghost" size="sm" className="w-fit gap-2 px-0" asChild>
      <Link href="/reviews">
        <ArrowLeft className="size-4" aria-hidden />
        All reviews
      </Link>
    </Button>
  );
}
