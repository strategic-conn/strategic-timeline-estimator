"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useAuthStore } from "@/store/auth-store";
import { format, parseISO } from "date-fns";
import { EstherEstimateFlow } from "@/components/features/esther-estimate/EstherEstimateFlow";
import { EstherFace } from "@/components/features/esther-estimate/EstherFace";
import { MissingAnswersDialog } from "@/components/features/proposals/MissingAnswersDialog";
import { RiskReviewDialog } from "@/components/features/proposals/RiskReview";
import { guidedPreRunReview } from "@/lib/estimator/pre-run-review";
import { clearUnresolved, missingRequired } from "@/lib/discovery/unresolved";
import {
  ArrowLeft,
  ArrowRight,
  ChevronDown,
  Compass,
  ExternalLink,
  FileDown,
  FileSpreadsheet,
  FolderPlus,
  Library,
  Link2,
  Package,
  Plus,
  Printer,
  Receipt,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  TriangleAlert,
  Save,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { DiscoveryGantt } from "@/components/features/discovery/DiscoveryGantt";
import { ScopeAssumptionsCard } from "@/components/features/discovery/DiscoveryHoursBreakdown";
import { GanttClient, type PlannedGanttRow } from "@/components/features/gantt/GanttClient";
import {
  poScheduleDrift,
  projectDateRange,
} from "@/lib/sync/estimate-project-sync";
import { DiscoveryHoursBreakdown } from "@/components/features/discovery/DiscoveryHoursBreakdown";
import { DiscoveryRiskBadge } from "@/components/features/discovery/DiscoveryRiskBadge";
import { DiscoveryWizard } from "@/components/features/discovery/DiscoveryWizard";
import { ProposalAccessDenied } from "@/components/features/proposals/ProposalAccessDenied";
import { RiskBufferCard } from "@/components/features/proposals/RiskBufferCard";
import { QuoteRatesCard } from "@/components/features/proposals/QuoteRatesCard";
import { formatRate, rateKey, sortRates } from "@/lib/pricing/hourly-rates";
import { currentRate } from "@/lib/pricing/line-pricing";
import { useHourlyRatesStore } from "@/store/hourly-rates-store";
import { SchedulePreviewPanel } from "@/components/features/proposals/SchedulePreviewPanel";
import { ZohoAccountLookup } from "@/components/features/proposals/ZohoAccountLookup";
import { ZohoDealImport } from "@/components/features/proposals/ZohoDealImport";
import { ProposalAddonsCard } from "@/components/features/proposals/ProposalAddonsCard";
import { ProposalCatalogBrowser } from "@/components/features/proposals/ProposalCatalogBrowser";
import { ProposalDependencyAlert } from "@/components/features/proposals/ProposalDependencyAlert";
import {
  ContextSuggestions,
  ProjectContextCard,
} from "@/components/features/proposals/ProjectContextCard";
import { ProposalPdfPreviewMock } from "@/components/features/proposals/ProposalPdfPreviewMock";
import { WorkspacePageHeader } from "@/components/layouts/workspace-page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  CardAction,
} from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { usePermissions } from "@/hooks/usePermissions";
import { formatLaunchDay, useQuoteSchedule } from "@/hooks/useQuoteSchedule";
import { useRushBefore } from "@/hooks/useFeasibility";
import { useTeamCalendar } from "@/hooks/useTeamCalendar";
import {
  TIER_OPTIONS,
  formatAmount,
  lineAmount,
  lineEffectiveHours,
  lineRate,
  quoteDevHours,
  roundHours,
  quoteIsFrozen,
  quotePricing,
  splitAmount,
  splitHours,
  tierLabel,
  type QuotePricing,
} from "@/lib/constants/proposal-estimator";
import {
  PROPOSAL_STATUS_META,
  PROPOSAL_STATUS_ORDER,
} from "@/lib/constants/proposal-status";
import {
  PROPOSAL_PLATFORM_OPTIONS,
  categoryName,
  platformLabel,
  type CatalogItem,
} from "@/lib/proposal-catalog";
import { analyzeDiscovery, formatHours } from "@/lib/discovery";
import { createEmptyDiscoveryProject } from "@/lib/discovery/constants";
import {
  phaseIdForLineItem,
  quoteHasWork,
  resultFromQuote,
  tentativeProject,
} from "@/lib/discovery/from-line-items";
import { withQuoteAnswers } from "@/lib/discovery/context-inputs";
import { isCustomLine, needsDevConfirm, sendBlockers } from "@/lib/estimator/send-checks";
import { BeforeYouSendCard } from "@/components/features/proposals/BeforeYouSendCard";
import { DealBreakersCard } from "@/components/features/proposals/DealBreakers";
import {
  ConstraintCheckCard,
  ProjectConstraintCard,
  ScopeGateCard,
} from "@/components/features/proposals/ProjectConstraint";
import {
  budgetOf,
  constraintsOf,
  lockedDealBreakers,
  requirementsUnclearLocked,
  scopeGateBlocks,
} from "@/lib/estimator/constraints";
import { dealBreakerStatus } from "@/lib/estimator/deal-breakers";
import {
  csvFilename,
  EstimateReviewCard,
  LinesCsvActions,
  ReviewChangesDialog,
} from "@/components/features/proposals/EstimateReview";
import { useEstimateReviews } from "@/hooks/useEstimateReviews";
import {
  applyLineChanges,
  reviewGate,
  toReviewLines,
  type LineChanges,
} from "@/lib/estimator/review";
import { EstherDraftCard } from "@/components/features/esther-estimate/EstherDraftCard";
import { syncDiscoveryToQuote } from "@/lib/discovery/platform-sync";
import {
  discoveryCoverage,
  type DiscoveryFieldId,
} from "@/lib/discovery/questions";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import {
  PUSHABLE_STAGES,
  canRaisePo,
  canStartProject,
  NO_PRODUCTS_ERROR,
  hasPo,
  hasZohoProducts,
  requestStagePush,
  zohoPushes,
} from "@/lib/zoho/push-state";
import { ZohoSendDialog } from "@/components/features/proposals/ZohoSendDialog";
import { ZohoProductPicker } from "@/components/features/proposals/ZohoProductPicker";
import { ZohoStageSelect } from "@/components/features/proposals/ZohoStageSelect";
import { CreatePoDialog } from "@/components/features/proposals/CreatePoDialog";
import { usePbsPoRefresh } from "@/hooks/usePbsPoRefresh";
import { recordStageChange } from "@/lib/zoho/won-transition";
import { poStatusLabel } from "@/lib/pbs/po-status";
import {
  dealTakenMessage,
  findActiveDealHolder,
} from "@/lib/zoho/deal-exclusivity";
import { useZohoStageRefresh } from "@/hooks/useZohoStageRefresh";
import { cn } from "@/lib/utils";
import { downloadProposalExcel } from "@/lib/utils/proposal-excel-export";
import { downloadProposalPdf } from "@/lib/utils/proposal-pdf-export";
import { useProjectsStore } from "@/store/projects-store";
import { useSprintsStore } from "@/store/sprints-store";
import {
  previewFinish,
  strategyOf,
  useProposalEstimatorStore,
  type SchedulePreview,
} from "@/store/proposal-estimator-store";
import {
  STRATEGY_OPTIONS,
  ScheduleCard,
  SchedulePlanCard,
} from "@/components/features/proposals/SchedulePlanCard";
import type { DiscoveryProject, PhaseId } from "@/types/discovery.types";
import type {
  ClientQuote,
  ProposalLineItem,
  ProposalPlatform,
  ProposalStatus,
  ProposalTier,
  ZohoProductLink,
} from "@/types/proposal.types";
import { tourAnchor } from "@/lib/tours/ids";
import { EstimatorHelp } from "@/components/features/proposals/estimator-help";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";

type ProposalEditorClientProps = {
  proposalId: string;
};

const CUSTOM_GROUP_KEY = "__custom__";

type LineGroup = {
  key: string;
  module: string;
  categoryId: number | null;
  /** Lines with their 1-based position in the full quote (for #refs). */
  lines: { line: ProposalLineItem; index: number }[];
};

function groupLinesByModule(
  lineItems: ProposalLineItem[],
  requirementsUnclear: boolean,
): { groups: LineGroup[]; subtotal: (g: LineGroup) => number } {
  const map = new Map<string, LineGroup>();
  const order: string[] = [];
  lineItems.forEach((line, i) => {
    const key = line.module ? `m:${line.module}` : CUSTOM_GROUP_KEY;
    if (!map.has(key)) {
      map.set(key, {
        key,
        module: line.module ?? "Custom / freehand",
        categoryId: line.category_id ?? null,
        lines: [],
      });
      order.push(key);
    }
    map.get(key)!.lines.push({ line, index: i + 1 });
  });
  const groups = order.map((k) => map.get(k)!);
  const subtotal = (g: LineGroup) =>
    g.lines.reduce(
      (s, { line }) => s + lineEffectiveHours(line, requirementsUnclear),
      0,
    );
  return { groups, subtotal };
}

