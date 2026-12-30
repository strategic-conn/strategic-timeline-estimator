"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { FileText, Save, Sparkles, TriangleAlert, Upload, X } from "lucide-react";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { DEFAULT_PLATFORM } from "@/lib/proposal-catalog";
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
import { Textarea } from "@/components/ui/textarea";
import { ZohoAccountLookup } from "@/components/features/proposals/ZohoAccountLookup";
import {
  contextFromAnswers,
  linesFromDraft,
  schedulePlanFromAnswers,
  uncoveredRequirements,
} from "@/lib/esther/estimate/build";
import { splitAssumed, unworded, withWording } from "@/lib/esther/estimate/statements";
import type { CatalogActual } from "@/lib/esther/estimate/history";
import {
  ACCEPTED_EXTENSIONS,
  ACCEPTED_LABEL,
  MAX_FILE_BYTES,
  type DraftResult,
  type ScanResult,
  type StatementsRequest,
  type StatementsResult,
} from "@/lib/esther/estimate/types";
import { cn } from "@/lib/utils";
import { isPastDay } from "@/lib/utils/relative-dates";
import { EstherFace } from "@/components/features/esther-estimate/EstherFace";
import { useProposalEstimatorStore } from "@/store/proposal-estimator-store";
import { useAuthStore } from "@/store/auth-store";
import type { ProposalContext, ProposalZohoLink } from "@/types/proposal.types";

import { DealBreakersFields } from "@/components/features/proposals/DealBreakers";
import {
  ConstraintFields,
  EMPTY_CONSTRAINT,
  type ConstraintDraft,
  rushOf,
} from "@/components/features/proposals/ProjectConstraint";
import {
  constraintAnswersMissing,
  constraintsOf,
  constraintStrategy,
  dealBreakersFor,
  hasScope,
  hasTime,
  lockedDealBreakers,
} from "@/lib/estimator/constraints";
import type { ConstraintKey } from "@/types/proposal.types";
import type { DealBreakers } from "@/lib/estimator/deal-breakers";

import { EstherDetails, initialDraft, toConfirmed, type DetailsDraft } from "./EstherDetails";
import { EstherMagic } from "./EstherMagic";
import { EstherOutlook } from "./EstherOutlook";
import { useFloor, useOutlook, useRushBefore } from "@/hooks/useFeasibility";
import { checkFeasibility, isRush, tooLowText } from "@/lib/estimator/feasibility";
import { loadEstherDocument, removeEstherDocument, storeEstherDocument } from "@/lib/esther/estimate/documents";
import { RiskReviewPanel } from "@/components/features/proposals/RiskReview";
import { estherPreRunReview, reviewKey } from "@/lib/estimator/pre-run-review";
import { STARTING_POINT_OPTIONS } from "@/lib/discovery/constants";
import { PROPOSAL_PLATFORM_OPTIONS } from "@/lib/proposal-catalog";

/**
 * "Let Esther estimate" — drop the client's document, Esther reads it, asks
 * what's missing, and drafts an estimate that opens in the editor ready for a
 * developer to review. Same end state as a coordinator finishing a manual
 * draft: a line-items estimate, Setup's context and the Adjust tab's schedule
 * filled in, custom lines marked "to confirm".
 *
 * Steps: drop → reading (scan) → details → drafting → saved + opened.
 * Nothing is written until the very end, unless the coordinator picks "Save
 * and finish later" on the questions: that saves her reading + the answers on
 * a placeholder estimate (`context.esther_pending`, revision 3), reopened from
 * the editor with `resume`. The client's file is never kept, so a resumed
 * flow asks for it again before drafting; the placeholder is replaced by the
 * real estimate.
 */

type Step = "drop" | "reading" | "details" | "drafting";

const ACCEPT = ACCEPTED_EXTENSIONS.join(",");

async function post<T>(url: string, body: FormData, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { method: "POST", body, signal });
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(
      data?.error ??
        (res.status === 504
          ? "Esther took too long. Try again, or split the document."
          : "Esther ran into a problem. Please try again."),
    );
  }
  return data as T;
}

/** What she read: the same document and note never need a second (paid) reading. */
const documentKey = (file: File | null, pasted: string | null, note: string) =>
  JSON.stringify([pasted ?? (file ? [file.name, file.size] : null), note]);

type Pending = NonNullable<ProposalContext["esther_pending"]>;

function DeadlineHint({ given }: { given: boolean }) {
  return given ? null : (
    <p className="text-xs text-muted-foreground">
      {"Don't have the date yet? Leave it blank. Esther looks for it in the document, then asks you."}
    </p>
  );
}

