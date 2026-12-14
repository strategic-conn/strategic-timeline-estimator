"use client";

import * as React from "react";
import Link from "next/link";
import { format, parseISO } from "date-fns";

import { ListSkeleton } from "@/components/common/list-skeleton";
import { WorkspacePageHeader } from "@/components/layouts/workspace-page-header";
import { Badge } from "@/components/ui/badge";
import { DISCIPLINE_LABEL, type Discipline, type ReviewStatus } from "@/lib/estimator/review";

type Row = {
  id: string;
  title: string;
  client_name: string | null;
  discipline: Discipline;
  status: ReviewStatus;
  requested_by_name: string | null;
  requested_at: string;
};

const LABEL: Record<ReviewStatus, string> = {
  pending: "To review",
  submitted: "Sent back",
  accepted: "Accepted",
};

/** /reviews — estimates someone asked me to check the hours of. */
export function ReviewsList() {
  const [rows, setRows] = React.useState<Row[] | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    fetch("/api/estimate-reviews")
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error ?? "Couldn't load your reviews.");
        setRows(body.reviews);
      })
      .catch((e: Error) => setError(e.message));
  }, []);

  return (
    <div className="flex flex-col gap-6">
      <WorkspacePageHeader
        eyebrow="Estimates"
        title="Estimate reviews"
        description="Estimates you were asked to check the hours of. You see hours only, never prices."
      />
      {error ? (
        <p className="text-sm text-destructive">{error}</p>
      ) : rows === null ? (
        <ListSkeleton rows={3} />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nobody has asked you to review an estimate yet.</p>
      ) : (
        <ul className="flex flex-col divide-y rounded-xl border">
          {rows.map((r) => (
            <li key={r.id}>
              <Link
                href={`/reviews/${r.id}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 hover:bg-muted/50"
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-medium wrap-break-word">{r.title}</span>
                  <span className="block text-xs text-muted-foreground">
                    {[
                      r.client_name,
                      DISCIPLINE_LABEL[r.discipline],
                      r.requested_by_name ? `asked by ${r.requested_by_name}` : null,
                      format(parseISO(r.requested_at), "MMM d"),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <Badge variant={r.status === "pending" ? "default" : "outline"}>{LABEL[r.status]}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
