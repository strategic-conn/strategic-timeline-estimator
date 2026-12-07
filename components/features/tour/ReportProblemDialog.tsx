"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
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
import { Textarea } from "@/components/ui/textarea";
import { FEEDBACK_KINDS, KIND_LABEL, type FeedbackKind } from "@/lib/email/feedback-email";
import { cn } from "@/lib/utils";

/** "Report a problem" (? menu). Sends to /api/feedback, which emails the team. */
export function ReportProblemDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const pathname = usePathname();
  const [kind, setKind] = React.useState<FeedbackKind>("bug");
  const [summary, setSummary] = React.useState("");
  const [details, setDetails] = React.useState("");
  const [sending, setSending] = React.useState(false);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (summary.trim().length < 3) return;
    setSending(true);
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          summary,
          details,
          // The page they were on, query included (e.g. ?tab=), never the host.
          page: pathname + window.location.search,
          browser: navigator.userAgent,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; message?: string };
      if (!res.ok) {
        toast.error("Couldn't send your report", {
          description: body.message ?? body.error ?? "Please try again.",
        });
        return;
      }
      toast.success("Thanks — sent to the team", {
        description: "They'll reply by email if they need more.",
      });
      setSummary("");
      setDetails("");
      setKind("bug");
      onOpenChange(false);
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={send} className="flex flex-col gap-4">
          <DialogHeader>
            <DialogTitle>Report a problem</DialogTitle>
            <DialogDescription>
              Goes straight to the team. The page you&apos;re on and your browser are added for you.
            </DialogDescription>
          </DialogHeader>

          <fieldset className="flex flex-wrap gap-2">
            <legend className="sr-only">What kind of report</legend>
            {FEEDBACK_KINDS.map((k) => (
              <label
                key={k}
                className={cn(
                  "min-h-9 cursor-pointer rounded-md border px-3 py-1.5 text-sm has-focus-visible:ring-2 has-focus-visible:ring-ring",
                  kind === k ? "border-primary bg-primary/10 font-medium" : "text-muted-foreground",
                )}
              >
                <input
                  type="radio"
                  name="kind"
                  value={k}
                  checked={kind === k}
                  onChange={() => setKind(k)}
                  className="sr-only"
                />
                {KIND_LABEL[k]}
              </label>
            ))}
          </fieldset>

          <div className="flex flex-col gap-1.5">
            <Label htmlFor="report-summary">In a few words</Label>
            <Input
              id="report-summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              maxLength={140}
              placeholder="e.g. Save button does nothing on Line items"
              required
              autoFocus
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="report-details">What did you do, and what did you expect?</Label>
            <Textarea
              id="report-details"
              value={details}
              onChange={(e) => setDetails(e.target.value)}
              maxLength={4000}
              rows={5}
              placeholder={"1. I opened…\n2. I clicked…\nI expected… but…"}
            />
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={sending || summary.trim().length < 3}>
              {sending ? "Sending…" : "Send report"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