export function EstherEstimateFlow({
  open,
  onOpenChange,
  resume,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Continue a saved "finish later" estimate (mount only while open). */
  resume?: { quoteId: string; pending: Pending; zoho: ProposalZohoLink | null };
}) {
  const router = useRouter();
  const createEstimate = useProposalEstimatorStore((s) => s.createEstimateFromEsther);
  const userName = useAuthStore((s) => s.user.name);
  const updateProposal = useProposalEstimatorStore((s) => s.updateProposal);
  const deleteProposal = useProposalEstimatorStore((s) => s.deleteProposal);

  // Resumed: back where it was saved — her first screen, or the conversation.
  const [step, setStep] = React.useState<Step>(
    resume ? (resume.pending.step ?? (resume.pending.scan ? "details" : "drop")) : "drop",
  );
  const [file, setFile] = React.useState<File | null>(null);
  const [pasteMode, setPasteMode] = React.useState(Boolean(resume?.pending.pasted));
  const [pasted, setPasted] = React.useState(resume?.pending.pasted ?? "");
  /** The step of her conversation on screen, kept by "Save and finish later". */
  const detailsAt = React.useRef<string | null>(resume?.pending.at ?? null);
  /** The client's file kept privately for this waiting estimate (0057). */
  const storedPath = React.useRef<string | null>(resume?.pending.file_path ?? null);
  const [note, setNote] = React.useState(resume?.pending.note ?? "");
  const [readKey, setReadKey] = React.useState<string | null>(
    resume?.pending.scan && resume.pending.pasted ? documentKey(null, resume.pending.pasted, resume.pending.note ?? "") : null,
  );
  const [loadingFile, setLoadingFile] = React.useState(Boolean(resume?.pending.file_path));
  React.useEffect(() => {
    const path = resume?.pending.file_path;
    if (!path) return;
    let live = true;
    void loadEstherDocument(path, resume.pending.file_name).then((f) => {
      if (!live) return;
      if (f) {
        setFile(f);
        if (resume.pending.scan) setReadKey(documentKey(f, null, resume.pending.note ?? ""));
      }
      else storedPath.current = null; // gone: it's dropped again before Build
      setLoadingFile(false);
    });
    return () => {
      live = false;
    };
    // Once, when the waiting estimate opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [dealBreakers, setDealBreakers] = React.useState<DealBreakers>(resume?.pending.deal_breakers ?? { picked: [] });
  // The project constraints — required, like the New-estimate dialog's. The
  // budget is asked on the (locked) Budget cap deal-breaker, so it's asked once.
  const [constraint, setConstraintDraft] = React.useState<ConstraintDraft>(() => {
    const c = resume?.pending.constraint as { keys?: ConstraintKey[]; value?: string; requirements_complete: boolean | null; strategy: ConstraintDraft["strategy"] } | null | undefined;
    // Typed on the first screen, then maybe changed in the conversation: the later one wins.
    const typed = resume?.pending.deadline ?? "";
    const deadline = typed && (resume?.pending.draft?.hard_deadline ?? typed);
    if (!c) return { ...EMPTY_CONSTRAINT, deadline };
    // A "finish later" saved by the first cut carries a single `value`.
    const keys = c.keys ?? constraintsOf({ context: { constraint: (c.value ?? null) as never } }) ?? null;
    return { ...EMPTY_CONSTRAINT, deadline, constraints: keys, requirementsComplete: c.requirements_complete, strategy: c.strategy };
  });
  const setConstraint = (next: ConstraintDraft) => {
    setConstraintDraft(next);
    setDealBreakers((db) => dealBreakersFor(db, next.constraints));
  };
  // The deadline typed here: used as is, so she doesn't ask for it again (unless
  // the document gives another date). Optional: left blank, she looks for it in
  // the document and asks. Half-typed years ("0002-…") and past days don't count, and hold the read back.
  const typedDeadline =
    hasTime(constraint.constraints) || dealBreakers.picked.includes("deadline") ? constraint.deadline : "";
  const givenDeadline =
    /^20\d{2}-\d{2}-\d{2}$/.test(typedDeadline) && !isPastDay(typedDeadline) ? typedDeadline : "";
  // Deadline + budget are checked elsewhere (optional here; the deal-breaker's amount).
  const constraintGaps = constraintAnswersMissing({ ...constraint, deadline: "0000-00-00", budget: 1 });
  const scopeBlocked = hasScope(constraint.constraints) && constraint.requirementsComplete !== true;
  const confirmedConstraint = constraint.constraints
    ? {
        keys: constraint.constraints,
        requirements_complete: hasScope(constraint.constraints) ? constraint.requirementsComplete : null,
        strategy: constraint.constraints.length ? null : constraint.strategy,
      }
    : null;
  const [dragging, setDragging] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [scan, setScan] = React.useState<ScanResult | null>(
    // An older saved reading has no rough figure (0 = unknown) and no worded answers.
    resume?.pending.scan
      ? {
          ...resume.pending.scan,
          rough_hours: resume.pending.scan.rough_hours ?? 0,
          questions: resume.pending.scan.questions.map((q) => ({ ...q, statements: q.statements ?? [] })),
        }
      : null,
  );
  /**
   * A reading saved before she wrote quote sentences gets them here, once: kept
   * on the waiting estimate as soon as they arrive, even if this was closed. If
   * it fails the plain answers stay and she words them when she drafts.
   */
  const [wording, setWording] = React.useState<"idle" | "busy" | "failed">(() =>
    scan && unworded(scan.questions).length ? "busy" : "idle",
  );
  const wordingAsked = React.useRef(false);
  React.useEffect(() => {
    if (wording !== "busy" || wordingAsked.current || !resume || !scan) return;
    wordingAsked.current = true; // one paid call, also under StrictMode
    const { quoteId, pending } = resume;
    const asked = unworded(scan.questions).map((q) => ({
      id: q.id,
      question: q.question,
      kind: q.kind,
      options: q.options,
      answer: splitAssumed(pending.draft?.extra[q.id]?.trim() || q.suggested).answer,
    }));
    void (async () => {
      try {
        const res = await fetch("/api/esther/statements", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ summary: scan.summary, questions: asked } satisfies StatementsRequest),
        });
        if (!res.ok) throw new Error();
        const { questions } = (await res.json()) as StatementsResult;
        const worded = (s: ScanResult): ScanResult => ({ ...s, questions: withWording(s.questions, asked, questions) });
        setScan((s) => (s ? worded(s) : s));
        setWording(unworded(worded(scan).questions).length ? "failed" : "idle");
        // Onto the row as it is NOW: it may have been saved again meanwhile, or be gone.
        const now = useProposalEstimatorStore.getState().proposals.find((p) => p.id === quoteId)?.context;
        if (now?.esther_pending?.scan) {
          updateProposal(quoteId, {
            context: { ...now, esther_pending: { ...now.esther_pending, scan: worded(now.esther_pending.scan) } },
          });
        }
      } catch {
        setWording("failed");
      }
    })();
  }, [wording, resume, scan, updateProposal]);
  const [fileName, setFileName] = React.useState(resume?.pending.file_name ?? "");
  const [draft, setDraft] = React.useState<DetailsDraft | null>(
    resume?.pending.draft ? { ...resume.pending.draft, skipped: resume.pending.draft.skipped ?? [] } : null,
  );
  // Can it be done at all? Before she reads: against the smallest job there is
  // (free). After: against her rough estimate, before she asks anything.
  const floor = useFloor(open);
  const budgetCap = dealBreakers.picked.includes("budget") ? (dealBreakers.budget_cap ?? null) : null;
  const tooSoon = Boolean(givenDeadline && floor?.launch && givenDeadline < floor.launch);
  const rushBefore = useRushBefore();
  const rushUnconfirmed = isRush(givenDeadline, rushBefore) && constraint.rushFor !== givenDeadline;
  const tooLow = Boolean(budgetCap && floor && budgetCap < floor.price);
  // A deadline already past is asked about in the conversation, not judged here.
  const deadline = draft?.hard_deadline && !isPastDay(draft.hard_deadline) ? draft.hard_deadline : null;
  const outlook = useOutlook(
    scan && draft
      ? {
          roughHours: scan.rough_hours,
          platform: draft.platform ?? DEFAULT_PLATFORM,
          // Against a deadline, judge the fastest plan there is.
          strategy: deadline ? "quick" : (constraintStrategy(constraint.constraints) ?? constraint.strategy ?? "efficient"),
          start: draft.start_date,
          reviewDays: draft.review_days,
        }
      : null,
  );
  const outlookCheck = outlook ? checkFeasibility(outlook, { deadline, budget: budgetCap }) : null;
  // "Continue anyway" belongs to these limits: change one and it's asked again.
  const limitsKey = `${deadline}|${budgetCap}`;
  const [acceptedLimits, setAcceptedLimits] = React.useState<string | null>(null);
  const outlookBlocks = Boolean(
    outlookCheck?.blocks && (outlookCheck.impossible || acceptedLimits !== limitsKey),
  );
  // Risks & assumptions, confirmed before she drafts (it costs tokens). The
  // confirmation belongs to the list it was given for: change an answer and
  // the list changes, so it has to be confirmed again.
  const preRun =
    scan && draft
      ? estherPreRunReview({
          // A date the coordinator typed is never "Esther's guess".
          scan: givenDeadline ? { ...scan, hard_deadline: { value: givenDeadline, source: "none", quote: "" } } : scan,
          answers: draft,
          labels: {
            platform: PROPOSAL_PLATFORM_OPTIONS.find((p) => p.value === draft.platform)?.label,
            starting_point: STARTING_POINT_OPTIONS.find((o) => o.value === draft.starting_point)?.label,
          },
          constraints: constraint.constraints,
          budget: dealBreakers.budget_cap ?? null,
          outlook: outlookCheck?.messages,
          rushBefore,
        })
      : null;
  const [ack, setAck] = React.useState<{ key: string; at: string } | null>(null);
  const reviewed = Boolean(wording !== "busy" && preRun && ack?.key === reviewKey(preRun));
  const [zoho, setZoho] = React.useState<ProposalZohoLink | null>(resume?.zoho ?? null);
  const [lookupOpen, setLookupOpen] = React.useState(false);
  /** A draft was tried: coming back (failed / stopped) lands on the review. */
  const [tried, setTried] = React.useState(false);
  const abortRef = React.useRef<AbortController | null>(null);
  const fileInput = React.useRef<HTMLInputElement>(null);

  const reset = () => {
    abortRef.current?.abort();
    setStep("drop");
    setFile(null);
    setPasteMode(false);
    setPasted("");
    setNote("");
    setConstraintDraft(EMPTY_CONSTRAINT);
    setDealBreakers({ picked: [] });
    setError(null);
    setScan(null);
    setDraft(null);
    setReadKey(null);
    setAcceptedLimits(null);
    setZoho(null);
    setTried(false);
  };

  const close = () => {
    reset();
    onOpenChange(false);
  };

  const pick = (f: File | undefined | null) => {
    if (!f) return;
    const ext = `.${f.name.toLowerCase().split(".").pop()}`;
    if (!(ACCEPTED_EXTENSIONS as readonly string[]).includes(ext)) {
      setError(ACCEPTED_LABEL);
      return;
    }
    if (f.size > MAX_FILE_BYTES) {
      setError("That file is over 4 MB. Paste the text instead.");
      return;
    }
    setError(null);
    setFile(f);
  };

  /** The document, sent with both calls (the server reads it again for the draft). */
  const documentForm = () => {
    const form = new FormData();
    if (!pasteMode && file) form.set("file", file);
    else form.set("text", pasted);
    return form;
  };

  // A ticked deal-breaker needs its amount / list before Esther can use it.
  const dealIncomplete = dealBreakers.picked.some(
    (k) =>
      (k === "budget" && !((dealBreakers.budget_cap ?? 0) > 0)) ||
      (k === "must_haves" && !dealBreakers.must_haves?.trim()) ||
      (k === "other" && !dealBreakers.other?.trim()),
  );
  const canRead =
    (pasteMode ? pasted.trim().length >= 40 : Boolean(file)) && !dealIncomplete &&
    constraintGaps.length === 0 &&
    // Scope is fixed but not all in: reading now would be paid for twice.
    !scopeBlocked &&
    typedDeadline === givenDeadline &&
    !tooSoon &&
    !rushUnconfirmed &&
    !tooLow;
  const currentKey = documentKey(file, pasteMode ? pasted : null, note);
  const alreadyRead = Boolean(scan && draft && readKey === currentKey);

  const read = async () => {
    if (alreadyRead) {
      // Same document, same note: go on with the reading she already has.
      if (givenDeadline) setDraft((d) => (d ? { ...d, hard_deadline: givenDeadline } : d));
      setStep("details");
      return;
    }
    const ctl = new AbortController();
    abortRef.current = ctl;
    setError(null);
    setStep("reading");
    try {
      const form = documentForm();
      form.set("note", note);
      const res = await post<{ scan: ScanResult; fileName: string }>("/api/esther/scan", form, ctl.signal);
      setScan(res.scan);
      setFileName(res.fileName);
      const first = initialDraft(res.scan);
      setDraft(givenDeadline ? { ...first, hard_deadline: givenDeadline } : first);
      setReadKey(currentKey);
      setAcceptedLimits(null);
      setTried(false);
      setStep("details");
    } catch (e) {
      if (ctl.signal.aborted) return;
      setError((e as Error).message);
      setStep("drop");
    }
  };

  // Resumed: the client's file wasn't kept, so drafting needs it again.
  const hasDocument = pasteMode ? pasted.trim().length >= 40 : Boolean(file);
  const [needDocument, setNeedDocument] = React.useState(false);

  /**
   * "Save and finish later", from her first screen or anywhere in the
   * conversation: everything on screen, the step it was on, and the client's
   * document (pasted text in the row, a file in the private bucket, 0057).
   */
  const [saving, setSaving] = React.useState(false);
  const saveLater = async () => {
    setSaving(true);
    try {
      // Keep the file once; a different file replaces the stored one.
      let filePath = storedPath.current;
      let newlyStored: string | null = null;
      if (!pasteMode && file && !(filePath && filePath.endsWith(`/${file.name.replace(/[^\w.\- ]+/g, "_").slice(-120)}`))) {
        const kept = await storeEstherDocument(file);
        newlyStored = kept;
        if (kept && filePath) void removeEstherDocument(filePath);
        filePath = kept ?? filePath;
      }
      if (pasteMode && filePath) {
        void removeEstherDocument(filePath);
        filePath = null;
      }
      storedPath.current = filePath;
      const pending: Pending = {
        scan,
        draft,
        step: scan && draft && step === "details" ? "details" : "drop",
        at: detailsAt.current,
        file_path: filePath,
        pasted: pasteMode ? pasted : null,
        deal_breakers: dealBreakers,
        constraint: confirmedConstraint,
        deadline: givenDeadline,
        note,
        file_name: pasteMode ? "Pasted scope" : (file?.name ?? fileName),
        saved_at: new Date().toISOString(),
      };
      const answers = draft ? toConfirmed(draft) : null;
      const title = answers?.title || scan?.project_title || (file ? `Esther: ${file.name}` : "Esther estimate");
      if (resume) {
        updateProposal(resume.quoteId, { title, zoho, context: { esther_pending: pending } });
      } else {
        const id = await createEstimate({
          title,
          client_name: answers?.client_name || undefined,
          platform: answers?.platform ?? DEFAULT_PLATFORM,
          zoho,
          requirements_unclear: false,
          line_items: [],
          context: { esther_pending: pending },
          schedule_plan: answers ? schedulePlanFromAnswers(answers) : { strategy: "efficient" },
        });
        if (!id) {
          if (newlyStored) void removeEstherDocument(newlyStored);
          return;
        }
      }
      const fileKept = pasteMode || !file || Boolean(filePath);
      toast.success("Saved — finish it later", {
        description: fileKept
          ? "It's in your estimates as \"Waiting for your answers\". Continue with Esther picks up right here."
          : "It's in your estimates as \"Waiting for your answers\". The file couldn't be kept, so you'll drop it again before Esther drafts.",
      });
    } finally {
      setSaving(false);
    }
    close();
    if (!resume) router.push("/proposals");
  };

  const build = async () => {
    if (!scan || !draft) return;
    if (!hasDocument) {
      setNeedDocument(true);
      setStep("drop");
      return;
    }
    const ctl = new AbortController();
    abortRef.current = ctl;
    setError(null);
    setTried(true);
    setStep("drafting");
    const answers = {
      ...toConfirmed(draft),
      deal_breakers: dealBreakers.picked.length ? dealBreakers : null,
      constraint: confirmedConstraint,
    };
    try {
      const form = documentForm();
      form.set("scan", JSON.stringify(scan));
      form.set("answers", JSON.stringify(answers));
      const { draft: result, history } = await post<{
        draft: DraftResult;
        history?: { used: string[]; actuals: Record<number, CatalogActual>; references?: number };
      }>("/api/esther/draft", form, ctl.signal);
      if (ctl.signal.aborted) return;

      const lines = linesFromDraft(result, answers.platform, history?.actuals ?? {});
      const meta = {
        file_name: fileName,
        drafted_at: new Date().toISOString(),
        summary: scan.summary,
        requirements: scan.requirements,
        uncovered: uncoveredRequirements(scan, result),
        open_questions: result.open_questions,
        based_on: history?.used ?? [],
        references_used: history?.references ?? 0,
        review_ack: preRun && ack ? { ...preRun, by: userName || "Someone", at: ack.at } : undefined,
        skipped: (answers.skipped ?? []).map((qid) => ({
          question: scan.questions.find((q) => q.id === qid)?.question ?? qid,
          by: userName || "Someone",
          at: new Date().toISOString(),
        })),
      };
      const id = await createEstimate({
        title: answers.title,
        client_name: answers.client_name || undefined,
        platform: answers.platform,
        zoho,
        // Scope's "we have every requirement" locks "not pinned down" off.
        requirements_unclear: hasScope(constraint.constraints) ? false : result.requirements_unclear,
        line_items: lines,
        context: contextFromAnswers(answers, result, meta, scan.questions),
        schedule_plan: schedulePlanFromAnswers(answers),
      });
      if (!id) {
        setStep("details");
        return;
      }
      // The placeholder from "Save and finish later" is replaced by the real one
      // (deleting it also removes the kept file); a file kept by a save in this
      // same session goes too.
      if (resume) deleteProposal(resume.quoteId);
      if (storedPath.current && storedPath.current !== resume?.pending.file_path) void removeEstherDocument(storedPath.current);
      storedPath.current = null;
      const toConfirm = lines.filter((l) => l.catalog_id == null && l.hours_confirmed === false).length;
      toast.success("Esther's estimate is ready", {
        description: toConfirm
          ? `${lines.length} lines. ${toConfirm} new ${toConfirm === 1 ? "task needs" : "tasks need"} a developer to confirm the hours.`
          : `${lines.length} lines, all from your catalog.`,
      });
      close();
      router.push(`/proposals/${id}`);
    } catch (e) {
      if (ctl.signal.aborted) return;
      setError((e as Error).message);
      setStep("details");
    }
  };

  const cancelWork = () => {
    abortRef.current?.abort();
    setStep(step === "drafting" ? "details" : "drop");
  };

  const busy = step === "reading" || step === "drafting";

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!v) close();
        }}
      >
        <DialogContent
          className="sm:max-w-2xl"
          // A stray click outside would throw away the answers (or a running
          // read). Close with the ✕ or Cancel only.
          onInteractOutside={(e) => e.preventDefault()}
          data-testid="esther-flow"
        >
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <EstherFace mood={error ? "sorry" : "idle"} className="size-7" />
              Let Esther estimate
            </DialogTitle>
            <DialogDescription>
              {step === "details"
                ? "A few quick questions, then Esther drafts the estimate."
                : "Drop the client's scope. Esther reads it, asks what's missing, and drafts an estimate for your team to review."}
            </DialogDescription>
          </DialogHeader>

          {error ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
            >
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              {error}
            </p>
          ) : null}

          {step === "drop" ? (
            <div className="flex flex-col gap-4">
              {needDocument ? (
                <p className="rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm" data-testid="esther-need-document">
                  {`Drop ${fileName ? `“${fileName}”` : "the client's document"} again. Your answers are kept, but client files never are, and Esther reads it again to draft.`}
                </p>
              ) : null}
              {pasteMode ? (
                <Textarea
                  aria-label="Client's scope"
                  autoFocus
                  value={pasted}
                  onChange={(e) => setPasted(e.target.value)}
                  placeholder="Paste the client's email, brief or scope here…"
                  className="min-h-48 text-sm"
                />
              ) : (
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    pick(e.dataTransfer.files?.[0]);
                  }}
                  className={cn(
                    "flex flex-col items-center gap-3 rounded-xl border-2 border-dashed px-4 py-8 text-center transition-colors",
                    dragging ? "border-primary bg-primary/10" : "border-border bg-muted/30",
                  )}
                  data-testid="esther-dropzone"
                >
                  {file ? (
                    <div className="flex w-full max-w-sm items-center gap-3 rounded-lg border bg-background px-3 py-2 text-left">
                      <FileText className="size-5 shrink-0 text-primary" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{file.name}</span>
                        <span className="text-xs text-muted-foreground">{`${Math.max(1, Math.round(file.size / 1024))} KB`}</span>
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        className="size-8 shrink-0"
                        aria-label="Remove file"
                        onClick={() => setFile(null)}
                      >
                        <X className="size-4" />
                      </Button>
                    </div>
                  ) : (
                    <>
                      <span className="flex size-12 items-center justify-center rounded-full bg-gradient-to-br from-primary to-chart-2 text-primary-foreground" aria-hidden>
                        <Upload className="size-5" />
                      </span>
                      <div>
                        <p className="text-sm font-medium">Drop the client&apos;s document here</p>
                        <p className="text-xs text-muted-foreground">PDF, Word, Excel, CSV or text · up to 4 MB</p>
                      </div>
                    </>
                  )}
                  <Button type="button" variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
                    {file ? "Choose a different file" : "Choose a file"}
                  </Button>
                  <input
                    ref={fileInput}
                    type="file"
                    accept={ACCEPT}
                    className="hidden"
                    data-testid="esther-file-input"
                    onChange={(e) => {
                      pick(e.target.files?.[0]);
                      e.target.value = "";
                    }}
                  />
                </div>
              )}
              <button
                type="button"
                className="w-fit text-sm text-primary dark:text-indigo-300 underline-offset-4 hover:underline"
                onClick={() => {
                  setPasteMode((v) => !v);
                  setError(null);
                }}
              >
                {pasteMode ? "Upload a file instead" : "No file? Paste the text instead"}
              </button>
              {needDocument ? null : (
              <>
              <label className="flex flex-col gap-1.5 text-sm">
                <span className="font-medium">
                  Anything Esther should know? <span className="font-normal text-muted-foreground">(optional)</span>
                </span>
                <Textarea
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  maxLength={1000}
                  rows={2}
                  placeholder="e.g. They already have a logo. Budget is tight."
                />
              </label>
              <fieldset className="flex flex-col gap-2 rounded-xl border border-border/70 p-3" data-testid="esther-constraint">
                <legend className="px-1 text-sm font-medium">
                  {"What has the client fixed? "}
                  <span className="font-normal text-muted-foreground">(required) — tick every one that applies</span>
                </legend>
                <ConstraintFields
                  value={constraint}
                  onChange={setConstraint}
                  idPrefix="esther-constraint"
                  hideBudget
                  earliest={floor?.launch}
                  rushBefore={rushBefore}
                />
                {constraintGaps.length ? (
                  <p className="text-xs text-muted-foreground">{`Still needed: ${constraintGaps.join(", ")}.`}</p>
                ) : hasTime(constraint.constraints) ? (
                  <DeadlineHint given={Boolean(typedDeadline)} />
                ) : null}
              </fieldset>
              <fieldset className="flex flex-col gap-2 rounded-xl border border-border/70 p-3">
                <legend className="px-1 text-sm font-medium">
                  {"Deal-breakers "}
                  <span className="font-normal text-muted-foreground">(optional) — what the client won&apos;t move on</span>
                </legend>
                <DealBreakersFields
                  value={dealBreakers}
                  onChange={setDealBreakers}
                  locked={lockedDealBreakers(constraint.constraints)}
                  // Time asks for the date right above; asked once.
                  deadline={
                    hasTime(constraint.constraints)
                      ? undefined
                      : {
                          value: constraint.deadline,
                          earliest: floor?.launch,
                          rush: rushOf(constraint, rushBefore, (rushFor) => setConstraintDraft((c) => ({ ...c, rushFor }))),
                          onChange: (iso) => setConstraintDraft((c) => ({ ...c, deadline: iso })),
                        }
                  }
                />
                {dealIncomplete ? (
                  <p className="text-xs text-destructive">Fill in the amount or list for each one you ticked.</p>
                ) : tooLow ? (
                  <p role="alert" className="text-xs text-destructive" data-testid="budget-too-low">
                    {tooLowText(budgetCap!, floor!.price)}
                  </p>
                ) : dealBreakers.picked.includes("deadline") && !hasTime(constraint.constraints) ? (
                  <DeadlineHint given={Boolean(typedDeadline)} />
                ) : null}
              </fieldset>
              <p className="text-xs text-muted-foreground">
                {"The document is sent to Anthropic's Claude to read it. Nothing is saved until Esther's estimate is ready, unless you choose Save and finish later."}
              </p>
              </>
              )}
            </div>
          ) : null}

          {busy ? (
            <EstherMagic
              key={step}
              phase={step === "reading" ? "reading" : "drafting"}
              fileName={pasteMode ? "Pasted scope" : (file?.name ?? fileName)}
            />
          ) : null}

          {step === "details" && scan && draft ? (
            <EstherDetails
              scan={scan}
              fileName={fileName}
              draft={draft}
              setDraft={(update) => setDraft((d) => (d ? update(d) : d))}
              zoho={zoho}
              onFindClient={() => setLookupOpen(true)}
              onBack={() => setStep("drop")}
              onBuild={() => void build()}
              onSaveLater={() => void saveLater()}
              startAt={resume?.pending.at ?? null}
              onStepChange={(at) => {
                detailsAt.current = at;
              }}
              startAtReview={tried}
              givenDeadline={givenDeadline}
              onDeadlineChange={(iso) => setConstraintDraft((c) => (c.deadline ? { ...c, deadline: iso } : c))}
              deadlineRequired={dealBreakers.picked.includes("deadline")}
              outlookBlocks={outlookBlocks}
              outlook={
                outlook && outlookCheck ? (
                  <EstherOutlook
                    outlook={outlook}
                    check={outlookCheck}
                    deadlineFixed={hasTime(constraint.constraints) || dealBreakers.picked.includes("deadline")}
                    accepted={acceptedLimits === limitsKey}
                    onAccept={(on) => setAcceptedLimits(on ? limitsKey : null)}
                    onDeadline={(iso) => {
                      setDraft((d) => (d ? { ...d, hard_deadline: iso } : d));
                      setConstraintDraft((c) => ({ ...c, deadline: iso }));
                    }}
                    onBudget={(n) => setDealBreakers((db) => ({ ...db, budget_cap: n }))}
                  />
                ) : null
              }
              blockedBy={[
                ...(outlookBlocks ? ["A deadline and budget the project can fit"] : []),
                ...(scopeBlocked ? ["Every requirement from the client (Scope is fixed)"] : []),
                ...(reviewed ? [] : ["Confirm you've reviewed the risks and assumptions"]),
              ]}
              reviewNotice={(change) => (
                <>
                {preRun ? (
                  <RiskReviewPanel
                    review={preRun}
                    // The deadline's message comes first when it's tight or missed (`checkFeasibility`).
                    riskAction={(risk) =>
                      outlookCheck?.time && outlookCheck.time !== "ok" && risk === `Rough estimate: ${outlookCheck.messages[0]}` ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="my-1 flex"
                          onClick={() => change("hard_deadline")}
                        >
                          Change deadline
                        </Button>
                      ) : null
                    }
                    acknowledged={reviewed}
                    busy={wording === "busy"}
                    answersNote={
                      wording === "busy"
                        ? "Esther is wording your answers for the quote…"
                        : wording === "failed"
                          ? "These are your answers as given. Esther will word them for the quote when she drafts."
                          : null
                    }
                    onAcknowledge={(on) => setAck(on ? { key: reviewKey(preRun), at: new Date().toISOString() } : null)}
                  />
                ) : null}
                {scopeBlocked ? (
                  <div
                    className="flex flex-col gap-2 rounded-lg border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm sm:flex-row sm:items-center"
                    data-testid="esther-scope-gate"
                  >
                    <p className="flex-1">
                      {"The client's scope is fixed, so Esther can't draft until you have every requirement. Save and finish later, or confirm you have them all."}
                    </p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setConstraintDraft((c) => ({ ...c, requirementsComplete: true }))}
                    >
                      Yes, we have them all now
                    </Button>
                  </div>
                ) : null}
                </>
              )}
            />
          ) : null}

          {/* The conversation has its own footer (Back / Next / Build). */}
          {step !== "details" ? (
            <DialogFooter className="sticky -bottom-4 z-10 gap-2 bg-popover sm:items-center">
              {step === "drop" ? (
                <>
                  <Button type="button" variant="outline" onClick={close}>
                    Cancel
                  </Button>
                  {!needDocument && isSupabaseConfigured ? (
                    <Button
                      type="button"
                      variant="ghost"
                      className="gap-1.5 sm:mr-auto sm:order-first"
                      disabled={saving || loadingFile || (!file && !pasted.trim() && !note.trim() && !constraint.constraints)}
                      onClick={() => void saveLater()}
                      data-testid="esther-save-later-drop"
                      title="Saves the document, your note, the constraints and deal-breakers. Come back once you've gathered what's missing."
                    >
                      <Save className="size-4" aria-hidden />
                      {saving ? "Saving…" : "Save and finish later"}
                    </Button>
                  ) : null}
                  {needDocument ? (
                    <Button type="button" className="gap-2" disabled={!hasDocument} onClick={() => void build()}>
                      <Sparkles className="size-4" aria-hidden />
                      Build my estimate
                    </Button>
                  ) : (
                    <Button type="button" className="gap-2" disabled={!canRead} onClick={() => void read()}>
                      <Sparkles className="size-4" aria-hidden />
                      {alreadyRead ? "Continue" : "Let Esther read it"}
                    </Button>
                  )}
                </>
              ) : (
                <Button type="button" variant="outline" onClick={cancelWork}>
                  Stop
                </Button>
              )}
            </DialogFooter>
          ) : null}
        </DialogContent>
      </Dialog>

      {lookupOpen ? (
        <ZohoAccountLookup
          open
          initialQuery={scan?.client_name ?? ""}
          onClose={() => setLookupOpen(false)}
          onSelect={({ account, contact }) => {
            const name = account.name?.trim();
            if (!name) return;
            setDraft((d) => (d ? { ...d, client_name: name } : d));
            setZoho({
              account_id: account.id,
              account: account.name,
              contact_id: contact?.id ?? null,
              contact: contact?.name ?? null,
              contact_email: contact?.email ?? null,
              contact_phone: contact?.phone ?? null,
              web_url: account.webUrl,
              imported_at: new Date().toISOString(),
            });
          }}
        />
      ) : null}
    </>
  );
}