export function ProposalEditorClient({
  proposalId,
}: ProposalEditorClientProps) {
  const { canExportProposals, role } = usePermissions();
  // Booked time off, folded into every timeline this page draws.
  const teamCalendar = useTeamCalendar();
  const rushBefore = useRushBefore();
  const router = useRouter();
  const projects = useProjectsStore((s) => s.projects);
  const projectsLoaded = useProjectsStore((s) => s.loaded);
  const quote = useProposalEstimatorStore((s) =>
    s.proposals.find((p) => p.id === proposalId),
  );
  const updateProposal = useProposalEstimatorStore((s) => s.updateProposal);
  // Re-check this quote's deal stage on open, so the badge reflects Zoho
  // rather than whatever it said when the deal was imported.
  const onScreen = React.useMemo(() => (quote ? [quote] : []), [quote]);
  const zohoStages = useZohoStageRefresh(onScreen);
  // And the PO's live state in PBS — exact, keyed on the stored `po_id`.
  usePbsPoRefresh(onScreen);
  const updateAddons = useProposalEstimatorStore((s) => s.updateAddons);
  const addLineItem = useProposalEstimatorStore((s) => s.addLineItem);
  const addLineItemsFromCatalog = useProposalEstimatorStore(
    (s) => s.addLineItemsFromCatalog,
  );
  const updateLineItem = useProposalEstimatorStore((s) => s.updateLineItem);
  const removeLineItem = useProposalEstimatorStore((s) => s.removeLineItem);
  const setProposalStatus = useProposalEstimatorStore(
    (s) => s.setProposalStatus,
  );
  const setDiscovery = useProposalEstimatorStore((s) => s.setDiscovery);
  const addScopePhaseLines = useProposalEstimatorStore((s) => s.addScopePhaseLines);
  const regenerateLineItems = useProposalEstimatorStore(
    (s) => s.regenerateLineItems,
  );
  const convertToProject = useProposalEstimatorStore((s) => s.convertToProject);
  const previewConversion = useProposalEstimatorStore(
    (s) => s.previewConversion,
  );
  /** How much of the questionnaire is actually answered (null = catalog quote). */
  const coverage = React.useMemo(
    () => (quote?.discovery ? discoveryCoverage(quote.discovery) : null),
    [quote],
  );
  // Amber on either signal: a blank *required* field is the concrete gap, while
  // low overall coverage means the number is mostly assumptions.
  const coverageThin = Boolean(
    coverage && (coverage.missingRequired > 0 || coverage.ratio < 0.5),
  );
  const hydrateProposals = useProposalEstimatorStore(
    (s) => s.hydrateFromSupabase,
  );
  /** When the proposal stage was pushed (per-stage, so a later completion push
   *  doesn't wrongly disable this button). */
  const proposalPushed =
    zohoPushes(quote?.zoho)[PUSHABLE_STAGES.proposalSent] ?? null;

  const [convertOpen, setConvertOpen] = React.useState(false);
  const [convertName, setConvertName] = React.useState("");
  const [convertSeedTasks, setConvertSeedTasks] = React.useState(true);
  const [converting, setConverting] = React.useState(false);
  /** Non-null once the plan has been computed for review (step 2 of the dialog). */
  const [convertPreview, setConvertPreview] =
    React.useState<SchedulePreview | null>(null);
  const [clientLookupOpen, setClientLookupOpen] = React.useState(false);
  const [dealLinkOpen, setDealLinkOpen] = React.useState(false);
  const [sendOpen, setSendOpen] = React.useState(false);
  const [poOpen, setPoOpen] = React.useState(false);
  /** Start project's step 3 — the PO, then the project. */
  const [poStartOpen, setPoStartOpen] = React.useState(false);
  const allQuotes = useProposalEstimatorStore((s) => s.proposals);
  const [productsOpen, setProductsOpen] = React.useState(false);

  // Live mode: gate on the Supabase fetch finishing (WorkspaceSync hydrates the
  // store). Demo mode: gate on localStorage rehydration completing.
  const liveLoaded = useProposalEstimatorStore((s) => s.loaded);
  // Starts false even when persist is already done: the first client render
  // still sees the server's empty store, and reading "no quote" from it would
  // redirect every reload of a demo estimate to the list.
  const [persistHydrated, setPersistHydrated] = React.useState(false);
  const hydrated = isSupabaseConfigured ? liveLoaded : persistHydrated;
  const [catalogOpen, setCatalogOpen] = React.useState(false);
  const [tab, setTab] = React.useState("scope");

  // Team review (0056): Send to Zoho and Approve wait for it; an admin may
  // skip it after a confirm. Off in demo mode and until 0056 is applied.
  const reviewApi = useEstimateReviews(quote);
  const editorRates = useHourlyRatesStore((s) => s.rates);
  const setLineItems = useProposalEstimatorStore((s) => s.setLineItems);
  const [reviewOverride, setReviewOverride] = React.useState<null | (() => void)>(null);
  const [csvImport, setCsvImport] = React.useState<null | {
    changes: LineChanges;
    errors: string[];
  }>(null);
  const reviewBlocked = Boolean(
    quote &&
      reviewApi.loaded &&
      !reviewApi.notSetUp &&
      !quoteIsFrozen(quote) &&
      !reviewGate(reviewApi.reviews, quote.line_items, quote.platform).ok,
  );
  const guardReview = (action: () => void) => {
    if (!reviewBlocked) return action();
    if (role === "admin") {
      setReviewOverride(() => action);
      return;
    }
    toast.error("Needs a team review first", {
      description:
        "A developer (and a creative, if there's design work) must check the hours and you must accept their review. See Team review on the Review tab.",
      action: { label: "Go to Review", onClick: () => setTab("review") },
    });
  };
  const [reviewTab, setReviewTab] = React.useState("preview");
  // Before you send → "Add assumptions": bumping this re-keys the card so it
  // opens in edit mode (it was already on screen, so switching tabs did nothing).
  const [editAssumptions, setEditAssumptions] = React.useState(0);
  /** Where a refused Send to Zoho sends people: Setup, product picker open. */
  const goChooseProducts = () => {
    setTab("setup");
    setProductsOpen(true);
  };

  React.useEffect(() => {
    if (useProposalEstimatorStore.persist.hasHydrated()) {
      setPersistHydrated(true);
      return;
    }
    const unsub = useProposalEstimatorStore.persist.onFinishHydration(() => {
      setPersistHydrated(true);
    });
    return unsub;
  }, []);

  React.useEffect(() => {
    if (!hydrated) return;
    if (!quote) {
      router.replace("/proposals");
    }
  }, [hydrated, quote, router]);

  // A freshly-created guided estimate (scope present, no lines yet) opens on the
  // questionnaire so the user starts scoping right away.
  const tabInitRef = React.useRef(false);
  React.useEffect(() => {
    if (!hydrated || !quote || tabInitRef.current) return;
    tabInitRef.current = true;
    if (quote.discovery && quote.line_items.length === 0) setTab("guided");
  }, [hydrated, quote]);

  /**
   * The project this estimate started — resolved against the live store, not
   * taken on trust from `project_id`.
   *
   * A link can outlive its project: `proposals.project_id` is `on delete set
   * null`, so Postgres clears it, but proposals have no realtime channel (the
   * row is one JSONB document; an echoed upsert would replace someone's
   * in-progress line items). Trusting the raw id showed "View project" pointing
   * at a page that no longer exists AND hid "Start project", leaving an
   * approved estimate with no way to get its work scheduled again.
   */
  const linkedProject = quote?.project_id
    ? (projects.find((p) => p.id === quote.project_id) ?? null)
    : null;
  const projectName = linkedProject?.name ?? null;

  // The PO was billed against a date range PBS cannot be asked to change (it
  // has no update endpoint, and `fetch-po` doesn't even return the range). So
  // when the project's real sprints move away from it, say so — somebody has to
  // correct it in PBS by hand.
  const projectSprints = useSprintsStore((s) => s.sprints);
  const pbsLink = quote?.pbs ?? null;
  const linkedProjectId = linkedProject?.id ?? null;
  const poDrift = React.useMemo(() => {
    if (!pbsLink?.po_no || !linkedProjectId) return null;
    return poScheduleDrift(
      pbsLink,
      projectDateRange(
        projectSprints.filter((s) => s.project_id === linkedProjectId),
      ),
    );
  }, [pbsLink, linkedProjectId, projectSprints]);

  // THE price — every money figure on this page reads it (quotePricing).
  const pricing = quote ? quotePricing(quote) : null;
  const totals = pricing ? pricing.totals : null;
  const devHours = quote ? quoteDevHours(quote) : 0;
  /**
   * The same lines priced at each row's OWN tier, and all priced as Advanced.
   *
   * Shown wherever "Requirements not pinned down yet" changes the total. QA
   * read "368-568 hrs" on Scope & risk and "708 h" on Line items and could not
   * reconcile them: the lines summed to 472 h, and the box — ticked on a third
   * tab — priced every one as Advanced. Nothing on either screen said so.
   *
   * Not described as "x 1.5": the box forces every line to Advanced, so a line
   * already set to Custom (2x) goes DOWN. Both totals come from quoteDevHours,
   * so they cannot disagree with the figure actually quoted.
   */
  const ownTierHours = quote
    ? quoteDevHours({ ...quote, requirements_unclear: false })
    : 0;
  const advancedHours = quote
    ? quoteDevHours({ ...quote, requirements_unclear: true })
    : 0;
  const pricingChangesTotal = quote
    ? quote.line_items.length > 0 && ownTierHours !== advancedHours
    : false;

  const platformHasCatalog = quote
    ? (PROPOSAL_PLATFORM_OPTIONS.find((p) => p.value === quote.platform)
        ?.hasCatalog ?? false)
    : false;

  const alreadyAddedIds = React.useMemo(
    () =>
      new Set(
        (quote?.line_items ?? [])
          .map((li) => li.catalog_id)
          .filter((id): id is number => typeof id === "number"),
      ),
    [quote?.line_items],
  );

  const { groups, subtotal } = React.useMemo(
    () =>
      quote
        ? groupLinesByModule(quote.line_items, quote.requirements_unclear)
        : { groups: [], subtotal: () => 0 },
    [quote],
  );

  // The questionnaire's answers with the estimate's schedule answers (Adjust
  // tab: start date, deadline, review time, blackouts) written in — the only
  // form in which they reach the engine and the phase chart.
  const scheduledDiscovery = React.useMemo(
    () => (quote?.discovery ? withQuoteAnswers(quote.discovery, quote) : null),
    [quote],
  );

  // Guided scope: derive the estimate/timeline/risk from the saved answers.
  const scopeResult = React.useMemo(
    () =>
      scheduledDiscovery
        ? analyzeDiscovery(
            scheduledDiscovery,
            teamCalendar,
            quote?.risk_buffer_pct ?? 0,
          )
        : null,
    [scheduledDiscovery, quote?.risk_buffer_pct, teamCalendar],
  );

  // The quote's actual line hours per questionnaire phase, for the Hours tab's
  // "Your lines" column — placed by the same rule the plan and Gantt use, so a
  // typed-in estimate can be compared with what the questionnaire expected.
  const lineHours = React.useMemo(() => {
    if (!quote || !scopeResult || !quote.line_items.length) return null;
    const phases = new Set(scopeResult.estimate.phases.map((ph) => ph.id));
    const byPhase: Partial<Record<PhaseId, number>> = {};
    const lines: { id: string; phase: PhaseId; title: string; hours: number }[] = [];
    for (const li of quote.line_items) {
      const id = phaseIdForLineItem(li, phases);
      const hours = lineEffectiveHours(li, quote.requirements_unclear);
      byPhase[id] = roundHours((byPhase[id] ?? 0) + hours);
      lines.push({ id: li.id, phase: id, title: li.title.trim() || "(untitled)", hours });
    }
    return { byPhase, lines, total: quoteDevHours(quote) };
  }, [quote, scopeResult]);

  // Catalog / manual estimates (no guided scope): a tentative timeline from the
  // line items + add-ons, through the same engine. Recomputes as the quote changes.
  const catalogResult = React.useMemo(
    () =>
      quote && !quote.discovery && quoteHasWork(quote)
        ? resultFromQuote(quote, teamCalendar)
        : null,
    [quote, teamCalendar],
  );
  const tentProject = React.useMemo(
    () => (quote ? withQuoteAnswers(tentativeProject(), quote) : tentativeProject()),
    [quote],
  );
  /** Whichever timeline this quote actually has — guided answers or line items. */
  const activeResult = scopeResult ?? catalogResult;
  const {
    launch: plannedLaunch,
    finish: plannedFinish,
    preview: schedulePreview,
    unbuffered: unbufferedPreview,
  } = useQuoteSchedule(quote);
  // Deal-breakers (Setup): each ticked one, met or not. A broken one blocks
  // Send to Zoho until it's met or unticked; an agreed price isn't re-judged.
  const dealStatus = quote ? dealBreakerStatus(quote, plannedFinish) : [];
  const dealBroken = quote && !quoteIsFrozen(quote) ? dealStatus.filter((s) => s.ok === false) : [];
  // Everything that stops Send to Zoho: deal-breakers, unstaffed tasks, blank required answers.
  const blockers = quote ? sendBlockers(quote, dealBroken, schedulePreview?.tasks ?? null) : [];
  // Project constraints (2026-12-21). Scope fixed: nothing is estimated until
  // every requirement is in. A fixed deadline / budget the estimate misses is
  // a broken (locked) deal-breaker; Review → Project constraints explains it
  // and offers the alternatives. Nothing is changed automatically.
  const scopeGated = quote ? scopeGateBlocks(quote) && !quoteIsFrozen(quote) : false;
  const constraintLocked = quote ? lockedDealBreakers(constraintsOf(quote)) : [];
  const goResolveConstraints = () => {
    setTab("review");
    window.setTimeout(
      () => document.querySelector('[data-testid="constraint-check"]')?.scrollIntoView({ behavior: "smooth", block: "start" }),
      120,
    );
  };
  // The plan's phase dates, for the Gantt — only when a people plan exists
  // (Manual has none, and its phases are the timeline's own anyway).
  const plannedPhases = schedulePreview?.plan ? schedulePreview.sprints : null;
  // The risk buffer card's figures, read off the people plan (sprint plans
  // reserve the buffer as working days before acceptance testing).
  const bufferLaunch = React.useMemo(() => {
    if (!schedulePreview?.plan) return null;
    const buffered = previewFinish(schedulePreview);
    if (!buffered) return null;
    const base = unbufferedPreview ? previewFinish(unbufferedPreview) : buffered;
    return {
      base: formatLaunchDay(base ?? buffered),
      buffered: formatLaunchDay(buffered),
      days: schedulePreview.buffer?.days ?? 0,
    };
  }, [schedulePreview, unbufferedPreview]);
  const unbufferedPhases = unbufferedPreview?.plan ? unbufferedPreview.sprints : null;
  // The people plan, task by task, for Review → Timeline: the same chart the
  // project page draws. Manual (no plan) keeps the phase chart.
  const plannedRows = React.useMemo((): PlannedGanttRow[] | null => {
    if (!schedulePreview?.plan) return null;
    const phaseOf = new Map(schedulePreview.sprints.map((s) => [s.label, s]));
    // Rows read in delivery order (the sprints are in phase order), so Launch
    // is never drawn above the QA it follows.
    const order = new Map(schedulePreview.sprints.map((s, i) => [s.label, i]));
    const rows: PlannedGanttRow[] = [];
    for (const t of schedulePreview.tasks) {
      const start = t.startDate ?? phaseOf.get(t.phase)?.start;
      const end = t.endDate ?? phaseOf.get(t.phase)?.end;
      if (!start || !end) continue;
      rows.push({ id: t.lineId, title: t.title, phase: t.phase, assignee: t.assigneeName, start, end, hours: t.hours, bufferHours: t.bufferHours, order: order.get(t.phase) });
    }
    // Sprint plans: the client checkpoints and any phase that only reserves
    // time (Launch & Handoff with no tasks) are rows of their own.
    if (schedulePreview.plan.sprints) {
      for (const b of schedulePreview.reserved) {
        rows.push({ id: `phase-${b.label}`, title: b.label, phase: b.sprint, assignee: null, start: b.start, end: b.end, hours: 0, bufferHours: 0, isPhase: true, order: order.get(b.sprint) });
      }
      const bf = schedulePreview.buffer;
      if (bf) {
        rows.push({ id: "risk-buffer", title: `Risk buffer (${bf.pct}%)`, phase: bf.sprint, assignee: null, start: bf.start, end: bf.end, hours: 0, bufferHours: 0, isPhase: true, buffer: { pct: bf.pct, days: bf.days }, order: order.get(bf.sprint) });
      }
      for (const c of schedulePreview.checkpoints) {
        rows.push({ id: c.id, title: c.title, phase: c.sprint, assignee: null, start: c.start, end: c.end, hours: 0, bufferHours: 0, client: { detail: c.detail, blocks: c.blocks }, order: order.get(c.sprint) });
      }
      return rows;
    }
    for (const sp of schedulePreview.sprints) {
      if (schedulePreview.tasks.some((t) => t.phase === sp.label)) continue;
      rows.push({ id: `phase-${sp.label}`, title: sp.label, phase: "No tasks of its own", assignee: null, start: sp.start, end: sp.end, hours: 0, bufferHours: 0, isPhase: true, order: order.get(sp.label) });
    }
    return rows;
  }, [schedulePreview]);

  const startGuided = React.useCallback(() => {
    if (!quote) return;
    const now = new Date().toISOString();
    const blank: DiscoveryProject = {
      ...createEmptyDiscoveryProject(),
      id: quote.id,
      name: quote.title,
      client_name: quote.client_name ?? "",
      created_at: now,
      updated_at: now,
    };
    setDiscovery(quote.id, syncDiscoveryToQuote(blank, quote));
  }, [quote, setDiscovery]);

  const handleScopeChange = React.useCallback(
    (id: DiscoveryFieldId, value: string | number | boolean | null) => {
      if (!quote?.discovery) return;
      // A real answer replaces an assumption or a skip (revision 3).
      setDiscovery(quote.id, {
        ...clearUnresolved(quote.discovery, id),
        [id]: value,
        updated_at: new Date().toISOString(),
      } as DiscoveryProject);
    },
    [quote, setDiscovery],
  );

  const handleGenerateLines = React.useCallback(() => {
    if (!quote) return;
    regenerateLineItems(quote.id);
    toast.success("Line items generated from scope");
    setTab("scope");
    // setTab is listed because the compiler infers it; omitting it is what made
    // it give up on this component.
  }, [quote, regenerateLineItems, setTab]);

  // Regenerating REPLACES every line — catalog rows, freehand rows and edits
  // included — and the new lines get new ids, so a linked project's tasks lose
  // their link (the next Sync proposes removing and re-creating them). Ask
  // first whenever there is real work to lose (CLAUDE.md rule 6).
  const [regenConfirm, setRegenConfirm] = React.useState(false);
  const realLineCount = quote
    ? quote.line_items.filter((li) => li.title.trim()).length
    : 0;
  const continueGenerate = () => {
    if (realLineCount > 0) setRegenConfirm(true);
    else handleGenerateLines();
  };
  // Revision 3: blank required answers are answered, assumed or skipped first.
  const [missingIds, setMissingIds] = React.useState<DiscoveryFieldId[] | null>(null);
  const userName = useAuthStore((s) => s.user.name);
  const [estherResume, setEstherResume] = React.useState(false);
  const requestGenerateLines = () => {
    if (scopeGated) {
      toast.error("Gather every requirement first", {
        description: "Scope is this project's constraint, so it can't be estimated until you have all the requirements. Answer Yes on Setup once you do.",
        action: { label: "Go to Setup", onClick: () => setTab("setup") },
      });
      return;
    }
    const missing = quote?.discovery ? missingRequired(quote.discovery) : [];
    if (missing.length) setMissingIds(missing.map((q) => q.id));
    else if (quote?.discovery) setRiskReviewOpen(true);
    else continueGenerate();
  };
  // Risks & assumptions are confirmed before every Generate (pre-run review).
  const [riskReviewOpen, setRiskReviewOpen] = React.useState(false);
  const riskReview =
    quote?.discovery && riskReviewOpen
      ? guidedPreRunReview(quote.discovery, scopeResult?.risk.flags ?? [], constraintsOf(quote), {
          deadline: quote.schedule_plan?.hard_deadline ?? null,
          budget: budgetOf(quote),
          rushBefore,
        })
      : null;

  const handlePrint = () => {
    window.print();
  };

  const handleAddFromCatalog = React.useCallback(
    (items: CatalogItem[]) => {
      if (!quote || !items.length) return;
      addLineItemsFromCatalog(quote.id, items);
      toast.success(
        items.length === 1
          ? "Added 1 item from catalog"
          : `Added ${items.length} items from catalog`,
      );
    },
    [quote, addLineItemsFromCatalog],
  );

  const handlePdfDownload = async () => {
    if (!quote) return;
    try {
      await downloadProposalPdf(quote, projectName);
      toast.success("PDF downloaded");
    } catch {
      toast.error("Could not create PDF file");
    }
  };

  const handleExcelExport = async () => {
    if (!quote) return;
    try {
      await downloadProposalExcel(quote, projectName);
      toast.success("Excel file downloaded");
    } catch {
      toast.error("Could not create Excel file");
    }
  };

  const openConvert = () => {
    if (!quote) return;
    setConvertName(quote.title);
    setConvertSeedTasks(true);
    setConvertPreview(null);
    setConvertOpen(true);
  };

  const strategyArg = () =>
    // The plan is chosen on the Adjust tab, before the deal closes — the
    // dialog uses it rather than asking again.
    convertSeedTasks && quote && strategyOf(quote) !== "none"
      ? (strategyOf(quote) as "efficient" | "quick")
      : undefined;

  /** Step 1 → 2: compute the plan for review. Writes nothing. */
  const handlePreview = () => {
    if (!quote) return;
    const p = previewConversion(quote.id, {
      seedTasks: convertSeedTasks,
      strategy: strategyArg(),
    });
    if (!p) {
      toast.error("Couldn't build a preview for this estimate.");
      return;
    }
    setConvertPreview(p);
  };

  /** Every project is billed: step 2 hands on to the PO unless one exists. */
  const needsPo = Boolean(quote && isSupabaseConfigured && !hasPo(quote));
  const scheduleRange = React.useMemo(() => {
    const iso = (convertPreview?.sprints ?? [])
      .flatMap((s) => [s.start, s.end])
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    return iso.length ? { start: iso[0], end: iso[iso.length - 1] } : null;
  }, [convertPreview]);

  const handleConvert = async () => {
    if (!quote) return;
    setConverting(true);
    const id = await convertToProject(quote.id, {
      name: convertName,
      seedTasks: convertSeedTasks,
      strategy: strategyArg(),
      // Persist exactly what was reviewed rather than recomputing.
      preview: convertPreview,
    });
    setConverting(false);
    if (id) {
      setConvertOpen(false);
      setConvertPreview(null);
      router.push(`/projects/${id}`);
    }
  };

  // The list card's Start project lands here with ?start=1: open the dialog
  // once the quote is loaded (and still startable), then drop the param so a
  // reload doesn't reopen it.
  const startRequested = React.useRef(false);
  React.useEffect(() => {
    if (startRequested.current || !hydrated || !quote) return;
    if (new URLSearchParams(window.location.search).get("start") !== "1") return;
    startRequested.current = true;
    router.replace(`/proposals/${quote.id}`, { scroll: false });
    if (
      quote.status === "approved" &&
      !quote.project_id &&
      canStartProject(quote, isSupabaseConfigured)
    )
      openConvert();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the quote arrives
  }, [hydrated, quote?.id]);

  if (!canExportProposals) {
    return <ProposalAccessDenied />;
  }

  if (!hydrated || !quote || !totals || !pricing) {
    return (
      <div className="mx-auto max-w-2xl space-y-3 py-8 text-sm text-muted-foreground">
        <p>Loading quote…</p>
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6">
      {/* Screen UI — hidden when printing (a print-only copy lives at the end). */}
      <div className="flex flex-col gap-6 print:hidden">
        <Button variant="ghost" size="sm" className="w-fit gap-2 px-0" asChild>
          <Link href="/proposals">
            <ArrowLeft className="size-4" aria-hidden />
            All estimates
          </Link>
        </Button>

        <WorkspacePageHeader
          eyebrow="Quote editor"
          title={<span className="wrap-break-word">{quote.title}</span>}
          description={[
            quote.client_name ? `Client: ${quote.client_name}` : null,
            projectName ? `Project: ${projectName}` : null,
            `Platform: ${platformLabel(quote.platform)}`,
          ]
            .filter(Boolean)
            .join(" · ")}
          actions={
            <div className="flex flex-wrap items-center justify-end gap-2 max-sm:justify-start">
              {/* Revision 3: reassurance while the coordinator checks with the
                  client or the developers. Every change already saves as it's
                  made (a refused write rolls back with an error toast), so
                  this only says so. */}
              {!quoteIsFrozen(quote) ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() =>
                    toast.success("Draft saved", {
                      description: "Every change saves as you make it. Come back to it any time from Estimates.",
                    })
                  }
                >
                  <Save className="size-4" aria-hidden />
                  Save draft
                </Button>
              ) : null}
              <Select
                value={quote.status}
                onValueChange={(v) =>
                  v === "approved" && quote.status !== "approved"
                    ? guardReview(() => setProposalStatus(quote.id, "approved"))
                    : setProposalStatus(quote.id, v as ProposalStatus)
                }
              >
                <SelectTrigger size="sm" className="w-32" {...tourAnchor("estimate.status")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {PROPOSAL_STATUS_ORDER.map((s) => (
                    <SelectItem key={s} value={s}>
                      {PROPOSAL_STATUS_META[s].label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {linkedProject ? (
                <Button variant="outline" size="sm" className="gap-1.5" asChild>
                  <Link href={`/projects/${linkedProject.id}`}>
                    <FolderPlus className="size-4" aria-hidden />
                    View project
                  </Link>
                </Button>
              ) : quote.status === "approved" &&
                // Linked but the projects list hasn't loaded: don't flash
                // Start project for an estimate that already has one.
                !(quote.project_id && !projectsLoaded) ? (
                canStartProject(quote, isSupabaseConfigured) ? (
                  <Button size="sm" className="gap-1.5" onClick={openConvert}>
                    <FolderPlus className="size-4" aria-hidden />
                    Start project
                  </Button>
                ) : (
                  // Approved by hand, but no won deal — so no PO, so no project.
                  // Text, not a disabled button: a disabled button can't explain.
                  <span className="max-w-56 text-xs text-amber-700 dark:text-amber-400">
                    Start project needs a won Zoho deal — every project gets a PO.
                  </span>
                )
              ) : null}

              {/* Only for a project started before every project needed a PO —
                  otherwise the PO is raised inside Start project. */}
              {linkedProject && canRaisePo(quote) ? (
                <Button
                  size="sm"
                  className="gap-1.5"
                  title="Raise the purchase order in PBS"
                  onClick={() => setPoOpen(true)}
                >
                  <Receipt className="size-4" aria-hidden />
                  Create PO
                </Button>
              ) : quote.pbs?.po_no ? (
                /* The other half of that moment: once a PO exists the button
                   goes away, and without this the estimate showed nothing at
                   all — the number lived only in PBS. It is also the signal
                   that billing is done, so it sits in the same slot. */
                <span
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium tabular-nums",
                    quote.pbs.missing
                      ? // PBS says this PO is gone. Showing it as normal would
                        // be the app asserting something billing denies.
                        "border-destructive/40 bg-destructive/10 text-destructive"
                      : "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
                  )}
                  title={[
                    `Purchase order ${quote.pbs.po_no} in PBS`,
                    quote.pbs.missing
                      ? "PBS reports this PO no longer exists."
                      : quote.pbs.status
                        ? `Status ${quote.pbs.status}`
                        : null,
                    quote.pbs.created_at
                      ? `Created ${quote.pbs.created_at}`
                      : null,
                    // The range the PO was filed with. PBS keeps it in a
                    // `po_parameter` record nothing here can read back, so this
                    // stored copy is the only place it is visible at all.
                    quote.pbs.start_date && quote.pbs.end_date
                      ? `Project ${quote.pbs.start_date} → ${quote.pbs.end_date}`
                      : null,
                    poDrift
                      ? `The project now runs ${poDrift.actual.start} → ${poDrift.actual.end}. PBS has no way to edit a PO, so change it there by hand.`
                      : null,
                    quote.pbs.status_synced_at
                      ? `Checked ${new Date(quote.pbs.status_synced_at).toLocaleString()}`
                      : null,
                    quote.pbs.adopted
                      ? "Linked to an existing PO rather than created here."
                      : null,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                >
                  {quote.pbs.missing ? (
                    <TriangleAlert className="size-3.5 shrink-0" aria-hidden />
                  ) : (
                    <Receipt className="size-3.5 shrink-0" aria-hidden />
                  )}
                  PO {quote.pbs.po_no}
                  {quote.pbs.missing ? (
                    <span className="font-normal">· not in PBS</span>
                  ) : poStatusLabel(quote.pbs.status) ? (
                    <span className="font-normal opacity-80">
                      · {poStatusLabel(quote.pbs.status)}
                    </span>
                  ) : null}
                  {poDrift && !quote.pbs.missing ? (
                    /* Dates only, deliberately: the PO's status is fine, it is
                       the billed schedule that no longer matches the plan. */
                    <span className="font-normal text-amber-700 dark:text-amber-400">
                      · dates changed
                    </span>
                  ) : null}
                </span>
              ) : null}

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="gap-2 border-border/60 bg-background/80"
                    {...tourAnchor("estimate.export")}
                  >
                    Export
                    <ChevronDown className="size-4 opacity-70" aria-hidden />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-60">
                  <DropdownMenuItem
                    className="gap-2"
                    onSelect={() => {
                      void handlePdfDownload();
                    }}
                  >
                    <FileDown className="size-4" aria-hidden />
                    Download PDF (.pdf)
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className="gap-2"
                    onSelect={() => {
                      window.setTimeout(handlePrint, 0);
                    }}
                  >
                    <Printer className="size-4" aria-hidden />
                    Print…
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem
                    className="gap-2"
                    onSelect={() => {
                      void handleExcelExport();
                    }}
                  >
                    <FileSpreadsheet className="size-4" aria-hidden />
                    Excel (.xlsx)
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>

              <span
                className="mx-1 hidden h-8 w-px bg-border/70 sm:block"
                aria-hidden
              />
              <div className="flex items-baseline gap-2 sm:flex-col sm:items-end sm:gap-0 sm:leading-tight">
                <span className="tabular-nums text-lg font-semibold">
                  {formatAmount(pricing.grandAmount)}
                </span>
                <span className="tabular-nums text-[0.7rem] text-muted-foreground">
                  {`${pricing.pricedHours} h`}
                </span>
              </div>
            </div>
          }
        />

        {/* "Save and finish later" in Let Esther estimate (revision 3). */}
        {quote.context?.esther_pending ? (
          <div
            className="flex flex-wrap items-center gap-3 rounded-xl border border-primary/30 bg-primary/5 p-4"
            data-testid="esther-pending"
          >
            <EstherFace mood="ask" className="size-10" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">Esther is waiting for your answers</p>
              <p className="text-sm text-muted-foreground">
                {`Saved ${format(parseISO(quote.context.esther_pending.saved_at), "MMM d")}. Continue picks up exactly where you left off${quote.context.esther_pending.file_path || quote.context.esther_pending.pasted ? ", with the client's document" : "; you'll drop the client's file again before she drafts"}.`}
              </p>
            </div>
            <Button className="gap-1.5" onClick={() => setEstherResume(true)}>
              <Sparkles className="size-4" aria-hidden />
              Continue with Esther
            </Button>
            {estherResume ? (
              <EstherEstimateFlow
                open
                onOpenChange={setEstherResume}
                resume={{ quoteId: quote.id, pending: quote.context.esther_pending, zoho: quote.zoho ?? null }}
              />
            ) : null}
          </div>
        ) : null}

        {quote.discovery ? (
          <MissingAnswersDialog
            open={missingIds !== null}
            ids={missingIds ?? []}
            project={quote.discovery}
            by={userName || "Someone"}
            onChange={handleScopeChange}
            onSave={(next) => setDiscovery(quote.id, { ...next, updated_at: new Date().toISOString() })}
            onClose={() => setMissingIds(null)}
            onContinue={() => {
              setMissingIds(null);
              setRiskReviewOpen(true);
            }}
          />
        ) : null}
        {quote.discovery && riskReview ? (
          <RiskReviewDialog
            open={riskReviewOpen}
            review={riskReview}
            onClose={() => setRiskReviewOpen(false)}
            onConfirm={() => {
              setRiskReviewOpen(false);
              // The log: who confirmed, when, and the list they saw.
              setDiscovery(quote.id, {
                ...quote.discovery!,
                review_ack: { ...riskReview, by: userName || "Someone", at: new Date().toISOString() },
                updated_at: new Date().toISOString(),
              });
              continueGenerate();
            }}
          />
        ) : null}
        <AlertDialog open={regenConfirm} onOpenChange={setRegenConfirm}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Replace all line items?</AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="space-y-2 text-sm text-muted-foreground">
                  <p>
                    {`This replaces the current ${realLineCount} line${realLineCount === 1 ? "" : "s"} — including any catalog or hand-added rows and any edits — with lines generated from the questionnaire.`}
                  </p>
                  {linkedProject ? (
                    <p className="font-medium text-destructive">
                      {`This estimate already has a project ("${linkedProject.name}"). The new lines won't be linked to its tasks, so the next Sync schedule will propose removing those tasks and creating new ones.`}
                    </p>
                  ) : null}
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                variant="destructive"
                onClick={() => {
                  setRegenConfirm(false);
                  handleGenerateLines();
                }}
              >
                Replace line items
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <Tabs
          value={!quote.discovery && tab === "guided" ? "scope" : tab}
          onValueChange={setTab}
          className="gap-5"
        >
          {/* ONE row at every width. Five full labels need ~433px and a 375px
              phone gives ~343px, which used to wrap into two rows (and before
              that, scroll "Review" — where Send to Zoho lives — off screen).
              Under sm the long two show a short label; the full one stays as
              the accessible name, so screen readers and tests read the same
              "Scope & risk" / "Line items" at every width. */}
          <TabsList className="w-full sm:w-fit" {...tourAnchor("estimate.tabs")}>
            <TabsTrigger value="setup" className="px-1.5 text-[0.8125rem] sm:px-2 sm:text-sm">
              Setup
            </TabsTrigger>
            {/* Only when the estimate uses the questionnaire: someone who chose
                "Straight to line items" shouldn't be offered it as a step. They
                can still switch from the Line items tab. */}
            {quote.discovery ? (
              <TabsTrigger value="guided" className="gap-1.5 px-1.5 text-[0.8125rem] sm:px-2 sm:text-sm">
                <Compass className="hidden size-3.5 sm:block" aria-hidden />
                <span className="sm:hidden" aria-hidden>
                  Scope
                </span>
                <span className="max-sm:sr-only">Scope &amp; risk</span>
              </TabsTrigger>
            ) : null}
            <TabsTrigger value="scope" className="gap-1 px-1.5 text-[0.8125rem] sm:gap-1.5 sm:px-2 sm:text-sm">
              <span className="sm:hidden" aria-hidden>
                Lines
              </span>
              <span className="max-sm:sr-only">Line items</span>
              <Badge variant="secondary" className="px-1.5 tabular-nums">
                {quote.line_items.length}
              </Badge>
            </TabsTrigger>
            <TabsTrigger value="adjust" className="px-1.5 text-[0.8125rem] sm:px-2 sm:text-sm">
              Adjust
            </TabsTrigger>
            <TabsTrigger value="review" className="px-1.5 text-[0.8125rem] sm:px-2 sm:text-sm">
              Review
            </TabsTrigger>
          </TabsList>

          {/* ---- SETUP ---- */}
          <TabsContent
            value="setup"
            className="flex flex-col gap-5"
            {...tourAnchor("estimate.setup")}
          >
            <Card>
              <CardHeader>
                <CardTitle>Quote details</CardTitle>
                <CardDescription>
                  The platform you pick drives which catalog tasks you can
                  browse in Scope.
                </CardDescription>
                <CardAction>
                  <EstimatorHelp section="details" />
                </CardAction>
              </CardHeader>
              <CardContent className="grid items-start gap-4 pb-5 sm:grid-cols-2">
                <div className="grid gap-2 sm:col-span-2">
                  <Label htmlFor="meta-title">Quote title</Label>
                  <Input
                    id="meta-title"
                    value={quote.title}
                    onChange={(e) =>
                      updateProposal(quote.id, { title: e.target.value })
                    }
                  />
                </div>
                {/* No deal linked → offer to attach one. Pushing to Zoho needs a
                    specific deal as its target; the client alone isn't enough,
                    since a company can have many deals. */}
                {!quote.zoho?.deal_id ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-border/60 p-3 text-xs">
                    <span className="text-muted-foreground">
                      Not linked to a Zoho deal — link an existing one, or send
                      this estimate from the Review tab to open a new one.
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-7 shrink-0 gap-1.5 text-xs"
                      onClick={() => setDealLinkOpen(true)}
                    >
                      <Link2 className="size-3.5" aria-hidden />
                      Link a Zoho deal
                    </Button>
                  </div>
                ) : null}
                {quote.zoho ? (
                  <div className="rounded-lg border border-border/60 bg-muted/20 p-3 text-xs">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium text-foreground">
                        {quote.zoho.deal_id
                          ? "Linked to Zoho CRM"
                          : "Client from Zoho CRM"}
                      </span>
                      {quote.zoho.web_url ? (
                        <a
                          href={quote.zoho.web_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex shrink-0 items-center gap-1 font-medium text-primary underline-offset-2 hover:underline"
                        >
                          View in Zoho
                          <ExternalLink className="size-3" aria-hidden />
                        </a>
                      ) : null}
                    </div>
                    <dl className="mt-1.5 flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
                      {quote.zoho.deal_name ? (
                        <span>Deal: {quote.zoho.deal_name}</span>
                      ) : null}
                      {quote.zoho.stage && quote.zoho.deal_id ? (
                        <span className="inline-flex items-center gap-1">
                          {/* Doubles as the status changer: the badge shows where
                              the deal is, and opens the org's own stage list to
                              move it — no trip to Zoho for a stage change. */}
                          <ZohoStageSelect
                            dealId={quote.zoho.deal_id!}
                            proposalId={quote.id}
                            stage={quote.zoho.stage}
                            syncedAt={
                              quote.zoho.stage_synced_at ??
                              quote.zoho.imported_at
                            }
                            // Records the stage AND applies the win — the same
                            // call the pipeline board makes, so the two cannot
                            // drift apart again.
                            onChanged={(next) => recordStageChange(quote, next)}
                          />
                          {/* The badge is a snapshot — this re-reads it without
                              reloading the page. */}
                          <button
                            type="button"
                            aria-label="Refresh the deal stage from Zoho"
                            title="Refresh the deal stage from Zoho"
                            disabled={zohoStages.refreshing}
                            onClick={() => void zohoStages.refresh()}
                            className="rounded p-1 text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                          >
                            <RefreshCw
                              className={cn(
                                "size-3",
                                zohoStages.refreshing && "animate-spin",
                              )}
                              aria-hidden
                            />
                          </button>
                        </span>
                      ) : null}
                      {/* The CRM's own price, refreshed alongside the stage.
                          Zoho derives it from the Packages subform, so this is
                          how a reprice made *in Zoho* becomes visible here.
                          Shown beside the estimate rather than folded into it:
                          the line items are this app's source of truth, and
                          silently adopting a CRM number would overwrite them. */}
                      {typeof quote.zoho.amount === "number" &&
                      quote.zoho.deal_id ? (
                        <span
                          className={cn(
                            "inline-flex items-center gap-1",
                            quote.zoho.amount !== pricing.grandAmount &&
                              "font-medium text-amber-600 dark:text-amber-500",
                          )}
                          title={
                            quote.zoho.amount !== pricing.grandAmount
                              ? `Zoho holds ${formatAmount(quote.zoho.amount)}; this estimate is ${formatAmount(pricing.grandAmount)}. Send to Zoho to reprice the deal.`
                              : "Zoho matches this estimate."
                          }
                        >
                          CRM amount: {formatAmount(quote.zoho.amount)}
                          {quote.zoho.amount !== pricing.grandAmount ? (
                            <TriangleAlert className="size-3" aria-hidden />
                          ) : null}
                        </span>
                      ) : null}
                      {quote.zoho.contact ? (
                        <span>Contact: {quote.zoho.contact}</span>
                      ) : null}
                      {quote.zoho.owner ? (
                        <span>Rep: {quote.zoho.owner}</span>
                      ) : null}
                      {quote.zoho.closing_date ? (
                        <span>Target close: {quote.zoho.closing_date}</span>
                      ) : null}
                      {quote.zoho.quote_number ? (
                        <span>CRM quote #{quote.zoho.quote_number}</span>
                      ) : null}
                    </dl>
                  </div>
                ) : null}
                {/* What we're selling, straight from the CRM's Products module.
                    Kept on the quote for now — writing it onto the Deal needs the
                    API name of this org's "Packages" subform. */}
                <div className="grid gap-2 sm:col-span-2">
                  <div className="flex items-center justify-between gap-2">
                    <Label>
                      Products
                      {quote.zoho?.products?.length ? (
                        <span className="ml-1.5 font-normal tabular-nums text-muted-foreground">
                          {quote.zoho.products.length}
                        </span>
                      ) : null}
                    </Label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
                      onClick={() => setProductsOpen(true)}
                    >
                      <Package className="size-3.5" aria-hidden />
                      {quote.zoho?.products?.length
                        ? "Add or remove products"
                        : "Add products from Zoho"}
                    </Button>
                  </div>
                  {quote.zoho?.products?.length ? (
                    <ProductAllocation
                      products={quote.zoho.products}
                      totalHours={pricing.pricedHours}
                      totalAmount={pricing.grandAmount}
                      onChange={(products) =>
                        updateProposal(quote.id, {
                          zoho: { ...quote.zoho!, products },
                        })
                      }
                    />
                  ) : (
                    <p className="rounded-lg border border-dashed border-border/60 p-3 text-xs text-muted-foreground">
                      No products picked. Add as many as this deal sells — these
                      are the CRM catalogue items, separate from the line items
                      below, which are the work.
                    </p>
                  )}
                </div>
                <div className="grid gap-2" {...tourAnchor("estimate.client")}>
                  <div className="flex h-8 items-center justify-between gap-2">
                    <Label htmlFor="meta-client">Client</Label>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
                      onClick={() => setClientLookupOpen(true)}
                    >
                      <Search className="size-3.5" aria-hidden />
                      Find in Zoho
                    </Button>
                  </div>
                  {isSupabaseConfigured ? (
                    // Only from Zoho, like the New-estimate dialog: a typed
                    // name has no account behind it, so Send to Zoho could
                    // never open a deal for it.
                    <>
                      <button
                        id="meta-client"
                        type="button"
                        onClick={() => setClientLookupOpen(true)}
                        className="flex h-9 w-full items-center rounded-md border border-input bg-transparent px-3 text-left text-sm shadow-xs outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                      >
                        {quote.client_name ? (
                          <span className="truncate">{quote.client_name}</span>
                        ) : (
                          <span className="text-muted-foreground">Pick the client with Find in Zoho</span>
                        )}
                      </button>
                      {quote.client_name && !quote.zoho?.account_id ? (
                        // Estimates made before this rule may carry a typed name.
                        <p className="flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-300">
                          <TriangleAlert className="size-3 shrink-0" aria-hidden />
                          Typed by hand, not linked to Zoho. Use Find in Zoho to link it.
                        </p>
                      ) : null}
                    </>
                  ) : (
                    <Input
                      id="meta-client"
                      value={quote.client_name ?? ""}
                      placeholder="Organization name"
                      onChange={(e) =>
                        updateProposal(quote.id, {
                          client_name: e.target.value || undefined,
                        })
                      }
                    />
                  )}
                </div>
                <div className="grid gap-2">
                  <div className="flex h-8 items-center">
                    <Label>Internal project</Label>
                  </div>
                  {/* Read-only: the link is made by Start project, one estimate
                      per project (0046). Picking an existing project here let
                      two estimates share one, and Sync schedule then removed
                      the other estimate's tasks as "deleted lines". */}
                  <p className="flex h-9 items-center text-sm">
                    {linkedProject ? (
                      <Link
                        href={`/projects/${linkedProject.id}`}
                        className="truncate underline underline-offset-4"
                      >
                        {linkedProject.name}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">
                        None yet — Start project creates it
                      </span>
                    )}
                  </p>
                </div>
                <div className="grid gap-2" {...tourAnchor("estimate.platform")}>
                  <div className="flex h-8 items-center">
                    <Label>Platform</Label>
                  </div>
                  <Select
                    value={quote.platform}
                    onValueChange={(v) => {
                      const platform = v as ProposalPlatform;
                      // The store mirrors the change onto the questionnaire.
                      updateProposal(quote.id, { platform });
                    }}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PROPOSAL_PLATFORM_OPTIONS.map((p) => (
                        <SelectItem key={p.value} value={p.value}>
                          {p.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    Changing the platform keeps your current rows but switches
                    the catalog used for new ones and dependency hints.
                  </p>
                </div>
                <div className="grid gap-2 sm:col-span-2">
                  <Label htmlFor="meta-notes">Notes (optional)</Label>
                  <Textarea
                    id="meta-notes"
                    rows={3}
                    value={quote.notes ?? ""}
                    placeholder="Assumptions, exclusions, or pricing context"
                    onChange={(e) =>
                      updateProposal(quote.id, {
                        notes: e.target.value || undefined,
                      })
                    }
                  />
                </div>
              </CardContent>
            </Card>

            {/* Only on estimates made with the question (new ones): existing
                estimates are left exactly as they were. */}
            {constraintsOf(quote) ? (
              <ProjectConstraintCard quote={quote} help={<EstimatorHelp section="projectConstraint" />} />
            ) : null}

            <DealBreakersCard
              quote={quote}
              statuses={dealStatus}
              help={<EstimatorHelp section="dealBreakers" />}
            />

            {/* Goal, starting point, regulated industry — asked for EVERY
                estimate, not only the ones that open the questionnaire. */}
            <ProjectContextCard
              quote={quote}
              help={<EstimatorHelp section="projectContext" />}
            />

            <div className="flex justify-end">
              <Button type="button" onClick={() => setTab(quote.discovery ? "guided" : "scope")}>
                {quote.discovery ? "Next: Scope & risk" : "Next: Line items"}
              </Button>
            </div>
          </TabsContent>

          {/* ---- GUIDED SCOPE & RISK ---- */}
          <TabsContent
            value="guided"
            className="flex flex-col gap-5"
            {...tourAnchor("estimate.guided")}
          >
            {quote.discovery && scopeResult ? (
              <>
                <Card className="relative" {...tourAnchor("estimate.scope-summary")}>
                  <EstimatorHelp section="scopeSummary" corner />
                  <CardContent className="flex flex-wrap items-center justify-between gap-4 py-4 sm:pr-12">
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm max-sm:pr-8">
                      <DiscoveryRiskBadge
                        level={scopeResult.risk.level}
                        score={scopeResult.risk.score}
                      />
                      <span className="tabular-nums">
                        <span className="text-muted-foreground">Estimate </span>
                        {formatHours(scopeResult.estimate.total.min)}–
                        {formatHours(scopeResult.estimate.total.max)} hrs
                      </span>
                      {quote.requirements_unclear && pricingChangesTotal ? (
                        <span className="text-amber-700 dark:text-amber-400">
                          {/* One string, not JSX text around expressions: JSX
                              drops whitespace beside an expression whenever the
                              formatter wraps there, and it rendered "708h" and
                              then "708 h—" as the lines moved. */}
                          {`Line items: ${ownTierHours} h, quoted at ${devHours} h — every line priced as Advanced while requirements aren't pinned down. `}
                          <button
                            type="button"
                            className="underline underline-offset-2"
                            onClick={() => setTab("adjust")}
                          >
                            Change
                          </button>
                        </span>
                      ) : null}
                      <span className="tabular-nums text-muted-foreground">
                        ~{scopeResult.timeline.totalWeeks} wks · launch{" "}
                        <span data-testid="summary-launch">
                          {plannedLaunch ?? scopeResult.timeline.launchDate}
                        </span>
                      </span>
                      <span className="text-muted-foreground">
                        Platform:{" "}
                        <span className="font-medium text-foreground">
                          {platformLabel(quote.platform)}
                        </span>{" "}
                        <span className="text-xs">(set in Setup)</span>
                      </span>
                    </div>
                    <div className="flex flex-col items-end gap-1">
                      <Button
                        type="button"
                        size="sm"
                        className="gap-1.5"
                        onClick={requestGenerateLines}
                        {...tourAnchor("estimate.generate")}
                      >
                        <Wand2 className="size-3.5" aria-hidden />
                        {quote.line_items.length
                          ? "Regenerate line items"
                          : "Generate line items"}
                      </Button>
                      {quote.line_items.length ? (
                        <span className="text-[0.7rem] text-muted-foreground">
                          Replaces the current {quote.line_items.length} line
                          {quote.line_items.length === 1 ? "" : "s"}
                        </span>
                      ) : null}
                    </div>
                  </CardContent>

                  {/* The engine always returns a complete estimate, filling any
                      unanswered question with a default — which reads as "it
                      ignored my input". Say plainly how much is actually yours. */}
                  {coverage ? (
                    <CardContent className="pt-0">
                      <p
                        className={cn(
                          "flex items-start gap-2 rounded-lg border p-2.5 text-xs",
                          coverageThin
                            ? "border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                            : "border-border/60 bg-muted/20 text-muted-foreground",
                        )}
                      >
                        {coverageThin ? (
                          <TriangleAlert
                            className="mt-0.5 size-3.5 shrink-0"
                            aria-hidden
                          />
                        ) : null}
                        <span>
                          {/* Lead with the required gaps — they're the specific,
                              fixable thing, and they also drive the risk score. */}
                          {coverage.missingRequired > 0 ? (
                            <>
                              <span className="font-medium">
                                {coverage.missingRequired} required question
                                {coverage.missingRequired === 1 ? "" : "s"}{" "}
                                still blank
                              </span>
                              {
                                " — the estimate covers them with industry defaults. "
                              }
                            </>
                          ) : null}
                          <span
                            className={
                              coverage.missingRequired > 0 ? "" : "font-medium"
                            }
                          >
                            {coverage.answered} of {coverage.total} details
                            filled in
                          </span>
                          {coverage.missingRequired === 0 && coverageThin ? (
                            <>
                              {" "}
                              — the rest fall back to defaults, so treat this as
                              a ballpark.
                            </>
                          ) : (
                            <>.</>
                          )}
                        </span>
                      </p>
                    </CardContent>
                  ) : null}
                </Card>

                    <DiscoveryWizard
                      project={quote.discovery}
                      onChange={handleScopeChange}
                      onViewEstimate={() => {
                        setReviewTab("hours");
                        setTab("review");
                      }}
                      onToggleSection={(n, included) => {
                        const cur = quote.discovery!.skipped_sections ?? [];
                        setDiscovery(quote.id, {
                          ...quote.discovery!,
                          skipped_sections: included
                            ? cur.filter((x) => x !== n)
                            : [...cur.filter((x) => x !== n), n].sort(),
                          updated_at: new Date().toISOString(),
                        });
                      }}
                    />
              </>
            ) : (
              <Card className="relative">
                <EstimatorHelp section="scopeEmpty" corner />
                <CardHeader className="justify-items-center gap-2 text-center">
                  <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-muted">
                    <Compass
                      className="size-6 text-muted-foreground"
                      aria-hidden
                    />
                  </div>
                  <CardTitle>Guided scoping is optional</CardTitle>
                  <CardDescription className="mx-auto max-w-md text-balance">
                    Answer the questionnaire for Min/Mid/Max hours, a phased
                    timeline and a risk score, then generate the line items
                    from it. Quoting from line items alone works too: their
                    hours and timeline are on the Review tab.
                  </CardDescription>
                  <Button
                    type="button"
                    className="mt-2 w-fit gap-1.5"
                    onClick={startGuided}
                    {...tourAnchor("estimate.guided-start")}
                  >
                    <Compass className="size-4" aria-hidden />
                    Start guided scoping
                  </Button>
                </CardHeader>
              </Card>
            )}
          </TabsContent>

          {/* ---- SCOPE ---- */}
          <TabsContent
            value="scope"
            className="flex flex-col gap-4"
            {...tourAnchor("estimate.lines")}
          >
            {scopeGated ? (
              <ScopeGateCard quote={quote} onSetup={() => setTab("setup")} />
            ) : (
            <>
            <div className="relative flex flex-wrap items-center justify-between gap-3">
              <div className="pr-10 sm:pr-0">
                <h2 className="text-base font-semibold">Line items</h2>
                <p className="text-sm text-muted-foreground">
                  {quote.discovery
                    ? `Generate them from Scope & risk, pull from the ${platformLabel(quote.platform)} catalog, or add freehand rows.`
                    : `Pull tasks from the ${platformLabel(quote.platform)} catalog, or add your own rows (a developer confirms their hours).`}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => setCatalogOpen(true)}
                  disabled={!platformHasCatalog}
                  {...tourAnchor("estimate.catalog")}
                  title={
                    platformHasCatalog
                      ? undefined
                      : "Pick a platform with a catalog in Setup"
                  }
                >
                  <Library className="size-3.5" aria-hidden />
                  Browse catalog
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => addLineItem(quote.id)}
                >
                  <Plus className="size-3.5" aria-hidden />
                  Add row
                </Button>
                {!quote.discovery ? (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    className="gap-1.5 text-muted-foreground"
                    onClick={() => {
                      startGuided();
                      setTab("guided");
                    }}
                    title="Adds the Scope & risk tab: Min/Mid/Max hours, a risk score and scope assumptions"
                    {...tourAnchor("estimate.guided-start")}
                  >
                    <Compass className="size-3.5" aria-hidden />
                    Use the questionnaire
                  </Button>
                ) : null}
                <LinesCsvActions
                  before={toReviewLines(quote.line_items, quote.platform)}
                  filename={csvFilename(quote.title)}
                  canUpload={!quoteIsFrozen(quote)}
                  onImport={({ changes, errors }) => setCsvImport({ changes, errors })}
                />
                <EstimatorHelp section="lineItems" className="absolute right-0 top-0 sm:static" />
              </div>
            </div>

            {quote.discovery && quote.line_items.length === 0 ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 px-4 py-3">
                <p className="flex items-center gap-2 text-sm">
                  <Compass
                    className="size-4 shrink-0 text-primary"
                    aria-hidden
                  />
                  <span>
                    You scoped this with the questionnaire
                    {scopeResult
                      ? ` (~${formatHours(scopeResult.estimate.total.mid)} hrs)`
                      : ""}
                    , but haven&apos;t built the line items yet.
                  </span>
                </p>
                <Button
                  type="button"
                  size="sm"
                  className="gap-1.5"
                  onClick={requestGenerateLines}
                >
                  <Wand2 className="size-3.5" aria-hidden />
                  Generate from scope
                </Button>
              </div>
            ) : null}

            <EstherDraftCard quote={quote} />

            <ContextSuggestions quote={quote} />

            {platformHasCatalog ? (
              <ProposalDependencyAlert
                platform={quote.platform}
                selectedCatalogIds={alreadyAddedIds}
                onAdd={handleAddFromCatalog}
              />
            ) : null}

            <div className="flex flex-col gap-4" {...tourAnchor("estimate.line-list")}>
              {groups.map((group) => (
                <section
                  key={group.key}
                  className="rounded-2xl border border-border bg-card"
                >
                  <header className="flex items-center justify-between gap-2 border-b border-border/60 bg-muted/30 px-4 py-2.5 rounded-t-2xl">
                    <div className="min-w-0">
                      <h3 className="truncate text-sm font-semibold">
                        {group.module}
                      </h3>
                      {group.categoryId != null ? (
                        <p className="text-xs text-muted-foreground">
                          {categoryName(group.categoryId)}
                        </p>
                      ) : null}
                    </div>
                    <Badge
                      variant="secondary"
                      className="shrink-0 tabular-nums"
                    >
                      {subtotal(group)} h
                    </Badge>
                  </header>
                  <div className="flex flex-col divide-y divide-border/60">
                    {group.lines.map(({ line, index }) => (
                      <LineItemRow
                        key={line.id}
                        index={index}
                        line={line}
                        allLines={quote.line_items}
                        requirementsUnclear={quote.requirements_unclear}
                        onChange={(partial) =>
                          updateLineItem(quote.id, line.id, partial)
                        }
                        onRemove={() => removeLineItem(quote.id, line.id)}
                        devCheck={!quoteIsFrozen(quote)}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>

            {/* One row at every width: stacked on a phone it covered ~120px of a ~650px screen. */}
            <div className="sticky bottom-3 z-10 flex items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-3 shadow-md">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                {/* Every phase's lines, not just development — hence not
                    "Dev hours". */}
                <span className="text-muted-foreground">Line items</span>
                {quote.requirements_unclear && pricingChangesTotal ? (
                  <span className="tabular-nums text-muted-foreground">
                    {`${ownTierHours} h at own tiers →`}
                  </span>
                ) : null}
                <span className="tabular-nums text-base font-semibold">
                  {`${devHours} h`}
                </span>
                {/* The header quotes more than the lines whenever add-ons or the
                    risk buffer are on; say so here, or the two read as a bug. */}
                {pricing && pricing.pricedHours !== devHours ? (
                  <span className="tabular-nums text-muted-foreground">
                    {/* No leading dot on a phone: there it wraps onto its own line. */}
                    <span aria-hidden className="max-sm:hidden">· </span>
                    {`quoted ${pricing.pricedHours} h incl. ${[
                      pricing.totals.grandHours !== devHours ? "add-ons" : null,
                      pricing.bufferPct > 0 ? `${pricing.bufferPct}% risk buffer` : null,
                    ]
                      .filter(Boolean)
                      .join(" + ")}`}
                  </span>
                ) : null}
                {quote.requirements_unclear ? (
                  <Badge
                    variant="outline"
                    className="gap-1 border-amber-500/40 text-amber-700 dark:text-amber-400"
                  >
                    <TriangleAlert className="size-3" aria-hidden />
                    Priced as Advanced
                  </Badge>
                ) : null}
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="shrink-0 gap-1.5"
                onClick={() => setTab("adjust")}
                aria-label="Adjust add-ons"
              >
                <SlidersHorizontal className="size-3.5" aria-hidden />
                <span className="sm:hidden">Add-ons</span>
                <span className="max-sm:hidden">Adjust add-ons</span>
              </Button>
            </div>
            </>
            )}
          </TabsContent>

          {/* ---- ADJUST ---- */}
          <TabsContent
            value="adjust"
            className="flex flex-col gap-5"
            {...tourAnchor("estimate.adjust")}
          >
            <Card
              className={cn(
                "relative",
                quote.requirements_unclear &&
                  "border-amber-500/40 bg-amber-500/5",
              )}
              {...tourAnchor("estimate.requirements")}
            >
              <EstimatorHelp section="requirements" corner />
              <CardContent className="flex items-start gap-3 py-4 sm:pr-12">
                <Checkbox
                  id="requirements-unclear"
                  checked={quote.requirements_unclear}
                  // Scope + "we have all the requirements" can't also be "not pinned down".
                  disabled={requirementsUnclearLocked(quote)}
                  title={
                    requirementsUnclearLocked(quote)
                      ? "Off: the client's scope is fixed and you have all the requirements"
                      : undefined
                  }
                  onCheckedChange={(v) =>
                    updateProposal(quote.id, {
                      requirements_unclear: v === true,
                    })
                  }
                  className="mt-0.5"
                />
                <Label
                  htmlFor="requirements-unclear"
                  // flex-col: the base Label is a flex ROW, which laid the
                  // title, explanation and preview out as three columns —
                  // one word per line on a phone.
                  className="flex-1 cursor-pointer flex-col items-start gap-0 leading-normal"
                >
                  <span className="flex items-center gap-1.5 text-sm font-medium max-sm:pr-8">
                    <Sparkles className="size-4 text-amber-600" aria-hidden />
                    Requirements not pinned down yet
                  </span>
                  <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                    Prices every line as Advanced (1.5×) for a safer estimate,
                    ignoring each row&apos;s own tier until you firm things up.
                  </span>
                  {pricingChangesTotal ? (
                    <span className="mt-1 block text-xs font-normal tabular-nums">
                      {quote.requirements_unclear ? (
                        <>
                          {`On: ${ownTierHours} h at each line's own tier is being quoted as `}
                          <span className="font-medium">{`${advancedHours} h`}</span>
                          .
                        </>
                      ) : (
                        <>
                          {`Ticking this would take the line items from ${ownTierHours} h to `}
                          <span className="font-medium">{`${advancedHours} h`}</span>
                          .
                        </>
                      )}
                    </span>
                  ) : null}
                </Label>
              </CardContent>
            </Card>

            {/* Inputs → choice → result: the client's calendar, then who
                does the work and the launch it gives. */}
            <ScheduleCard quote={quote} help={<EstimatorHelp section="scheduleInputs" />} />
            <SchedulePlanCard
              quote={quote}
              editable
              help={<EstimatorHelp section="schedulePlan" />}
            />

            <RiskBufferCard
              value={quote.risk_buffer_pct ?? 0}
              onChange={(pct) =>
                updateProposal(quote.id, { risk_buffer_pct: pct })
              }
              baseDays={activeResult?.timeline.baseBusinessDays}
              bufferedDays={activeResult?.timeline.totalBusinessDays}
              launch={bufferLaunch}
              // An approved/billed quote is the agreed price — changing its
              // buffer would reprice it, same freeze as the schedule plan.
              disabled={quoteIsFrozen(quote)}
              note={<RiskBufferPriceNote quote={quote} />}
              tourId="estimate.risk-buffer"
              help={<EstimatorHelp section="riskBuffer" />}
            />

            <QuoteRatesCard quote={quote} />

            <ProposalAddonsCard
              addons={quote.addons}
              onChange={(p) => updateAddons(quote.id, p)}
              itemisedByScope={Boolean(quote.discovery)}
            />

            <Card>
              <CardHeader>
                <CardTitle>Totals</CardTitle>
                <CardDescription>
                  Roll-up math from the spreadsheet logic.
                </CardDescription>
                <CardAction>
                  <EstimatorHelp section="totals" />
                </CardAction>
              </CardHeader>
              <CardContent className="pb-5">
                <TotalsList quote={quote} />
              </CardContent>
            </Card>

            <div className="flex justify-end">
              <Button type="button" onClick={() => setTab("review")}>
                Next: Review
              </Button>
            </div>
          </TabsContent>

          {/* ---- REVIEW ---- */}
          <TabsContent
            value="review"
            className="flex flex-col gap-4"
            {...tourAnchor("estimate.review")}
          >
            <div
              className="relative flex flex-wrap items-center justify-between gap-3"
              {...tourAnchor("estimate.preview")}
            >
              <div className="pr-10 sm:pr-0">
                <h2 className="text-base font-semibold">Client preview</h2>
                <p className="text-sm text-muted-foreground">
                  This is what exports to PDF, print, and Excel.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => {
                    void handlePdfDownload();
                  }}
                >
                  <FileDown className="size-3.5" aria-hidden />
                  PDF
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="gap-1.5"
                  onClick={() => {
                    void handleExcelExport();
                  }}
                >
                  <FileSpreadsheet className="size-3.5" aria-hidden />
                  Excel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="gap-1.5"
                  // Creating needs an account to hang the deal off; updating an
                  // existing deal doesn't, since it already has one.
                  disabled={!quote.zoho?.deal_id && !quote.zoho?.account_id}
                  title={
                    quote.zoho?.deal_id
                      ? proposalPushed
                        ? `Already sent ${new Date(proposalPushed).toLocaleString()}`
                        : `Update ${quote.zoho.deal_name ?? "the linked deal"} in Zoho`
                      : quote.zoho?.account_id
                        ? `Open a deal on ${quote.zoho.account ?? "the linked account"}`
                        : "Link the client to a Zoho account first — “Find in Zoho” on Setup"
                  }
                  // Left clickable with no products, so the click can say WHY
                  // and take them there — a disabled button explains nothing.
                  onClick={() => {
                    if (!hasZohoProducts(quote.zoho)) {
                      toast.error("Can't send to Zoho without products", {
                        description: NO_PRODUCTS_ERROR,
                        action: { label: "Choose products", onClick: goChooseProducts },
                      });
                      return;
                    }
                    if (blockers.length) {
                      const [first] = blockers;
                      toast.error(
                        blockers.length === 1 ? "Can't send to Zoho yet" : `Can't send to Zoho yet: ${blockers.length} things to fix`,
                        {
                          description: blockers.map((b) => b.title).join(" · "),
                          action: blockers.some((b) => constraintLocked.some((k) => b.key === `deal-${k}`))
                            ? { label: "See alternatives", onClick: goResolveConstraints }
                            : { label: first.fixLabel, onClick: () => setTab(first.fix) },
                        },
                      );
                      return;
                    }
                    guardReview(() => setSendOpen(true));
                  }}
                  {...tourAnchor("estimate.send-zoho")}
                >
                  <Upload className="size-3.5" aria-hidden />
                  {proposalPushed ? "Sent to Zoho" : "Send to Zoho"}
                </Button>
                <EstimatorHelp section="review" className="absolute right-0 top-0 sm:static" />
              </div>
            </div>
            {/* A disabled button can't show its tooltip, so the reason has to be
                on the page. Same condition as the button's `disabled`. */}
            {!quote.zoho?.deal_id && !quote.zoho?.account_id ? (
              <div
                role="status"
                className="flex flex-wrap items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-900 dark:text-amber-200"
              >
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <p className="min-w-0 flex-1">
                  <strong>Send to Zoho is off</strong>{" "}because this estimate isn&apos;t linked to a Zoho account yet. A deal has to belong to an existing company in Zoho. Use{" "}<strong>Find in Zoho</strong>{" "}on the client field in Setup, then come back here.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 shrink-0 bg-background"
                  onClick={() => setTab("setup")}
                >
                  Go to Setup
                </Button>
              </div>
            ) : !hasZohoProducts(quote.zoho) ? (
              <div
                role="status"
                className="flex flex-wrap items-start gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2.5 text-sm text-amber-900 dark:text-amber-200"
              >
                <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
                <p className="min-w-0 flex-1">
                  <strong>No products chosen.</strong>{" "}Send to Zoho needs at least one product: they become the deal&apos;s Packages rows. Choose them with{" "}<strong>Add from Zoho</strong>{" "}on the Setup tab.
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 shrink-0 bg-background"
                  onClick={goChooseProducts}
                >
                  Choose products
                </Button>
              </div>
            ) : null}
            <EstimateReviewCard quote={quote} api={reviewApi} frozen={quoteIsFrozen(quote)} />
            <ConstraintCheckCard quote={quote} launch={plannedFinish} rates={editorRates} />
            <BeforeYouSendCard
              quote={quote}
              blockers={blockers}
              onResolve={goResolveConstraints}
              onFix={(where) => {
                if (where === "setup" || where === "guided") setTab(where);
                else if (where === "review") {
                  setReviewTab("preview");
                  setEditAssumptions((n) => n + 1);
                }
                else setTab(where === "lines" ? "scope" : "adjust");
              }}
            />
            <Tabs value={reviewTab} onValueChange={setReviewTab} className="gap-4">
              <TabsList className="w-full sm:w-fit">
                <TabsTrigger value="preview">Client preview</TabsTrigger>
                {quote.discovery && scopeResult ? (
                  <TabsTrigger value="hours">Hours</TabsTrigger>
                ) : null}
                <TabsTrigger value="timeline">Timeline</TabsTrigger>
              </TabsList>
              <TabsContent value="preview" className="flex flex-col gap-4">
                {/* A guided quote's assumptions are generated (Hours tab); a
                    line-items-only quote has none unless they're typed here. */}
                {!quote.discovery ? (
                  <ScopeAssumptionsCard
                    key={editAssumptions}
                    startEditing={editAssumptions > 0}
                    assumptions={quote.context?.assumptions ?? []}
                    edited={(quote.context?.assumptions?.length ?? 0) > 0}
                    canReset={false}
                    description="Printed on the quote. Say what's included, what the client supplies, and what's not in this project."
                    onChange={(assumptions) =>
                      updateProposal(quote.id, {
                        context: { ...(quote.context ?? {}), assumptions },
                      })
                    }
                  />
                ) : null}
                <ProposalPdfPreviewMock quote={quote} projectName={projectName} />
              </TabsContent>
              {quote.discovery && scopeResult ? (
                <TabsContent value="hours">
                  <DiscoveryHoursBreakdown
                    result={scopeResult}
                    lineHours={lineHours}
                    onAddPhases={(phases) => {
                      addScopePhaseLines(quote.id, phases);
                      toast.success("Added to your line items", {
                        description: "Priced at each role's current rate. Edit or remove them on the Line items tab.",
                      });
                    }}
                    assumptionsEdited={quote.discovery!.assumptions != null}
                    onAssumptionsChange={(assumptions) =>
                      setDiscovery(quote.id, {
                        ...quote.discovery!,
                        assumptions,
                        updated_at: new Date().toISOString(),
                      })
                    }
                  />
                </TabsContent>
              ) : null}
              <TabsContent value="timeline">
                {quote.discovery && scopeResult ? (
                  <>
                    {linkedProject ? (
                      <LiveProjectTimeline projectId={linkedProject.id} />
                    ) : (
                      <div className="space-y-4">
                        <SchedulePlanCard quote={quote} editable={false} />
                        {plannedRows ? (
                          <GanttClient plan={plannedRows} />
                        ) : (
                          <DiscoveryGantt
                            result={scopeResult}
                            project={scheduledDiscovery ?? quote.discovery}
                            teamCalendar={teamCalendar}
                            plannedLaunch={plannedLaunch}
                            plannedPhases={plannedPhases}
                            unbufferedPhases={unbufferedPhases}
                          />
                        )}
                      </div>
                    )}
                  </>
                ) : catalogResult ? (
              <>
                {linkedProject ? (
                  <LiveProjectTimeline projectId={linkedProject.id} />
                ) : (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-4 py-3">
                      <p className="max-w-md text-sm text-muted-foreground">
                        <span className="font-medium text-foreground">
                          Tentative timeline
                        </span>{" "}
                        — auto-generated from your line items &amp; add-ons,
                        starting today. Answer the questionnaire for a detailed
                        timeline and a risk score.
                      </p>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="gap-1.5"
                        onClick={() => {
                          startGuided();
                          setTab("guided");
                        }}
                      >
                        <Compass className="size-3.5" aria-hidden />
                        Start guided scoping
                      </Button>
                      <EstimatorHelp section="tentativeTimeline" />
                    </div>
                    <SchedulePlanCard quote={quote} editable={false} />
                    {plannedRows ? (
                      <GanttClient plan={plannedRows} />
                    ) : (
                      <DiscoveryGantt
                        result={catalogResult}
                        project={tentProject}
                        teamCalendar={teamCalendar}
                        plannedLaunch={plannedLaunch}
                        plannedPhases={plannedPhases}
                        unbufferedPhases={unbufferedPhases}
                      />
                    )}
                  </>
                )}
              </>
                ) : (
                  <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
                    Add line items, or answer the guided questionnaire, to see a timeline.
                  </p>
                )}
              </TabsContent>
            </Tabs>
          </TabsContent>
        </Tabs>
      </div>

      {/* Print-only copy so Print works from any tab. */}
      <div className="hidden print:block">
        <ProposalPdfPreviewMock quote={quote} projectName={projectName} />
      </div>

      <ProposalCatalogBrowser
        open={catalogOpen}
        onOpenChange={setCatalogOpen}
        platform={quote.platform}
        alreadyAddedIds={alreadyAddedIds}
        onAdd={handleAddFromCatalog}
      />

      {/* Same picker the Estimator list uses to import — here it attaches the
          chosen deal to THIS quote instead of creating a new one. */}
      <ZohoProductPicker
        open={productsOpen}
        onClose={() => setProductsOpen(false)}
        selected={quote.zoho?.products ?? []}
        onSave={(products) =>
          updateProposal(quote.id, {
            zoho: {
              ...(quote.zoho ?? { imported_at: new Date().toISOString() }),
              products,
            },
          })
        }
      />

      <CreatePoDialog
        open={poOpen}
        onClose={() => setPoOpen(false)}
        quote={quote}
        onDone={hydrateProposals}
      />

      <CreatePoDialog
        open={poStartOpen}
        onClose={() => setPoStartOpen(false)}
        quote={quote}
        onDone={hydrateProposals}
        schedule={scheduleRange}
        onBack={() => {
          setPoStartOpen(false);
          setConvertOpen(true);
        }}
        afterPo={handleConvert}
      />

      <ReviewChangesDialog
        open={csvImport !== null}
        onOpenChange={(o) => !o && setCsvImport(null)}
        title="Upload CSV"
        description="Rows are matched to tasks by the ID column. A row without an ID is a new task; a task missing from the file is removed. Nothing changes until you apply."
        changes={csvImport?.changes ?? null}
        errors={csvImport?.errors}
        applyLabel="Apply changes"
        onApply={() => {
          if (!csvImport) return;
          setLineItems(
            quote.id,
            applyLineChanges(quote.line_items, csvImport.changes, quote.platform, editorRates),
          );
          setCsvImport(null);
          toast.success("Tasks updated from the CSV");
        }}
      />

      <AlertDialog open={reviewOverride !== null} onOpenChange={(o) => !o && setReviewOverride(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Skip the team review?</AlertDialogTitle>
            <AlertDialogDescription>
              Nobody has finished reviewing this estimate&apos;s hours yet. As an admin you can go ahead anyway.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                const go = reviewOverride;
                setReviewOverride(null);
                go?.();
              }}
            >
              Continue without review
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <ZohoSendDialog
        open={sendOpen}
        onClose={() => setSendOpen(false)}
        quote={quote}
        projectName={projectName}
        onDone={hydrateProposals}
      />

      <ZohoDealImport
        open={dealLinkOpen}
        onClose={() => setDealLinkOpen(false)}
        onSelect={(deal) => {
          const holder = findActiveDealHolder(allQuotes, deal.id, quote.id);
          if (holder) {
            toast.error("That deal already has an estimate", {
              description: dealTakenMessage(holder),
            });
            return;
          }
          updateProposal(quote.id, {
            // Keep whatever client details are already set; layer the deal on top.
            zoho: {
              ...(quote.zoho ?? {}),
              deal_id: deal.id,
              deal_name: deal.name,
              stage: deal.stage,
              closing_date: deal.closingDate,
              amount: deal.amount,
              currency: deal.currency,
              quote_number: deal.quoteNumber,
              owner: deal.owner,
              contact: quote.zoho?.contact ?? deal.contact,
              account: quote.zoho?.account ?? deal.account,
              web_url: deal.webUrl,
              imported_at: quote.zoho?.imported_at ?? new Date().toISOString(),
            },
            // Only fill the client if it's still empty — never overwrite a name
            // someone chose deliberately.
            ...(quote.client_name?.trim()
              ? {}
              : { client_name: deal.account ?? deal.name ?? undefined }),
          });
          toast.success("Linked to Zoho deal", {
            description: deal.name ?? undefined,
          });
          // Linking a deal to a live estimate is the same act as importing one:
          // scoping starts now, so the CRM should say Discovery. Forward-only,
          // enforced server-side.
          void (async () => {
            if (!isSupabaseConfigured) return;
            const res = await requestStagePush(deal.id, {
              proposalId: quote.id,
              stage: PUSHABLE_STAGES.discovery,
            });
            if (res.error) {
              toast.warning("Linked, but Zoho wasn't updated", {
                description: res.error,
              });
            } else if (res.moved) {
              toast.success(`Zoho deal moved to ${PUSHABLE_STAGES.discovery}`);
              await hydrateProposals();
            } else if (res.skipped && res.currentStage) {
              toast.info(`Zoho deal left at ${res.currentStage}`, {
                description:
                  "Linking only advances a deal, never moves it back.",
              });
            }
          })();
        }}
      />

      <ZohoAccountLookup
        open={clientLookupOpen}
        onClose={() => setClientLookupOpen(false)}
        onSelect={({ account, contact }) => {
          const client = account.name?.trim();
          if (!client) return;
          updateProposal(quote.id, {
            client_name: client,
            // Keep any existing deal link; layer the client details on top.
            zoho: {
              ...(quote.zoho ?? {}),
              account_id: account.id,
              account: account.name,
              contact_id: contact?.id ?? null,
              contact: contact?.name ?? null,
              contact_email: contact?.email ?? null,
              contact_phone: contact?.phone ?? null,
              web_url: quote.zoho?.web_url ?? account.webUrl,
              imported_at: quote.zoho?.imported_at ?? new Date().toISOString(),
            },
          });
          toast.success(`Client set from Zoho — ${client}`, {
            description: contact?.name ? `Contact: ${contact.name}` : undefined,
          });
        }}
      />

      <Dialog open={convertOpen} onOpenChange={setConvertOpen}>
        <DialogContent
          className={cn(
            convertPreview
              ? "max-h-[85dvh] overflow-y-auto sm:max-w-xl"
              : "sm:max-w-md",
          )}
        >
          <DialogHeader>
            <DialogTitle>
              {convertPreview
                ? "Review the schedule"
                : "Start a project from this proposal"}
            </DialogTitle>
            <DialogDescription>
              {convertPreview
                ? "Nothing has been created yet. This is exactly what will be saved when you confirm."
                : "Creates a new project a coordinator can plan and staff. The proposal stays linked to it."}
            </DialogDescription>
          </DialogHeader>

          {convertPreview ? (
            <div className="space-y-2 py-1">
              <SchedulePreviewPanel preview={convertPreview} />
              {(() => {
                // The launch date the client agreed to vs what today's team
                // produces — weeks can pass between quoting and winning.
                const quoted = quote.schedule_plan?.quoted_finish;
                const now = previewFinish(convertPreview);
                return quoted && now && now > quoted ? (
                  <p className="rounded-md border border-amber-500/40 bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-700 dark:text-amber-400">
                    {`Quoted launch ${quoted} → now ${now}. The team's load has changed since the estimate was approved; adjust sprint dates or staffing after creating it.`}
                  </p>
                ) : null;
              })()}
              {quote.pbs?.po_no ? (
                <p className="text-xs text-muted-foreground">
                  Billed as PO <strong>{quote.pbs.po_no}</strong> already — no
                  new PO is raised.
                </p>
              ) : null}
            </div>
          ) : (
            <div className="space-y-4 py-1">
              <div className="space-y-1.5">
                <Label htmlFor="convert-name">Project name</Label>
                <Input
                  id="convert-name"
                  value={convertName}
                  onChange={(e) => setConvertName(e.target.value)}
                  autoFocus
                />
              </div>
              <label className="flex items-start gap-2.5 rounded-lg border border-border bg-muted/20 p-3 text-sm">
                <Checkbox
                  checked={convertSeedTasks}
                  onCheckedChange={(v) => setConvertSeedTasks(v === true)}
                  className="mt-0.5"
                />
                <span>
                  <span className="font-medium">
                    Create tasks from line items
                  </span>
                  <span className="mt-0.5 block text-xs text-muted-foreground">
                    {quote.line_items.filter((li) => li.title.trim()).length}{" "}
                    task(s) will be created, each with its estimated hours, and
                    slotted into phase sprints.
                  </span>
                </span>
              </label>
              {convertSeedTasks ? (
                <p className="text-xs text-muted-foreground" data-testid="convert-plan">
                  {`Plan: ${STRATEGY_OPTIONS.find(([v]) => v === strategyOf(quote))![1]}, as quoted — chosen on the Adjust tab before the deal closed.`}
                </p>
              ) : null}
            </div>
          )}
          <DialogFooter className="gap-2 sm:gap-0">
            <Button
              type="button"
              variant="outline"
              onClick={() =>
                convertPreview ? setConvertPreview(null) : setConvertOpen(false)
              }
              disabled={converting}
            >
              {convertPreview ? "Back" : "Cancel"}
            </Button>
            {convertPreview && needsPo ? (
              <Button
                type="button"
                onClick={() => {
                  setConvertOpen(false);
                  setPoStartOpen(true);
                }}
                disabled={!convertName.trim()}
                className="gap-1.5"
              >
                Next: billing
                <ArrowRight className="size-4" aria-hidden />
              </Button>
            ) : convertPreview ? (
              <Button
                type="button"
                onClick={() => void handleConvert()}
                disabled={converting || !convertName.trim()}
                className="gap-1.5"
              >
                <FolderPlus className="size-4" aria-hidden />
                {converting ? "Creating…" : "Confirm & create"}
              </Button>
            ) : (
              <Button
                type="button"
                onClick={handlePreview}
                disabled={!convertName.trim()}
                className="gap-1.5"
              >
                Review schedule
                <ArrowRight className="size-4" aria-hidden />
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * Once an estimate has become a project, the project's sprints ARE the
 * timeline. Drawing the estimate's own tentative Gantt beside them is how the
 * two pages came to disagree — the manager moves a sprint, and the estimate
 * carries on showing dates nobody is working to.
 *
 * ponytail: reuse `GanttClient` (already embedded on the project overview the
 * same way) rather than a second renderer that could drift from it.
 */
function LiveProjectTimeline({ projectId }: { projectId: string }) {
  return (
    <div className="space-y-3">
      <p className="rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
        <span className="font-medium text-foreground">
          Live project timeline
        </span>{" "}
        — this estimate has a project, so its sprints are the schedule. Edit the
        dates on the{" "}
        <Link
          href={`/projects/${projectId}`}
          className="font-medium text-foreground underline underline-offset-2"
        >
          project page
        </Link>
        ; the tentative estimate timeline no longer applies.
      </p>
      <GanttClient lockedProjectId={projectId} />
    </div>
  );
}

/**
 * What the risk buffer does to THIS estimate: dates and price, with the
 * numbers. A quote approved before the buffer was priced says so instead,
 * because its price is what the client agreed to.
 */
function RiskBufferPriceNote({ quote }: { quote: ClientQuote }) {
  const pricing = quotePricing(quote);
  const pct = quote.risk_buffer_pct ?? 0;
  if (pct > 0 && pricing.bufferPct === 0) {
    return (
      <>
        Moves <span className="font-medium text-foreground">dates only</span>{" "}
        on this estimate: it was approved before the buffer was priced, so it
        keeps the price the client agreed to.
      </>
    );
  }
  return (
    <>
      Adjusts <span className="font-medium text-foreground">dates and pricing</span>.{" "}
      {pricing.bufferPct > 0
        ? `Adds a "Schedule risk buffer (${pricing.bufferPct}%)" line to the quote: +${pricing.bufferHours} h, +${formatAmount(pricing.bufferAmount)} (${formatAmount(pricing.subtotalAmount)} → ${formatAmount(pricing.grandAmount)}).`
        : "With a buffer set, the quote gets a Schedule risk buffer line priced at that share of its hours and price."}
      {quoteIsFrozen(quote) ? " Locked: this estimate is approved or billed." : null}
    </>
  );
}

function TotalsList({ quote }: { quote: ClientQuote }) {
  const pricing: QuotePricing = quotePricing(quote);
  const totals = pricing.totals;
  return (
    <dl className="divide-y divide-border/70">
      <TotalsRow label="Dev hours" value={totals.devHours} />
      {quote.addons.responsive_enabled ? (
        <TotalsRow
          label={`Responsive (${quote.addons.responsive_pct}%)`}
          value={totals.responsiveHours}
        />
      ) : null}
      {quote.addons.design_enabled ? (
        <TotalsRow
          label={`Design (${quote.addons.design_pct}%)`}
          value={totals.designHours}
        />
      ) : null}
      {quote.addons.qa_enabled ? (
        <TotalsRow
          label={`QA (${quote.addons.qa_pct}%)`}
          value={totals.qaHours}
        />
      ) : null}
      {quote.addons.pm_enabled ? (
        <TotalsRow
          label={`PM (${quote.addons.pm_pct}%)`}
          value={totals.pmHours}
        />
      ) : null}
      {pricing.bufferPct > 0 ? (
        <>
          <TotalsRow label="Estimated work hours" value={totals.grandHours} />
          <TotalsRow
            label={`Schedule risk buffer (${pricing.bufferPct}%)`}
            value={pricing.bufferHours}
          />
        </>
      ) : null}
      <TotalsRow
        label="Total estimated hours"
        value={pricing.pricedHours}
        strong
      />
      <div className="mt-1 flex items-baseline justify-between gap-4 border-t border-border/60 pt-2">
        <dt className="text-sm font-medium">
          Price
        </dt>
        <dd className="tabular-nums text-base font-semibold">
          {formatAmount(pricing.grandAmount)}
        </dd>
      </div>
    </dl>
  );
}

/**
 * How the estimate's hours land on each product — the rows that become the CRM's
 * Packages subform. The price column splits the estimate's MONEY evenly
 * (`splitAmount`) — never "hour share x a rate": lines carry their own rates.
 *
 * Read-only on purpose: the hours come from the estimator, so there is nothing
 * to type and nothing that can drift out of step with the line items. Splitting
 * evenly across products is a stated assumption, shown rather than hidden.
 */
function ProductAllocation({
  products,
  totalHours,
  totalAmount,
  onChange,
}: {
  products: ZohoProductLink[];
  totalHours: number;
  totalAmount: number;
  onChange: (products: ZohoProductLink[]) => void;
}) {
  const shares = splitHours(totalHours, products.length);
  const amounts = splitAmount(totalAmount, products.length);

  return (
    <div className="overflow-x-auto rounded-lg border border-border/60">
      <table className="w-full min-w-[22rem] text-xs">
        <thead className="bg-muted/40 text-muted-foreground">
          <tr>
            <th className="px-2.5 py-1.5 text-left font-medium">Product</th>
            <th className="w-16 px-2 py-1.5 text-right font-medium">Hours</th>
            <th className="w-24 px-2 py-1.5 text-right font-medium">Price</th>
            <th className="w-8" />
          </tr>
        </thead>
        <tbody>
          {products.map((p, i) => (
            <tr key={p.id} className="border-t border-border/50">
              <td className="px-2.5 py-1.5">
                <span className="font-medium">{p.name}</span>
                {(p.tag ?? p.category) ? (
                  <span className="ml-1.5 text-[0.65rem] uppercase tracking-wide text-muted-foreground">
                    {p.tag ?? p.category}
                  </span>
                ) : null}
              </td>
              <td className="px-2 py-1.5 text-right tabular-nums">
                {shares[i]}
              </td>
              <td className="px-2 py-1.5 text-right tabular-nums">
                {formatAmount(amounts[i])}
              </td>
              <td className="pr-1.5">
                <button
                  type="button"
                  aria-label={`Remove ${p.name}`}
                  className="rounded-full p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                  onClick={() =>
                    onChange(products.filter((x) => x.id !== p.id))
                  }
                >
                  <X className="size-3" aria-hidden />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr className="border-t border-border/60 bg-muted/20">
            <td className="px-2.5 py-1.5 text-muted-foreground">
              {products.length > 1
                ? "From the estimate, split evenly"
                : "From the estimate"}
            </td>
            <td className="px-2 py-1.5 text-right font-medium tabular-nums">
              {totalHours} h
            </td>
            <td className="px-2 py-1.5 text-right font-medium tabular-nums">
              {formatAmount(totalAmount)}
            </td>
            <td />
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

function TotalsRow({
  label,
  value,
  strong,
}: {
  label: string;
  value: number;
  strong?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between py-2 text-sm",
        strong && "pt-3 text-base font-semibold",
      )}
    >
      <dt className={cn("text-muted-foreground", strong && "text-foreground")}>
        {label}
      </dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

type LineItemRowProps = {
  index: number;
  line: ProposalLineItem;
  allLines: ProposalLineItem[];
  requirementsUnclear: boolean;
  onChange: (
    partial: Partial<
      Pick<
        ProposalLineItem,
        | "title"
        | "tier"
        | "quantity"
        | "base_hours"
        | "depends_on"
        | "responsible"
        | "level"
        | "rate"
        | "hours_confirmed"
      >
    >,
  ) => void;
  onRemove: () => void;
  /** Show the "confirm with a developer" tag (off once the quote is agreed). */
  devCheck: boolean;
};

function LineItemRow({
  index,
  line,
  allLines,
  requirementsUnclear,
  onChange,
  onRemove,
  devCheck,
}: LineItemRowProps) {
  const custom = devCheck && isCustomLine(line);
  const unconfirmed = devCheck && needsDevConfirm(line);
  const otherLines = allLines.filter((li) => li.id !== line.id);
  const depCount = line.depends_on.length;
  const missingDep = line.depends_on.some(
    (id) => !allLines.find((li) => li.id === id),
  );
  const effHours = lineEffectiveHours(line, requirementsUnclear);
  const shownTier = requirementsUnclear ? "advanced" : line.tier;
  const rates = useHourlyRatesStore((s) => s.rates);
  const roleOptions = React.useMemo(() => sortRates(rates), [rates]);
  const roleValue =
    line.responsible && line.level ? rateKey(line.responsible, line.level) : "";

  const depPositions = line.depends_on
    .map((id) => {
      const ix = allLines.findIndex((li) => li.id === id);
      return ix >= 0 ? `#${ix + 1}` : null;
    })
    .filter(Boolean) as string[];

  // Details (tier/base/qty/deps) collapse by default — the summary row stays
  // scannable, especially on mobile. A freshly-added freehand row (no title yet)
  // starts expanded so you can set its hours right away.
  const [open, setOpen] = React.useState(() => !line.title.trim());

  return (
    // id: the Esther draft card's "Confirm hours" list scrolls to it.
    <div id={`line-${line.id}`} className="scroll-mt-24 bg-card p-3 transition-colors hover:bg-muted/30">
      {/* Summary — always visible, scannable */}
      <div className="flex items-center gap-2.5">
        <Badge
          variant="outline"
          className="h-6 w-8 shrink-0 justify-center tabular-nums"
        >
          {index}
        </Badge>
        <div className="min-w-0 flex-1">
          <Input
            value={line.title}
            placeholder="Work package"
            onChange={(e) => onChange({ title: e.target.value })}
            className="h-9"
          />
          <p className="mt-1 truncate text-[0.7rem] tabular-nums text-muted-foreground">
            {tierLabel(shownTier)} · {line.base_hours}h base · ×{line.quantity}
            {requirementsUnclear ? " · priced Advanced" : ""}
            {line.responsible && line.level
              ? ` · ${line.responsible} L${line.level}`
              : ""}
            {` · ${formatRate(lineRate(line))}/h`}
            {depCount ? ` · needs ${depPositions.join(", ")}` : ""}
          </p>
          {unconfirmed ? (
            // Not in the catalog: the hours are a guess until a developer
            // confirms them. Opens the details, where the confirm box is.
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="mt-1 inline-flex min-h-6 items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 px-1.5 text-[0.7rem] font-medium text-amber-800 hover:bg-amber-500/20 dark:text-amber-300"
              data-testid="dev-confirm-tag"
            >
              <TriangleAlert className="size-3" aria-hidden />
              Hours to confirm with a developer
            </button>
          ) : null}
          {line.esther_note ? (
            // Esther drafted it: say so on the row, so a reviewer can tell her
            // lines from ones a person added. The reason is in the details.
            <button
              type="button"
              onClick={() => setOpen(true)}
              className="ml-1 mt-1 inline-flex min-h-6 items-center gap-1 rounded-md border border-primary/30 bg-primary/10 px-1.5 text-[0.7rem] font-medium text-primary hover:bg-primary/15 dark:text-indigo-300"
              data-testid="esther-line-tag"
            >
              <Sparkles className="size-3" aria-hidden />
              Esther
            </button>
          ) : null}
        </div>
        <div className="shrink-0 text-right leading-none">
          <span className="tabular-nums text-base font-semibold">
            {effHours}
          </span>
          <span className="text-xs text-muted-foreground">h</span>
          <div className="mt-1 text-[0.7rem] tabular-nums text-muted-foreground">
            {formatAmount(lineAmount(line, requirementsUnclear))}
          </div>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="shrink-0"
          aria-expanded={open}
          aria-label={open ? "Hide details" : "Edit details"}
          onClick={() => setOpen((o) => !o)}
        >
          <ChevronDown
            className={cn("size-4 transition-transform", open && "rotate-180")}
            aria-hidden
          />
        </Button>
      </div>

      {/* Details — tier / base / qty / dependency / remove (collapsed by default) */}
      {open ? (
        <div className="mt-3 flex flex-wrap items-end gap-3 border-t border-border/60 pt-3">
          <div className="flex flex-col gap-1">
            <Label
              htmlFor={`role-${line.id}`}
              className="text-xs text-muted-foreground"
            >
              Role
            </Label>
            {/* Picking a role snapshots that role's rate AS OF NOW — choosing a
                role is choosing its current rate. Other lines keep theirs. */}
            <Select
              value={roleValue}
              onValueChange={(v) => {
                const opt = roleOptions.find(
                  (r) => rateKey(r.responsible, r.level) === v,
                );
                if (!opt) return;
                onChange({
                  responsible: opt.responsible,
                  level: opt.level,
                  rate: currentRate(rates, {
                    responsible: opt.responsible,
                    level: opt.level,
                  }),
                });
              }}
              disabled={!roleOptions.length}
            >
              <SelectTrigger id={`role-${line.id}`} className="h-8 w-52">
                <SelectValue placeholder="Choose a role" />
              </SelectTrigger>
              <SelectContent>
                {roleOptions.map((r) => (
                  <SelectItem
                    key={rateKey(r.responsible, r.level)}
                    value={rateKey(r.responsible, r.level)}
                  >
                    {`${r.responsible} · Level ${r.level}`}{" "}
                    <span className="text-[0.7rem] text-muted-foreground">
                      {`· ${formatRate(r.rate)}/h`}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label
              htmlFor={`tier-${line.id}`}
              className="text-xs text-muted-foreground"
            >
              Tier
            </Label>
            <Select
              value={line.tier}
              onValueChange={(v) => onChange({ tier: v as ProposalTier })}
              disabled={requirementsUnclear}
            >
              <SelectTrigger id={`tier-${line.id}`} className="h-8 w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {TIER_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}{" "}
                    <span className="text-[0.7rem] text-muted-foreground">
                      · {o.hint.replace(" base hours", "x")}
                    </span>
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-1">
            <Label
              htmlFor={`base-${line.id}`}
              className="text-xs text-muted-foreground"
            >
              Base hours
            </Label>
            <Input
              id={`base-${line.id}`}
              type="number"
              inputMode="decimal"
              min={0}
              step={0.5}
              value={line.base_hours}
              onChange={(e) => {
                const n = Number.parseFloat(e.target.value);
                onChange({ base_hours: Number.isFinite(n) ? n : 0 });
              }}
              className="h-8 w-24 text-right tabular-nums"
            />
          </div>
          <div className="flex flex-col gap-1">
            <Label
              htmlFor={`qty-${line.id}`}
              className="text-xs text-muted-foreground"
            >
              Qty
            </Label>
            <Input
              id={`qty-${line.id}`}
              type="number"
              inputMode="numeric"
              min={1}
              step={1}
              value={line.quantity}
              onChange={(e) => {
                const n = Number.parseInt(e.target.value, 10);
                onChange({ quantity: Number.isFinite(n) && n > 0 ? n : 1 });
              }}
              className="h-8 w-20 text-right tabular-nums"
            />
          </div>
          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={cn(
                    "h-8 gap-1.5",
                    missingDep && "border-destructive/40 text-destructive",
                  )}
                  disabled={otherLines.length === 0}
                >
                  <Link2 className="size-3.5" aria-hidden />
                  {depCount === 0
                    ? "Add dependency"
                    : `Depends on ${depPositions.join(", ")}`}
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className="max-h-72 w-80 overflow-y-auto"
              >
                <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                  Requires
                </p>
                {otherLines.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Add another line first to link a dependency.
                  </p>
                ) : (
                  <ul className="flex flex-col gap-1">
                    {otherLines.map((o) => {
                      const inputId = `dep-${line.id}-${o.id}`;
                      const checked = line.depends_on.includes(o.id);
                      const otherIx = allLines.findIndex(
                        (li) => li.id === o.id,
                      );
                      return (
                        <li key={o.id} className="flex items-start gap-2">
                          <Checkbox
                            id={inputId}
                            checked={checked}
                            onCheckedChange={(v) => {
                              const next = new Set(line.depends_on);
                              if (v === true) next.add(o.id);
                              else next.delete(o.id);
                              onChange({ depends_on: Array.from(next) });
                            }}
                            className="mt-0.5"
                          />
                          <Label
                            htmlFor={inputId}
                            className="cursor-pointer text-sm font-normal leading-snug"
                          >
                            <span className="font-medium">#{otherIx + 1}</span>{" "}
                            {o.title || "(untitled)"}
                          </Label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </PopoverContent>
            </Popover>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="gap-1.5 text-muted-foreground hover:text-destructive"
              aria-label={`Remove line ${index}`}
              onClick={onRemove}
            >
              <Trash2 className="size-3.5" />
              Remove
            </Button>
          </div>
          {line.esther_note ? (
            <p className="flex w-full items-start gap-1.5 rounded-md bg-primary/5 px-2 py-1.5 text-xs" data-testid="esther-line-note">
              <Sparkles className="mt-0.5 size-3 shrink-0 text-primary" aria-hidden />
              <span>
                <span className="font-medium">{"Why Esther added this: "}</span>
                {line.esther_note}
              </span>
            </p>
          ) : null}
          {custom ? (
            <label className="flex w-full cursor-pointer items-center gap-2 text-sm">
              <Checkbox
                checked={line.hours_confirmed === true}
                onCheckedChange={(v) => onChange({ hours_confirmed: v === true })}
                data-testid="dev-confirm-box"
              />
              Hours confirmed by a developer
              <span className="text-xs text-muted-foreground">
                (custom line, not in the catalog)
              </span>
            </label>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
