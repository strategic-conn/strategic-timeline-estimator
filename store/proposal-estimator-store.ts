"use client";

import { format as formatDate, parse as parseDate } from "date-fns";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { toast } from "sonner";

import { DEFAULT_PLATFORM, type CatalogItem } from "@/lib/proposal-catalog";
import {
  DEFAULT_ADDONS,
  NEW_ESTIMATE_ADDONS,
  quoteTotals,
  DEFAULT_RISK_BUFFER_PCT,
  computeLineHours,
  effectiveTier,
  lineEffectiveHours,
  roundHours,
  tierMultiplier,
} from "@/lib/constants/proposal-estimator";
import { analyzeDiscovery } from "@/lib/discovery";
import { PHASE_META } from "@/lib/discovery/constants";
import {
  phaseIdForLineItem,
  phaseIdFromLabel,
  phaseLabelForLineItem,
  quoteHasWork,
  resultFromQuote,
} from "@/lib/discovery/from-line-items";
import { scheduleInputsOf } from "@/lib/discovery/schedule-inputs";
import { constraintStrategy, constraintsOf, dealBreakersFor, timeFallback } from "@/lib/estimator/constraints";
import { withQuoteAnswers } from "@/lib/discovery/context-inputs";
import { batchNotifications } from "@/lib/activity/workspace-push";
import {
  LAUNCH_SPRINT,
  planSchedule,
  planSprints,
  splitBookedWork,
  type ClientCheckpoint,
  type PlanDev,
  type PlannedTask,
  type PlanSprint,
  type PlanStrategy,
  type PlanBuffer,
  type ReservedBlock,
} from "@/lib/assignment/plan";
import { buildRoster, ptoDaysByProfile } from "@/lib/assignment/roster";
import { assignedWork, closedProjectIds } from "@/lib/workload/assigned-work";
import { DEFAULT_WEEKLY_CAPACITY_HOURS } from "@/lib/constants/workload";
import { withDefaultDependencies } from "@/lib/discovery/default-dependencies";
import { proposalDraftFromDiscovery } from "@/lib/discovery/to-proposal";
import { syncDiscoveryToQuote } from "@/lib/discovery/platform-sync";
import { currentTeamCalendar } from "@/hooks/useTeamCalendar";
import { bufferPlanHours, followPlannedWork } from "@/lib/discovery/team-calendar";
import {
  applyTaskToLineItems,
  diffEstimateToProject,
  notifyProjectScheduleChanged,
  poScheduleDrift,
  projectDateRange,
  registerScheduleWatcher,
  registerTaskMirror,
  quoteIsFrozen,
  removeLineItem,
  withMirrorSuppressed,
  type TaskPatch,
} from "@/lib/sync/estimate-project-sync";
import type { DiscoveryProject, PhaseId } from "@/types/discovery.types";
import { createClient } from "@/lib/supabase/client";
import { removeEstherDocument } from "@/lib/esther/estimate/documents";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { parseSupabaseError } from "@/lib/supabase/parse-error";
import { useAuthStore } from "@/store/auth-store";
import { notifyUsers } from "@/lib/activity/workspace-push";
import { useAvailabilityStore } from "@/store/availability-store";
import { useMemberSkillsStore } from "@/store/member-skills-store";
import { useProjectsStore } from "@/store/projects-store";
import { useSprintsStore } from "@/store/sprints-store";
import { useTasksDataStore } from "@/store/tasks-store";
import { useTeamStore } from "@/store/team-store";
import { useWeeklyCapacityStore } from "@/store/weekly-capacity-store";
import { useHourlyRatesStore } from "@/store/hourly-rates-store";
import { useWorkspaceSettingsStore } from "@/store/workspace-settings-store";
import {
  currentAddonRates,
  defaultRoleFor,
  repriceToCurrentRates,
  roleOf,
  withPricing,
} from "@/lib/pricing/line-pricing";
import type { Database, Json } from "@/types/database.types";
import { CURRENT_USER_ID } from "@/types/task.types";
import type {
  ClientQuote,
  ProposalAddons,
  ProposalLineItem,
  ProposalPlatform,
  ProposalStatus,
  ProposalTier,
  ProposalPbsLink,
  ProposalContext,
  ProposalSchedulePlan,
  ProposalZohoLink,
  ConstraintKey,
  ScheduleStrategy,
} from "@/types/proposal.types";

/**
 * Draft schedule from a quote's tentative timeline: one sprint per phase, in
 * order, carrying the estimate's dates. Managers then adjust these into the
 * real plan (dates, assignees, hours). Empty when there's no work to schedule.
 */
function isoFromDisplay(d: string): string {
  return formatDate(parseDate(d, "MMM d, yyyy", new Date()), "yyyy-MM-dd");
}

function phaseScaffold(
  quote: ClientQuote,
  /**
   * false when a people plan will carry the buffer instead (planned into
   * Development by `planSeeds`) — buffering the phases too would count it twice.
   */
  { buffered = true }: { buffered?: boolean } = {},
) {
  if (!buffered && (quote.risk_buffer_pct ?? 0) > 0) {
    quote = { ...quote, risk_buffer_pct: 0 };
  }
  // Booked time off shapes the sprint dates this scaffolds, so a project that
  // starts over a shutdown is not planned as if everyone were at their desk.
  const cal = currentTeamCalendar();
  // ...and the risk buffer stretches it, so the sprints this scaffolds carry the
  // schedule the coordinator actually signed off, not the un-buffered one.
  const result = quote.discovery
    ? analyzeDiscovery(withQuoteAnswers(quote.discovery, quote), cal, quote.risk_buffer_pct ?? 0)
    : quoteHasWork(quote)
      ? resultFromQuote(quote, cal)
      : null;
  if (!result) return [];
  return result.timeline.phases.map((ph) => ({
    id: ph.id,
    label: ph.label,
    goal: `~${ph.durationDays} business day${ph.durationDays === 1 ? "" : "s"} (from estimate)`,
    // ISO, like every other date here. The timeline formats for DISPLAY
    // ("Dec 10, 2026"); passing that through made Manual's launch date
    // unparseable (the card crashed) and string comparisons wrong.
    start_date: isoFromDisplay(ph.startDate),
    end_date: isoFromDisplay(ph.endDate),
    days: ph.durationDays,
  }));
}

type ScaffoldPhase = {
  id: PhaseId;
  label: string;
  goal: string;
  start_date: string;
  end_date: string;
  /** Working days the estimate gives this phase (reserved when it has no tasks). */
  days?: number;
};

/** Client review time for an estimate's checkpoints, in working days. */
export function reviewDaysOf(
  quote: Pick<ClientQuote, "schedule_plan" | "discovery">,
): number {
  return scheduleInputsOf(quote).reviewDays;
}

/** Split `total` in proportion to `weights`, in quarter hours, summing exactly. */
function splitQuarters(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const share = weights.map((w) => (sum > 0 ? w / sum : 1 / weights.length));
  const out = share.map((f) => Math.round(total * f * 4) / 4);
  const drift = Math.round((total - out.reduce((a, b) => a + b, 0)) * 4) / 4;
  if (drift && out.length) {
    const big = share.indexOf(Math.max(...share));
    out[big] = Math.max(0, out[big] + drift);
  }
  return out;
}

/** Prefix of a test task's id; the rest is the id of the build line it tests. */
export const TEST_PREFIX = "test:";

/**
 * Sprint planning tests each piece as soon as it is built, so the estimate's
 * QA hours become one TEST task per development line — "Test: Product Pages"
 * — split in proportion to each line's hours. The QA lines themselves are not
 * tasks any more (their hours are all in the tests). With no development lines,
 * or no QA lines, nothing changes.
 *
 * The test items are derived, never stored on the quote: their id is
 * `test:<build line id>`, which is also their `source_line_item_id`, so a sync
 * re-hours them when the QA hours change and drops them with their build line.
 * Their hours are reproduced exactly by `lineEffectiveHours` (basic tier,
 * "requirements unclear" honoured), so the sync never sees a phantom change.
 */
function expandSeeds(
  quote: ClientQuote,
  seeds: ProposalLineItem[],
  phases: ReadonlySet<PhaseId>,
): ProposalLineItem[] {
  const phaseOf = (li: ProposalLineItem) => phaseIdForLineItem(li, phases);
  const dev = seeds.filter((li) => phaseOf(li) === "development");
  const qa = seeds.filter((li) => phaseOf(li) === "qa");
  if (!dev.length || !qa.length) return seeds;

  const unclear = quote.requirements_unclear;
  const weights = dev.map((li) => Math.max(0, li.hours));
  const own = splitQuarters(qa.reduce((a, li) => a + li.hours, 0), weights);
  const eff = splitQuarters(
    qa.reduce((a, li) => a + lineEffectiveHours(li, unclear), 0),
    weights,
  );
  const mult = tierMultiplier(effectiveTier("basic", unclear));
  // The most senior QA line decides who may test (Level 2 if any line is).
  const lead = [...qa].sort((a, b) => (b.level ?? 1) - (a.level ?? 1))[0];
  const tests = dev.map(
    (d, i): ProposalLineItem => ({
      id: `${TEST_PREFIX}${d.id}`,
      title: `Test: ${d.title}`,
      module: PHASE_META.qa.label,
      category_id: null,
      catalog_id: null,
      base_hours: eff[i] / mult,
      tier: "basic",
      quantity: 1,
      hours: own[i],
      depends_on: [d.id],
      responsible: lead.responsible ?? "QA Tester",
      level: lead.level ?? 1,
      rate: lead.rate ?? null,
    }),
  );
  return [...seeds.filter((li) => phaseOf(li) !== "qa"), ...tests];
}

/** Lines that become tasks, tests included (see `expandSeeds`). */
function sprintSeeds(quote: ClientQuote, scaffold: ScaffoldPhase[]): ProposalLineItem[] {
  return expandSeeds(
    quote,
    quote.line_items.filter((li) => li.title.trim()),
    phaseSetOf(scaffold),
  );
}

/** A project planned in sprints (Start project since 2026-11-09), not phases. */
export function isSprintProject(sprintNames: Iterable<string>): boolean {
  for (const n of sprintNames) if (/^Sprint \d/.test(n)) return true;
  return false;
}

/**
 * The phases a schedule has — what a line may be placed into. Every call that
 * places, tags or plans lines for one operation takes the SAME set, so the
 * preview, the sprint a task lands in, its tag and its planner phase agree.
 * `extra` adds sprints a project already has (a re-sync can use those too).
 */
function phaseSetOf(
  scaffold: ScaffoldPhase[],
  extra: Iterable<string> = [],
): Set<PhaseId> {
  const out = new Set<PhaseId>(scaffold.map((ph) => ph.id));
  for (const label of extra) {
    const id = phaseIdFromLabel(label);
    if (id) out.add(id);
  }
  return out;
}

/** Dev roster for auto-assignment, snapshotted from the workspace stores. */
function currentRoster(): PlanDev[] {
  const members = useTeamStore
    .getState()
    .members.filter((m) => !m.deactivated_at && m.confirmed_at)
    .map((m) => ({ id: m.id, name: m.name, workKeys: m.work_keys }));
  const now = new Date();
  const closed = closedProjectIds(useProjectsStore.getState().projects);
  const tasks = useTasksDataStore.getState().tasks;
  const booked = members.map(
    (m) => [m.id, splitBookedWork(assignedWork(tasks, m.id, { now, closed }).allocated, now)] as const,
  );
  return buildRoster({
    members,
    skillsByProfile: useMemberSkillsStore.getState().skills,
    weeklyHours: useWeeklyCapacityStore.getState().overrides,
    defaultWeeklyHours: DEFAULT_WEEKLY_CAPACITY_HOURS,
    ptoByProfile: ptoDaysByProfile(useAvailabilityStore.getState().entries),
    // The same "allocated" tasks the Workload page counts (rule 8), split by
    // due date: what is due now is done first, what is due later is spread
    // until its due date (`splitBookedWork`).
    bookedHours: Object.fromEntries(booked.map(([id, b]) => [id, b.now])),
    bookedLater: Object.fromEntries(booked.map(([id, b]) => [id, b.later])),
  });
}

interface SeedPlan {
  /** line-item id → its planned assignee + dates. */
  byLineItem: Map<string, PlannedTask>;
  /** phase label → resource-aware sprint {start,end}. */
  sprintDates: Map<string, { start: string; end: string }>;
  /** line-item id → hours planned, risk buffer included (null = no buffer planned). */
  planHours: Map<string, number> | null;
  /** Sprint planning: the sprints, which one each line lands in, and the client checkpoints. */
  sprints?: PlanSprint[];
  sprintOf?: Map<string, string>;
  checkpoints?: ClientCheckpoint[];
  reserved?: ReservedBlock[];
  /** Sprint plans: the risk buffer reserved as working days before UAT. */
  buffer?: PlanBuffer | null;
}

/**
 * Run the assignment engine over a project's seed line items: who does each
 * dev/QA task and when, plus resource-aware sprint dates. The tentative
 * timeline's phase starts act as floors so design→dev→qa stay sequenced.
 */
function planSeeds(
  quote: ClientQuote,
  seeds: ProposalLineItem[],
  strategy: PlanStrategy,
  scaffold: ScaffoldPhase[],
  phases: ReadonlySet<PhaseId> = phaseSetOf(scaffold),
  /**
   * `buffer`: plan the risk buffer into Development (see `bufferPlanHours`).
   * `sprints`: plan in sprints with client checkpoints (`planSprints`) instead
   * of one phase after another.
   */
  { buffer = false, sprints = false }: { buffer?: boolean; sprints?: boolean } = {},
): SeedPlan {
  const phaseStart: Partial<Record<PhaseId, string>> = {};
  for (const ph of scaffold) phaseStart[ph.id] = ph.start_date;

  const placed = seeds.map((li) => ({
    id: li.id,
    phase: phaseIdForLineItem(li, phases),
    hours: li.hours,
  }));
  // Sprint plans reserve the buffer as working days before acceptance testing
  // (`planSprints`); spreading it over Development hours moved the launch by
  // a fraction of the percentage, since the build runs in parallel.
  const planHours =
    buffer && !sprints
      ? bufferPlanHours(placed, quote.risk_buffer_pct ?? 0, quoteTotals(quote).grandHours)
      : null;

  const seedIds = new Set(seeds.map((li) => li.id));
  const planTasks = seeds.map((li, i) => ({
    id: li.id,
    title: li.title,
    phase: placed[i].phase,
    hours: planHours?.get(li.id) ?? li.hours,
    role: roleOf(li) ?? defaultRoleFor(li, quote.platform),
    after: li.id.startsWith(TEST_PREFIX) ? li.id.slice(TEST_PREFIX.length) : undefined,
    // "Depends on #N" on the line: wait for those lines (only ones being planned).
    deps: li.id.startsWith(TEST_PREFIX)
      ? undefined
      : (li.depends_on ?? []).filter((d) => seedIds.has(d)),
  }));

  if (sprints) {
    const first = scaffold.reduce<string | null>(
      (min, ph) => (!min || ph.start_date < min ? ph.start_date : min),
      null,
    );
    const phaseDays: Partial<Record<PhaseId, number>> = {};
    for (const ph of scaffold) phaseDays[ph.id] = ph.days ?? 0;
    const r = planSprints(planTasks, currentRoster(), quote.platform, {
      strategy,
      projectStart: first ? new Date(`${first}T00:00:00`) : undefined,
      reviewDays: reviewDaysOf(quote),
      // Settings → Workspace → Sprint length (weeks of 5 working days).
      sprintDays: useWorkspaceSettingsStore.getState().sprintWeeks * 5,
      phaseDays,
      bufferPct: buffer ? (quote.risk_buffer_pct ?? 0) : 0,
    });
    const sprintDates = new Map(r.sprints.map((sp) => [sp.label, { start: sp.start, end: sp.end }]));
    return {
      byLineItem: new Map(r.tasks.map((t) => [t.taskId, t])),
      sprintDates,
      planHours,
      sprints: r.sprints,
      sprintOf: r.sprintOf,
      checkpoints: r.checkpoints,
      reserved: r.reserved,
      buffer: r.buffer,
    };
  }

  const result = planSchedule(planTasks, currentRoster(), quote.platform, {
    strategy,
    phaseStart,
  });

  const byLineItem = new Map(result.tasks.map((t) => [t.taskId, t]));
  const sprintDates = new Map<string, { start: string; end: string }>();
  for (const li of seeds) {
    const p = byLineItem.get(li.id);
    if (!p?.startDate || !p?.endDate) continue;
    const label = phaseLabelForLineItem(li, phases);
    const cur = sprintDates.get(label);
    sprintDates.set(label, {
      start: cur && cur.start < p.startDate ? cur.start : p.startDate,
      end: cur && cur.end > p.endDate ? cur.end : p.endDate,
    });
  }
  followPlannedWork(scaffold, sprintDates, currentTeamCalendar());
  return { byLineItem, sprintDates, planHours };
}


/** One planned task, shaped for display in the preview step. */
export interface SchedulePreviewTask {
  lineId: string;
  title: string;
  hours: number;
  /** Delivery phase label — also the sprint this task lands in. */
  phase: string;
  assigneeName: string | null;
  startDate: string | null;
  endDate: string | null;
  /** Why this person (skill + stars + hours/day), or why nobody. */
  reason: string;
  /** Risk-buffer hours planned on top of `hours` (Development only; 0 otherwise). */
  bufferHours: number;
}

/**
 * What "Start project" / "Sync schedule" WOULD create, computed without writing
 * anything. `plan` is carried through to the confirm step and persisted verbatim,
 * so what gets saved is exactly what was reviewed — never a silent recompute
 * against roster data that changed mid-review.
 */
export interface SchedulePreview {
  sprints: { label: string; start: string; end: string }[];
  tasks: SchedulePreviewTask[];
  assignedCount: number;
  unassignedCount: number;
  /** Launch: the latest end across planned tasks and phases (see toPreview). */
  finishDate: string | null;
  /** Existing tasks the estimate has changed under — renamed and/or re-houred. */
  edits: SchedulePreviewEdit[];
  /** Existing tasks whose line item is gone from the estimate. */
  removals: { taskId: string; title: string }[];
  /**
   * Tasks whose line item is gone but which carry logged time, so they are KEPT.
   * Deleting one cascades its `time_entries` away (0017) — scoping a line out
   * of a quote must not erase the record that somebody did the work.
   */
  kept: { taskId: string; title: string; loggedHours: number }[];
  /** Points where the client signs off, approves or tests (sprint plans only). */
  checkpoints: ClientCheckpoint[];
  /** Phases with no tasks that still take time, e.g. Launch & Handoff (sprint plans only). */
  reserved: (ReservedBlock & { label: string })[];
  /** The risk buffer block (sprint plans only). */
  buffer: PlanBuffer | null;
  /** Internal — the exact plan to persist on confirm. */
  plan: SeedPlan | null;
}

/** One existing task the re-sync would rewrite, shown before it happens. */
export interface SchedulePreviewEdit {
  taskId: string;
  /** The task's title today. */
  title: string;
  /** Set when the line item was renamed. */
  newTitle?: string;
  /** Set when its hours changed. */
  fromHours?: number;
  toHours?: number;
}

function toPreview(
  seeds: ProposalLineItem[],
  scaffold: ScaffoldPhase[],
  plan: SeedPlan | null,
  edits: SchedulePreviewEdit[] = [],
  removals: { taskId: string; title: string }[] = [],
  kept: { taskId: string; title: string; loggedHours: number }[] = [],
  phases: ReadonlySet<PhaseId> = phaseSetOf(scaffold),
): SchedulePreview {
  const sprints = plan?.sprints
    ? plan.sprints.map((sp) => ({ label: sp.label, start: sp.start, end: sp.end }))
    : scaffold.map((ph) => {
        const d = plan?.sprintDates.get(ph.label);
        return {
          label: ph.label,
          start: d?.start ?? ph.start_date,
          end: d?.end ?? ph.end_date,
        };
      });
  const tasks: SchedulePreviewTask[] = seeds.map((li) => {
    const p = plan?.byLineItem.get(li.id);
    return {
      lineId: li.id,
      title: li.title,
      hours: li.hours,
      phase: plan?.sprintOf?.get(li.id) ?? phaseLabelForLineItem(li, phases),
      assigneeName: p?.assigneeName ?? null,
      startDate: p?.startDate ?? null,
      endDate: p?.endDate ?? null,
      reason: p?.reason ?? "",
      // Rounded: a plain subtraction of hours leaves float noise (10.4699999…).
      bufferHours: roundHours(Math.max(0, (plan?.planHours?.get(li.id) ?? li.hours) - li.hours)),
    };
  });
  const assignedCount = tasks.filter((t) => t.assigneeName).length;
  // The launch is when the LAST phase ends — Launch & Handoff has no tasks but
  // is still work — not just when the last task does. Only once a plan exists:
  // without one (Manual) `previewFinish` falls back to the phases anyway.
  let finishDate: string | null = null;
  for (const t of tasks) {
    if (t.endDate && (!finishDate || t.endDate > finishDate))
      finishDate = t.endDate;
  }
  if (plan && finishDate) {
    for (const sp of sprints) if (sp.end > finishDate) finishDate = sp.end;
  }
  return {
    sprints,
    tasks,
    assignedCount,
    unassignedCount: tasks.length - assignedCount,
    finishDate,
    edits,
    removals,
    kept,
    checkpoints: plan?.checkpoints ?? [],
    reserved: (plan?.reserved ?? []).map((b) => ({ ...b, label: PHASE_META[b.phase].label })),
    buffer: plan?.buffer ?? null,
    plan,
  };
}

/**
 * The estimate's plan. The project constraints decide it (Time alone →
 * Fastest; any other combination → Best-fit, switching to Fastest only when
 * Best-fit would miss a fixed deadline); with None, or no constraints, it is
 * the coordinator's pick, and never picked = Best-fit. Once approved it is
 * what was stored at approval — the plan the price was agreed with.
 */
export function strategyOf(
  quote: Pick<ClientQuote, "schedule_plan"> & Partial<Pick<ClientQuote, "context" | "status" | "pbs">>,
): ScheduleStrategy {
  // ponytail: Manual is PARKED (2026-11-07) — a saved "none" plans as Best-fit.
  // To bring it back: return the stored value again and restore its button.
  const s = quote.schedule_plan?.strategy;
  const stored: ScheduleStrategy = !s || s === "none" ? "efficient" : s;
  if (quoteIsFrozen(quote)) return stored;
  const c = constraintsOf({ context: quote.context ?? null });
  if (timeFallback(c) && "line_items" in quote) return fallbackStrategy(quote as ClientQuote);
  return constraintStrategy(c) ?? stored;
}

/** Time with Scope and/or Cost: Best-fit keeps the best people unless its launch misses the deadline. */
const allStrategyCache = new WeakMap<ClientQuote, ScheduleStrategy>();
function fallbackStrategy(quote: ClientQuote): ScheduleStrategy {
  const hit = allStrategyCache.get(quote);
  if (hit) return hit;
  const deadline = scheduleInputsOf(quote).hardDeadline;
  let out: ScheduleStrategy = "efficient";
  if (deadline) {
    const finish = previewFinish(forecastOf(quote, "efficient"));
    if (finish && finish > deadline) out = "quick";
  }
  allStrategyCache.set(quote, out);
  return out;
}

/** Launch date of a preview: the last task, else the last phase (Manual has no task dates). */
export function previewFinish(p: SchedulePreview): string | null {
  if (p.finishDate) return p.finishDate;
  let end: string | null = null;
  for (const sp of p.sprints) if (!end || sp.end > end) end = sp.end;
  return end;
}

/**
 * The launch date of a what-if version of a quote (an alternative to a
 * constraint conflict: lines lowered, lines moved to a phase 2) with its own
 * plan. Writes nothing.
 */
export function forecastFinish(quote: ClientQuote): string | null {
  return previewFinish(forecastOf(quote));
}

/** What Start project would build today with the estimate's own plan. Writes nothing. */
function forecastOf(quote: ClientQuote, strategy: ScheduleStrategy = strategyOf(quote)): SchedulePreview {
  const planned =
    strategy !== "none" && quote.line_items.some((li) => li.title.trim());
  const scaffold = phaseScaffold(quote, { buffered: !planned });
  const seeds = planned
    ? sprintSeeds(quote, scaffold)
    : quote.line_items.filter((li) => li.title.trim());
  const plan = planned
    ? planSeeds(quote, seeds, strategy as PlanStrategy, scaffold, undefined, {
        buffer: true,
        sprints: true,
      })
    : null;
  return toPreview(seeds, scaffold, plan);
}

/**
 * The plan a status change leaves behind, or `undefined` when it doesn't touch
 * it. Approving snapshots the launch date being agreed to (the timeline is
 * frozen with the price from here); un-approving clears it.
 */
function planOnStatus(
  prev: ClientQuote,
  next: ProposalStatus,
): ProposalSchedulePlan | undefined {
  // Spread the existing plan: it also holds the schedule INPUTS (start date,
  // review time, deadline, blackout). Replacing it dropped them, so an
  // approved estimate quoted from Feb 1 re-planned Start project from today.
  if (next === "approved" && prev.status !== "approved") {
    return {
      ...prev.schedule_plan,
      strategy: strategyOf(prev),
      quoted_finish: previewFinish(forecastOf(prev)),
      quoted_at: new Date().toISOString(),
      // The price being agreed to includes the risk buffer; keep it priced
      // once frozen (`riskBufferPriced`).
      buffer_priced: true,
    };
  }
  if (next !== "approved" && prev.status === "approved" && prev.schedule_plan?.quoted_finish) {
    return { ...prev.schedule_plan, strategy: strategyOf(prev), quoted_finish: null, quoted_at: null };
  }
  return undefined;
}

/**
 * Sprint dates for a phase at WRITE time, preferring (in order): the dates the
 * user actually reviewed, then the freshly-computed plan, then the estimate's
 * tentative scaffold. Preferring the preview closes the last gap in the
 * "what you saw is what gets saved" guarantee — the scaffold is recomputed at
 * write time and could otherwise shift (e.g. crossing midnight) for a phase
 * that has no assignable tasks.
 */
function makeSprintDateResolver(
  preview: SchedulePreview | null | undefined,
  plan: SeedPlan | null,
) {
  const reviewed = preview
    ? new Map(
        preview.sprints.map((s) => [s.label, { start: s.start, end: s.end }]),
      )
    : null;
  return (ph: { label: string }) =>
    reviewed?.get(ph.label) ?? plan?.sprintDates.get(ph.label);
}

/**
 * The sprints a new project gets: the plan's own (sprint planning), else one
 * per phase from the estimate's scaffold.
 */
function sprintsToCreate(
  scaffold: ScaffoldPhase[],
  plan: SeedPlan | null,
): { label: string; goal: string; start_date: string; end_date: string }[] {
  return plan?.sprints
    ? plan.sprints.map((sp) => ({
        label: sp.label,
        goal: sp.goal,
        start_date: sp.start,
        end_date: sp.end,
      }))
    : scaffold;
}

/** The sprint a seeded line lands in: the plan's choice, else its phase. */
function sprintLabelOf(
  li: ProposalLineItem,
  plan: SeedPlan | null,
  phases: ReadonlySet<PhaseId>,
): string {
  return plan?.sprintOf?.get(li.id) ?? phaseLabelForLineItem(li, phases);
}

/**
 * Where a sync puts NEW tasks on a project that runs in sprints: launch work
 * in Launch & Handoff, discovery / content / design in Sprint 0, and build or
 * test work in the sprint its planned start falls in (else the sprint running
 * today, else the last one). Existing tasks are never moved.
 */
function resyncPlacement(
  seeds: ProposalLineItem[],
  plan: SeedPlan | null,
  sprints: { name: string; start_date: string; end_date: string }[],
  phases: ReadonlySet<PhaseId>,
): Map<string, string> {
  const day = (iso: string) => iso.slice(0, 10);
  const builds = sprints
    .filter((sp) => /^Sprint [1-9]/.test(sp.name))
    .sort((a, b) => (a.start_date < b.start_date ? -1 : 1));
  const setup = sprints.find((sp) => /^Sprint 0/.test(sp.name));
  const launch = sprints.find((sp) => sp.name === LAUNCH_SPRINT);
  const today = formatDate(new Date(), "yyyy-MM-dd");
  // A day in the client review between two sprints belongs to the next one.
  const containing = (d: string) => builds.find((sp) => d <= day(sp.end_date));
  const out = new Map<string, string>();
  for (const li of seeds) {
    const phase = phaseIdForLineItem(li, phases);
    const start = plan?.byLineItem.get(li.id)?.startDate ?? null;
    const target =
      phase === "launch" && launch
        ? launch
        : (phase === "discovery" || phase === "content" || phase === "design") && setup
          ? setup
          : (start && containing(start)) ?? containing(today) ?? builds[builds.length - 1];
    if (target) out.set(li.id, target.name);
  }
  return out;
}

/**
 * The client checkpoints as project tasks: unassigned, no hours, tagged
 * "Client", due on the day the client's part ends, so the manager can see them
 * on the board and tick them off. No `source_line_item_id`: they are not
 * estimate lines, so a sync never renames or removes them.
 */
function checkpointTask(cp: ClientCheckpoint) {
  return {
    title: cp.title,
    description: cp.blocks
      ? `${cp.detail} ${cp.blocks} waits for this.`
      : cp.detail,
    priority: (cp.blocks ? "high" : "medium") as "high" | "medium",
    due_date: cp.end,
    estimated_hours: 0,
    tags: ["Client"],
    sprintLabel: cp.sprint,
  };
}

/**
 * Insert pending `task_assignees` for the planned tasks (live mode) and add
 * them to the store optimistically. `taskRows[i]` corresponds to `seeds[i]`.
 *
 * Then tells each person, ONCE, how many tasks are waiting for their answer.
 * These rows go straight in through supabase (not `createTask`, which notifies
 * per task), so without this a seeded assignment sat as "pending" on someone's
 * Workload with nothing in their bell to say it was there.
 */
async function seedAssignments(
  supabase: ReturnType<typeof createClient>,
  taskRows: { id: string }[],
  seeds: ProposalLineItem[],
  plan: SeedPlan | null,
  ownerId: string,
  projectId: string,
): Promise<void> {
  if (!plan) return;
  const rows = taskRows
    .map((row, i) => {
      const p = plan.byLineItem.get(seeds[i].id);
      return p?.assigneeId
        ? {
            task_id: row.id,
            profile_id: p.assigneeId,
            status: "pending" as const,
            assigned_by: ownerId,
            responded_at: null,
          }
        : null;
    })
    .filter((r): r is NonNullable<typeof r> => r != null);
  if (!rows.length) return;

  const { error } = await supabase.from("task_assignees").insert(rows);
  if (error) {
    toast.error("Tasks seeded, but assignments didn't save", {
      description: parseSupabaseError(error),
    });
    return;
  }
  const tasksStore = useTasksDataStore.getState();
  for (const r of rows) {
    tasksStore.applyRealtimeAssignmentUpsert(r.task_id, {
      profile_id: r.profile_id,
      status: "pending",
      assigned_by: ownerId,
      responded_at: null,
      note: null,
    });
  }

  const perPerson = new Map<string, number>();
  for (const r of rows) perPerson.set(r.profile_id, (perPerson.get(r.profile_id) ?? 0) + 1);
  const projectName =
    useProjectsStore.getState().projects.find((p) => p.id === projectId)?.name ??
    "a new project";
  const actor = useAuthStore.getState().user.name?.trim() || "Someone";
  // The store drops the actor, so a coordinator who planned work for
  // themselves isn't told about their own action.
  for (const [profileId, n] of perPerson) {
    notifyUsers(
      [profileId],
      `${actor} assigned you ${n} task${n === 1 ? "" : "s"} on "${projectName}" — accept or decline`,
      `/projects/${projectId}`,
      projectId,
      { email: true },
    );
  }
}

/**
 * Everything a re-sync would change on a project so it matches the estimate:
 * phases with no sprint yet, line items with no task yet, and — since 0032/0033
 * gave the pair a stable id — the tasks whose line item was renamed, re-houred
 * or deleted under them. Shared by `previewSchedule` and `regenerateSchedule`
 * so the preview can never disagree with the write.
 *
 * It used to match on the task's TITLE and only ever ADD, which is why renaming
 * a line item produced a duplicate task, deleting one left its task behind, and
 * changing its hours did nothing at all.
 */
function pendingScheduleWork(projectId: string, quote: ClientQuote) {
  const scaffold = phaseScaffold(quote);
  const projectSprints = useSprintsStore
    .getState()
    .sprints.filter((s) => s.project_id === projectId);
  const sprintByName = new Map(
    projectSprints.map((s) => [s.name, s.id] as [string, string]),
  );
  // A project started in sprints keeps its sprints: no phase sprints are added,
  // its build lines carry test tasks, and new work is placed by date.
  const sprintMode = isSprintProject(sprintByName.keys());
  const lines = quote.line_items.filter((li) => li.title.trim());
  const seeds = sprintMode
    ? expandSeeds(quote, lines, phaseSetOf(scaffold, sprintByName.keys()))
    : lines;
  const projectTasks = useTasksDataStore
    .getState()
    .tasks.filter((t) => t.project_id === projectId);
  const diff = diffEstimateToProject(
    seeds,
    projectTasks,
    quote.requirements_unclear,
  );
  return {
    scaffold,
    seeds,
    sprintByName,
    sprintMode,
    projectSprints,
    phases: phaseSetOf(scaffold, sprintByName.keys()),
    newPhases: sprintMode ? [] : scaffold.filter((ph) => !sprintByName.has(ph.label)),
    newSeeds: diff.create,
    taskUpdates: diff.update,
    taskRemovals: diff.remove,
    taskOrphans: diff.orphaned,
  };
}

/** Turn the raw patches into something the review step can read. */
function describeTaskUpdates(
  updates: TaskPatch[],
  projectId: string,
): SchedulePreviewEdit[] {
  const byId = new Map(
    useTasksDataStore
      .getState()
      .tasks.filter((t) => t.project_id === projectId)
      .map((t) => [t.id, t] as const),
  );
  return updates.flatMap((u) => {
    const task = byId.get(u.taskId);
    if (!task) return [];
    return [
      {
        taskId: u.taskId,
        title: task.title,
        newTitle: u.title,
        fromHours:
          u.estimated_hours !== undefined
            ? (task.estimated_hours ?? 0)
            : undefined,
        toHours: u.estimated_hours,
      },
    ];
  });
}

type ProposalRow = Database["public"]["Tables"]["proposals"]["Row"];

/** The id quotes are owned by: the profile uuid live, the demo id offline. */
function currentOwnerId(): string {
  const u = useAuthStore.getState().user;
  return u.authId ?? String(u.id);
}

function rowToQuote(r: ProposalRow): ClientQuote {
  return {
    id: r.id,
    owner_id: r.owner_id,
    title: r.title,
    project_id: r.project_id,
    client_name: r.client_name ?? undefined,
    notes: r.notes ?? undefined,
    platform: r.platform as ProposalPlatform,
    status: (r.status as ProposalStatus) ?? "draft",
    line_items: (r.line_items as unknown as ProposalLineItem[]) ?? [],
    addons: { ...DEFAULT_ADDONS, ...(r.addons as unknown as ProposalAddons) },
    requirements_unclear: r.requirements_unclear,
    risk_buffer_pct: r.risk_buffer_pct ?? 0,
    discovery: (r.discovery as unknown as DiscoveryProject | null) ?? null,
    zoho: (r.zoho as unknown as ProposalZohoLink | null) ?? null,
    // Was missing, and silently: `pbs` was written to Postgres and dropped on
    // every hydrate, so a reload forgot the PO. That is not cosmetic — the PO
    // number vanished from the UI AND `canRaisePo` (which gates on `po_no`)
    // started offering **Create PO** again, on a quote already billed, into a
    // system with no delete endpoint.
    pbs: (r.pbs as unknown as ProposalPbsLink | null) ?? null,
    schedule_plan:
      (r.schedule_plan as unknown as ProposalSchedulePlan | null) ?? null,
    // 0054. Undefined until the migration runs — `contextOf` then reads the
    // questionnaire's answers, so nothing changes for existing estimates.
    context: (r.context as unknown as ProposalContext | null) ?? null,
    created_at: r.created_at,
    updated_at: r.updated_at,
  };
}

/** Editable columns for a quote document (line_items + addons stored as JSONB). */
function quoteUpdatePayload(
  q: ClientQuote,
): Database["public"]["Tables"]["proposals"]["Update"] {
  return {
    title: q.title,
    project_id: q.project_id ?? null,
    client_name: q.client_name ?? null,
    notes: q.notes ?? null,
    platform: q.platform,
    status: q.status,
    line_items: q.line_items as unknown as Json,
    addons: q.addons as unknown as Json,
    requirements_unclear: q.requirements_unclear,
    risk_buffer_pct: q.risk_buffer_pct ?? 0,
    discovery: (q.discovery ?? null) as unknown as Json,
    zoho: (q.zoho ?? null) as unknown as Json,
    pbs: (q.pbs ?? null) as unknown as Json,
    schedule_plan: (q.schedule_plan ?? null) as unknown as Json,
    context: (q.context ?? null) as unknown as Json,
    updated_at: q.updated_at,
  };
}

/**
 * Best-effort persist of a full quote document after an optimistic edit (live
 * mode only). Line-item / add-on edits fire frequently, so we don't roll back
 * per keystroke — a failed save surfaces as a toast and editing continues.
 */
/**
 * A seeded task's hours = its line's EFFECTIVE hours — the figure the quote is
 * priced on and the one `diffEstimateToProject` compares against. Seeding
 * `li.hours` (the line's own-tier snapshot) disagreed whenever "requirements
 * not pinned down" was on: a 10 h Basic line quoted at 15 h became a 10 h
 * task, the first Sync proposed re-houring every task, and the task mirror
 * pushed 10 h back onto the quote — quietly re-pricing a client estimate the
 * moment a manager renamed a task.
 */
function seedHours(li: ProposalLineItem, requirementsUnclear: boolean): number {
  return roundHours(lineEffectiveHours(li, requirementsUnclear));
}

type QuoteColumn = keyof ReturnType<typeof quoteUpdatePayload>;

/**
 * ⚠️ Sends ONLY the columns this edit changed (plus `updated_at`), never the
 * whole document. It used to send everything — `zoho`, `pbs`, `project_id`,
 * `status` included — from this browser's copy, and `proposals` has no
 * realtime. So a tab opened before someone else created a PO (or linked the
 * project, or pushed to Zoho) wiped those fields on its next line-item edit:
 * Create PO and Start project came back on an estimate that already had both,
 * into PBS, which has no delete. Server-owned fields are now only ever written
 * by the action that owns them.
 */
function persistQuoteDoc(
  id: string,
  get: () => ProposalEstimatorState,
  columns: QuoteColumn[],
): void {
  if (!isSupabaseConfigured) return;
  const q = get().proposals.find((p) => p.id === id);
  if (!q) return;
  const full = quoteUpdatePayload(q);
  const patch: Database["public"]["Tables"]["proposals"]["Update"] = {
    updated_at: full.updated_at,
  };
  for (const c of columns) {
    (patch as Record<string, unknown>)[c] = full[c];
  }
  void (async () => {
    const supabase = createClient();
    const { error } = await supabase
      .from("proposals")
      .update(patch)
      .eq("id", id);
    if (error) {
      toast.error("Couldn't save changes", {
        description: parseSupabaseError(error),
      });
    }
  })();
}

function uid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function nextQuoteId(quotes: ClientQuote[]): string {
  let max = 0;
  for (const q of quotes) {
    const m = /^quote-(\d+)$/.exec(q.id);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `quote-${max + 1}`;
}

const proposalEstimatorStorage = createJSONStorage(() => {
  if (typeof window === "undefined") {
    return {
      getItem: () => null,
      setItem: () => {},
      removeItem: () => {},
    };
  }
  return window.localStorage;
});

/**
 * Today's hourly rates, read at the moment a line is created. New lines
 * SNAPSHOT these (pricing plan decision 1) — later rate edits never reach them.
 */
function liveRates() {
  return useHourlyRatesStore.getState().rates;
}

function emptyLineItem(): ProposalLineItem {
  const tier: ProposalTier = "basic";
  const base_hours = 2;
  return {
    id: uid(),
    title: "",
    module: null,
    category_id: null,
    catalog_id: null,
    base_hours,
    tier,
    quantity: 1,
    hours: computeLineHours(base_hours, tier, 1),
    depends_on: [],
  };
}

function lineItemFromCatalog(
  item: CatalogItem,
  platform: ProposalPlatform,
): ProposalLineItem {
  const tier: ProposalTier = "basic";
  // Role + level come from the catalog row; the rate is snapshotted now.
  return withPricing(
    {
      id: uid(),
      title: item.name,
      module: item.module,
      category_id: item.category_id,
      catalog_id: item.id,
      base_hours: item.base_hours,
      tier,
      quantity: 1,
      hours: computeLineHours(item.base_hours, tier, 1),
      depends_on: [],
    },
    platform,
    liveRates(),
  );
}

export type CreateQuoteInput = {
  title: string;
  project_id?: string | null;
  client_name?: string;
  platform?: ProposalPlatform;
  /** Guided-scoping answers, when created via the guided (questionnaire) path. */
  discovery?: DiscoveryProject | null;
  /** Set when the quote is imported from a Zoho CRM Deal. */
  zoho?: ProposalZohoLink | null;
  /** The New-estimate dialog's project constraints and what they asked for. */
  constraint?: {
    keys: ConstraintKey[];
    deadline?: string;
    budget?: number | null;
    requirements_complete?: boolean | null;
    /** "None": the coordinator's pick. */
    strategy?: ScheduleStrategy | null;
  };
};

/** A fully-formed quote draft (e.g. from Esther) imported in one shot, tiers preserved. */
export type ProposalDraftInput = {
  title: string;
  project_id?: string | null;
  client_name?: string;
  notes?: string;
  platform: ProposalPlatform;
  requirements_unclear?: boolean;
  addons?: Partial<ProposalAddons>;
  line_items: Array<
    Pick<ProposalLineItem, "title" | "base_hours" | "tier" | "quantity"> &
      Partial<Pick<ProposalLineItem, "module" | "category_id" | "catalog_id">>
  >;
};

/**
 * "Let Esther estimate": the finished draft, built by `lib/esther/estimate/build.ts`
 * from Esther's reply and the coordinator's confirmed answers. Lands as a
 * line-items estimate (no questionnaire) with Setup's context, the Adjust tab's
 * schedule and Esther's notes already filled in.
 */
export type EstherEstimateInput = {
  title: string;
  client_name?: string;
  platform: ProposalPlatform;
  zoho?: ProposalZohoLink | null;
  requirements_unclear: boolean;
  line_items: Omit<ProposalLineItem, "id" | "rate">[];
  context: ProposalContext;
  schedule_plan: ProposalSchedulePlan;
};

export type LineItemPatch = Partial<
  Pick<
    ProposalLineItem,
    | "title"
    | "module"
    | "category_id"
    | "catalog_id"
    | "base_hours"
    | "tier"
    | "quantity"
    | "depends_on"
    | "hours_confirmed"
  >
>;

interface ProposalEstimatorState {
  proposals: ClientQuote[];
  loading: boolean;
  loaded: boolean;
  error: string | null;
  /** Pull the user's proposals from Supabase (live mode). */
  hydrateFromSupabase: () => Promise<void>;
  createProposal: (input: CreateQuoteInput) => string;
  createProposalFromDraft: (input: ProposalDraftInput) => string;
  /** Saves Esther's draft as a new estimate; resolves to its id, or null if the insert failed. */
  createEstimateFromEsther: (input: EstherEstimateInput) => Promise<string | null>;
  updateProposal: (
    id: string,
    partial: Partial<
      Pick<
        ClientQuote,
        | "title"
        | "project_id"
        | "client_name"
        | "notes"
        | "platform"
        | "requirements_unclear"
        | "risk_buffer_pct"
        | "schedule_plan"
        | "context"
        | "zoho"
        | "pbs"
      >
    >,
  ) => void;
  updateAddons: (id: string, partial: Partial<ProposalAddons>) => void;
  /** Save the guided-scoping answers on a proposal (merged Discovery wizard). */
  setDiscovery: (id: string, discovery: DiscoveryProject) => void;
  /**
   * (Re)generate the line items from the proposal's saved `discovery` scope —
   * runs the estimate engine and replaces the line items + scope-derived add-ons.
   */
  regenerateLineItems: (id: string) => void;
  /**
   * Add the questionnaire's tasks for these phases as line items, keeping every
   * existing line. For a typed-in estimate whose lines leave a phase the
   * schedule still reserves time for (Discovery, Launch…) unpriced.
   */
  addScopePhaseLines: (id: string, phases: PhaseId[]) => void;
  /**
   * Re-price a quote at TODAY's rates — the deliberate counterpart to
   * snapshots (pricing plan decision 1). Writes the exact object the preview
   * rendered (`repriceToCurrentRates`), never a recompute, and lines + add-on
   * rates travel in ONE write: two separate writes of the same JSONB document
   * race, and the later one reverts the earlier.
   */
  applyCurrentRates: (
    id: string,
    next: ReturnType<typeof repriceToCurrentRates>,
  ) => void;
  /**
   * Replace the line items in one write — a team review accepted or a CSV
   * uploaded (`applyLineChanges`, lib/estimator/review.ts), applied exactly as
   * previewed.
   */
  setLineItems: (id: string, lines: ProposalLineItem[]) => void;
  /** Move a proposal through its approval lifecycle (draft/sent/approved/rejected). */
  setProposalStatus: (id: string, status: ProposalStatus) => void;
  /**
   * Record what a linked Zoho deal now looks like — stage, amount, and the
   * won-promotion — in **one** write.
   *
   * ⚠️ Exists because doing it as `updateProposal` + `setProposalStatus` is a
   * race, not a sequence. `persistQuoteDoc` sends the WHOLE document, `status`
   * included, so the stage write (built while the quote was still `draft`) can
   * land after the status write and silently revert `approved` back to
   * `draft` — reproduced at roughly one in three. One `set`, one round trip.
   */
  applyDealStage: (
    id: string,
    patch: {
      stage?: string;
      stageSyncedAt?: string;
      amount?: number | null;
      /** Promote draft/sent → approved in the same write. */
      approve?: boolean;
    },
  ) => void;
  /**
   * A project was deleted — drop any estimate's link to it.
   *
   * Local only, on purpose: `proposals.project_id` is `on delete set null`, so
   * Postgres has already done this. Writing again would be a pointless round
   * trip that also bumps `updated_at` and reshuffles a list sorted by it.
   *
   * `proposals` deliberately has NO realtime subscription — the row is one big
   * JSONB document, and an echoed upsert would replace `line_items` wholesale
   * under someone mid-edit. This is the one field worth mirroring by hand.
   */
  applyProjectDeleted: (projectId: string) => void;
  /**
   * Convert an (approved) proposal into a real project. Creates the project,
   * optionally seeds backlog tasks from the line items, and links the proposal.
   * Returns the new project id (or null on failure).
   */
  /**
   * Compute what convertToProject WOULD create — sprints, tasks, assignees and
   * dates — without writing anything. Feed the result back into
   * `convertToProject({ preview })` to persist exactly what was reviewed.
   */
  previewConversion: (
    proposalId: string,
    input: {
      seedTasks: boolean;
      strategy?: PlanStrategy;
      /** false = plan WITHOUT the risk buffer, only to measure it (the Gantt's stripe). */
      buffer?: boolean;
    },
  ) => SchedulePreview | null;
  /** Same, for re-syncing an existing project's schedule (only the MISSING parts). */
  previewSchedule: (
    projectId: string,
    strategy?: PlanStrategy,
  ) => SchedulePreview | null;
  convertToProject: (
    proposalId: string,
    input: {
      name: string;
      seedTasks: boolean;
      strategy?: PlanStrategy;
      /** A reviewed preview — persisted verbatim instead of recomputing. */
      preview?: SchedulePreview | null;
    },
  ) => Promise<string | null>;
  /**
   * Re-apply a linked quote's schedule to its EXISTING project: create any
   * phase sprints and line-item tasks not already present (dedupe by
   * name/title). Idempotent — safe to re-run after the quote changes.
   * A `strategy` also auto-assigns the newly-created tasks to devs.
   */
  regenerateSchedule: (
    projectId: string,
    strategy?: PlanStrategy,
    /** A reviewed preview — persisted verbatim instead of recomputing. */
    preview?: SchedulePreview | null,
  ) => Promise<void>;
  deleteProposal: (id: string) => void;
  /** A blank row, or one pre-filled (`init`) — e.g. a Setup-context suggestion. */
  addLineItem: (proposalId: string, init?: Partial<ProposalLineItem>) => void;
  addLineItemsFromCatalog: (proposalId: string, items: CatalogItem[]) => void;
  updateLineItem: (
    proposalId: string,
    lineId: string,
    partial: LineItemPatch,
  ) => void;
  removeLineItem: (proposalId: string, lineId: string) => void;
}

/**
 * Questionnaire tasks as priced line items — ONE builder for "Generate line
 * items" and "Add missing phases", so a line made either way is identical.
 */
function scopeLineItems(
  lines: ProposalDraftInput["line_items"],
  platform: ProposalPlatform,
): ProposalLineItem[] {
  return lines
    .map((li) => ({
      id: uid(),
      title: li.title,
      module: li.module ?? null,
      category_id: li.category_id ?? null,
      catalog_id: li.catalog_id ?? null,
      base_hours: li.base_hours,
      tier: li.tier,
      quantity: li.quantity,
      hours: computeLineHours(li.base_hours, li.tier, li.quantity),
      depends_on: [],
    }))
    .map((li) => withPricing(li, platform, liveRates()));
}

function recomputeHours(line: ProposalLineItem): ProposalLineItem {
  return {
    ...line,
    hours: computeLineHours(line.base_hours, line.tier, line.quantity),
  };
}

export const useProposalEstimatorStore = create<ProposalEstimatorState>()(
  persist(
    (set, get) => ({
      proposals: [],
      loading: isSupabaseConfigured,
      loaded: !isSupabaseConfigured,
      error: null,

      hydrateFromSupabase: async () => {
        if (!isSupabaseConfigured) return;
        set({ loading: true, error: null });
        const supabase = createClient();
        // RLS scopes proposals to admin/manager; others get an empty set.
        const { data, error } = await supabase
          .from("proposals")
          .select("*")
          .order("updated_at", { ascending: false });
        if (error) {
          set({
            loading: false,
            loaded: true,
            error: parseSupabaseError(error),
          });
          return;
        }
        set({
          proposals: (data ?? []).map(rowToQuote),
          loading: false,
          loaded: true,
          error: null,
        });
      },

      createProposal: (input) => {
        const now = new Date().toISOString();
        const id = isSupabaseConfigured
          ? crypto.randomUUID()
          : nextQuoteId(get().proposals);
        const quote: ClientQuote = {
          id,
          title: input.title.trim() || "Untitled quote",
          project_id: input.project_id ?? null,
          client_name: input.client_name?.trim() || undefined,
          notes: undefined,
          platform: input.platform ?? DEFAULT_PLATFORM,
          status: "draft",
          // Guided quotes start empty (the wizard generates lines); manual keep a starter row.
          line_items: input.discovery
            ? []
            : [
                withPricing(
                  emptyLineItem(),
                  input.platform ?? DEFAULT_PLATFORM,
                  liveRates(),
                ),
              ],
          // Add-on hours are priced at their roles' rates as of today (decision 3).
          addons: { ...NEW_ESTIMATE_ADDONS, rates: currentAddonRates(liveRates()) },
          requirements_unclear: false,
          risk_buffer_pct: DEFAULT_RISK_BUFFER_PCT,
          discovery: input.discovery ?? null,
          zoho: input.zoho ?? null,
          owner_id: currentOwnerId(),
          created_at: now,
          updated_at: now,
        };
        const c = input.constraint;
        if (c) {
          quote.context = {
            constraints: c.keys,
            requirements_complete: c.requirements_complete ?? null,
            deal_breakers: dealBreakersFor(null, c.keys, c.budget ?? null),
          };
          quote.schedule_plan = {
            strategy: constraintStrategy(c.keys) ?? c.strategy ?? "efficient",
            ...(c.deadline ? { hard_deadline: c.deadline } : {}),
          };
        }
        set((s) => ({ proposals: [quote, ...s.proposals] }));

        if (isSupabaseConfigured) {
          const ownerId = useAuthStore.getState().user.authId;
          if (!ownerId) {
            set((s) => ({ proposals: s.proposals.filter((p) => p.id !== id) }));
            toast.error("Couldn't create quote", {
              description: "You need to be signed in.",
            });
            return id;
          }
          void (async () => {
            const supabase = createClient();
            const { error } = await supabase.from("proposals").insert({
              id,
              owner_id: ownerId,
              title: quote.title,
              project_id: quote.project_id ?? null,
              client_name: quote.client_name ?? null,
              notes: quote.notes ?? null,
              platform: quote.platform,
              status: quote.status,
              line_items: quote.line_items as unknown as Json,
              addons: quote.addons as unknown as Json,
              requirements_unclear: quote.requirements_unclear,
              discovery: (quote.discovery ?? null) as unknown as Json,
              zoho: (quote.zoho ?? null) as unknown as Json,
              // Only when the dialog set them; otherwise the column defaults.
              ...(quote.context ? { context: quote.context as unknown as Json } : {}),
              ...(quote.schedule_plan ? { schedule_plan: quote.schedule_plan as unknown as Json } : {}),
            });
            if (error) {
              set((s) => ({
                proposals: s.proposals.filter((p) => p.id !== id),
              }));
              toast.error("Couldn't create quote", {
                description: parseSupabaseError(error),
              });
            }
          })();
        }

        return id;
      },

      createProposalFromDraft: (input) => {
        const now = new Date().toISOString();
        const id = isSupabaseConfigured
          ? crypto.randomUUID()
          : nextQuoteId(get().proposals);
        const line_items: ProposalLineItem[] = (
          input.line_items.length
            ? input.line_items
            : [
                {
                  title: "",
                  base_hours: 2,
                  tier: "basic" as ProposalTier,
                  quantity: 1,
                },
              ]
        )
          .map((li) => ({
            id: uid(),
            title: li.title,
            module: li.module ?? null,
            category_id: li.category_id ?? null,
            catalog_id: li.catalog_id ?? null,
            base_hours: li.base_hours,
            tier: li.tier,
            quantity: li.quantity,
            hours: computeLineHours(li.base_hours, li.tier, li.quantity),
            depends_on: [],
          }))
          .map((li) => withPricing(li, input.platform, liveRates()));
        const quote: ClientQuote = {
          id,
          title: input.title.trim() || "Untitled quote",
          project_id: input.project_id ?? null,
          client_name: input.client_name?.trim() || undefined,
          notes: input.notes?.trim() || undefined,
          platform: input.platform,
          status: "draft",
          line_items,
          addons: {
            ...NEW_ESTIMATE_ADDONS,
            ...input.addons,
            rates: currentAddonRates(liveRates()),
          },
          requirements_unclear: input.requirements_unclear ?? false,
          risk_buffer_pct: DEFAULT_RISK_BUFFER_PCT,
          owner_id: currentOwnerId(),
          created_at: now,
          updated_at: now,
        };
        set((s) => ({ proposals: [quote, ...s.proposals] }));

        if (isSupabaseConfigured) {
          const ownerId = useAuthStore.getState().user.authId;
          if (!ownerId) {
            set((s) => ({ proposals: s.proposals.filter((p) => p.id !== id) }));
            toast.error("Couldn't create quote", {
              description: "You need to be signed in.",
            });
            return id;
          }
          void (async () => {
            const supabase = createClient();
            const { error } = await supabase.from("proposals").insert({
              id,
              owner_id: ownerId,
              title: quote.title,
              project_id: quote.project_id ?? null,
              client_name: quote.client_name ?? null,
              notes: quote.notes ?? null,
              platform: quote.platform,
              status: quote.status,
              line_items: quote.line_items as unknown as Json,
              addons: quote.addons as unknown as Json,
              requirements_unclear: quote.requirements_unclear,
            });
            if (error) {
              set((s) => ({
                proposals: s.proposals.filter((p) => p.id !== id),
              }));
              toast.error("Couldn't create quote", {
                description: parseSupabaseError(error),
              });
            }
          })();
        }

        return id;
      },

      createEstimateFromEsther: async (input) => {
        const now = new Date().toISOString();
        const id = isSupabaseConfigured
          ? crypto.randomUUID()
          : nextQuoteId(get().proposals);
        const rates = liveRates();
        const quote: ClientQuote = {
          id,
          title: input.title.trim() || "Untitled quote",
          project_id: null,
          client_name: input.client_name?.trim() || undefined,
          platform: input.platform,
          status: "draft",
          // Each line snapshots today's rate for its role, like any added line.
          line_items: input.line_items.map((li) =>
            withPricing({ ...li, id: uid() }, input.platform, rates),
          ),
          addons: { ...NEW_ESTIMATE_ADDONS, rates: currentAddonRates(rates) },
          requirements_unclear: input.requirements_unclear,
          risk_buffer_pct: DEFAULT_RISK_BUFFER_PCT,
          discovery: null,
          schedule_plan: input.schedule_plan,
          context: input.context,
          zoho: input.zoho ?? null,
          owner_id: currentOwnerId(),
          created_at: now,
          updated_at: now,
        };
        set((s) => ({ proposals: [quote, ...s.proposals] }));
        if (!isSupabaseConfigured) return id;

        const ownerId = useAuthStore.getState().user.authId;
        const rollback = (description: string) => {
          set((s) => ({ proposals: s.proposals.filter((p) => p.id !== id) }));
          toast.error("Couldn't save Esther's estimate", { description });
          return null;
        };
        if (!ownerId) return rollback("You need to be signed in.");
        // Awaited (unlike the other creates): the flow navigates to the
        // estimate only once it exists, so a refused insert can't strand the
        // coordinator on a page for a quote that was never saved.
        const { error } = await createClient()
          .from("proposals")
          .insert({
            id,
            owner_id: ownerId,
            title: quote.title,
            project_id: null,
            client_name: quote.client_name ?? null,
            notes: null,
            platform: quote.platform,
            status: quote.status,
            line_items: quote.line_items as unknown as Json,
            addons: quote.addons as unknown as Json,
            requirements_unclear: quote.requirements_unclear,
            risk_buffer_pct: quote.risk_buffer_pct,
            discovery: null,
            schedule_plan: quote.schedule_plan as unknown as Json,
            context: quote.context as unknown as Json,
            zoho: (quote.zoho ?? null) as unknown as Json,
          });
        return error ? rollback(parseSupabaseError(error)) : id;
      },

      updateProposal: (id, partial) => {
        set((s) => ({
          proposals: s.proposals.map((p) => {
            if (p.id !== id) return p;
            const next = {
              ...p,
              ...partial,
              updated_at: new Date().toISOString(),
            };
            // The questionnaire never re-asks what Setup knows (title, client,
            // platform + what the platform implies) — mirror it here so every
            // caller stays in sync, not just the Setup tab.
            return next.discovery
              ? {
                  ...next,
                  discovery: syncDiscoveryToQuote(next.discovery, next),
                }
              : next;
          }),
        }));
        const columns = Object.keys(partial) as QuoteColumn[];
        if (
          get().proposals.find((p) => p.id === id)?.discovery &&
          !columns.includes("discovery")
        ) {
          // syncDiscoveryToQuote may have rewritten the answers from Setup.
          columns.push("discovery");
        }
        persistQuoteDoc(id, get, columns);
      },

      updateAddons: (id, partial) => {
        set((s) => ({
          proposals: s.proposals.map((p) =>
            p.id === id
              ? {
                  ...p,
                  addons: { ...p.addons, ...partial },
                  updated_at: new Date().toISOString(),
                }
              : p,
          ),
        }));
        persistQuoteDoc(id, get, ["addons"]);
      },

      setDiscovery: (id, discovery) => {
        set((s) => ({
          proposals: s.proposals.map((p) =>
            p.id === id
              ? { ...p, discovery, updated_at: new Date().toISOString() }
              : p,
          ),
        }));
        persistQuoteDoc(id, get, ["discovery"]);
      },

      setLineItems: (id, lines) => {
        set((s) => ({
          proposals: s.proposals.map((p) =>
            p.id === id
              ? { ...p, line_items: lines, updated_at: new Date().toISOString() }
              : p,
          ),
        }));
        persistQuoteDoc(id, get, ["line_items"]);
      },

      applyCurrentRates: (id, next) => {
        set((s) => ({
          proposals: s.proposals.map((p) =>
            p.id === id
              ? {
                  ...p,
                  line_items: next.line_items,
                  addons: { ...p.addons, rates: next.addonRates },
                  updated_at: new Date().toISOString(),
                }
              : p,
          ),
        }));
        persistQuoteDoc(id, get, ["line_items", "addons"]);
      },

      addScopePhaseLines: (id, phases) => {
        const quote = get().proposals.find((p) => p.id === id);
        if (!quote?.discovery || !phases.length) return;
        const labels = new Set(phases.map((ph) => PHASE_META[ph].label));
        const answers = withQuoteAnswers(quote.discovery, quote);
        const result = analyzeDiscovery(answers, currentTeamCalendar());
        const draft = proposalDraftFromDiscovery(answers, result);
        const added = scopeLineItems(
          draft.line_items.filter((li) => li.module && labels.has(li.module)),
          quote.platform,
        );
        if (!added.length) return;
        set((s) => ({
          proposals: s.proposals.map((p) =>
            p.id === id
              ? {
                  ...p,
                  // New lines get the default dependencies, which may point
                  // at lines the quote already has (e.g. a phase's setup).
                  line_items: withDefaultDependencies(
                    [...p.line_items, ...added],
                    new Set(added.map((li) => li.id)),
                  ),
                  updated_at: new Date().toISOString(),
                }
              : p,
          ),
        }));
        persistQuoteDoc(id, get, ["line_items"]);
      },

      regenerateLineItems: (id) => {
        const quote = get().proposals.find((p) => p.id === id);
        if (!quote?.discovery) return;
        // No buffer here on purpose: this turns the estimate into LINE ITEMS,
        // and the risk buffer is a schedule lever. Passing it would inflate the
        // hours — and the price — which is exactly what it must never do.
        const answers = withQuoteAnswers(quote.discovery, quote);
        const result = analyzeDiscovery(answers, currentTeamCalendar());
        const draft = proposalDraftFromDiscovery(answers, result);
        // Which line waits for which (setup before pages, wireframes before
        // template designs…) — the planner runs the rest of a phase in parallel.
        const line_items = withDefaultDependencies(
          scopeLineItems(draft.line_items, quote.platform),
        );
        set((s) => ({
          proposals: s.proposals.map((p) =>
            p.id === id
              ? {
                  ...p,
                  line_items,
                  // Discovery itemises design/QA/PM into phases — don't double-count.
                  addons: { ...p.addons, ...draft.addons },
                  requirements_unclear:
                    draft.requirements_unclear ?? p.requirements_unclear,
                  updated_at: new Date().toISOString(),
                }
              : p,
          ),
        }));
        persistQuoteDoc(id, get, ["line_items", "addons", "requirements_unclear"]);
      },

      applyProjectDeleted: (projectId) =>
        set((s) =>
          s.proposals.some((p) => p.project_id === projectId)
            ? {
                proposals: s.proposals.map((p) =>
                  p.project_id === projectId ? { ...p, project_id: null } : p,
                ),
              }
            : s,
        ),

      applyDealStage: (id, patch) => {
        const prev = get().proposals.find((p) => p.id === id);
        if (!prev?.zoho) return;
        const promote =
          !!patch.approve && (prev.status === "draft" || prev.status === "sent");
        const plan = promote ? planOnStatus(prev, "approved") : undefined;
        set((s) => ({
          proposals: s.proposals.map((p) => {
            if (p.id !== id) return p;
            const zoho = { ...p.zoho! };
            if (patch.stage !== undefined) {
              zoho.stage = patch.stage;
              zoho.stage_synced_at =
                patch.stageSyncedAt ?? new Date().toISOString();
            }
            if (patch.amount !== undefined) zoho.amount = patch.amount;
            return {
              ...p,
              zoho,
              // Winning IS the approval. A REJECTED estimate is left alone —
              // that was a deliberate call about this quote.
              status:
                patch.approve && (p.status === "draft" || p.status === "sent")
                  ? ("approved" as ProposalStatus)
                  : p.status,
              ...(plan ? { schedule_plan: plan } : {}),
              updated_at: new Date().toISOString(),
            };
          }),
        }));
        // Single write carrying the new stage AND the new status, so neither
        // can overwrite the other. The stage/amount are merged into the row's
        // CURRENT zoho, re-read first: this runs on its own (the stage poll),
        // and writing this tab's copy of `zoho` would drop the pushes and
        // attachments a server route recorded since the page loaded.
        if (!isSupabaseConfigured) return;
        const promoted = get().proposals.find((p) => p.id === id)?.status;
        void (async () => {
          const supabase = createClient();
          const { data: row } = await supabase
            .from("proposals")
            .select("zoho")
            .eq("id", id)
            .single();
          const fresh = { ...((row?.zoho ?? prev.zoho) as ProposalZohoLink) };
          if (patch.stage !== undefined) {
            fresh.stage = patch.stage;
            fresh.stage_synced_at = patch.stageSyncedAt ?? new Date().toISOString();
          }
          if (patch.amount !== undefined) fresh.amount = patch.amount;
          const update: Database["public"]["Tables"]["proposals"]["Update"] = {
            zoho: fresh as unknown as Json,
            updated_at: new Date().toISOString(),
          };
          if (promoted && promoted !== prev.status) update.status = promoted;
          if (plan) update.schedule_plan = plan as unknown as Json;
          const { error } = await supabase.from("proposals").update(update).eq("id", id);
          if (error) {
            toast.error("Couldn't save the deal stage", {
              description: parseSupabaseError(error),
            });
            return;
          }
          set((s) => ({
            proposals: s.proposals.map((p) => (p.id === id ? { ...p, zoho: fresh } : p)),
          }));
        })();
      },

      setProposalStatus: (id, status) => {
        const prev = get().proposals.find((p) => p.id === id);
        if (!prev) return;
        // One write for both, like applyDealStage: the status and the launch
        // date it freezes must not be able to land apart.
        const plan = planOnStatus(prev, status);
        set((s) => ({
          proposals: s.proposals.map((p) =>
            p.id === id
              ? {
                  ...p,
                  status,
                  ...(plan ? { schedule_plan: plan } : {}),
                  updated_at: new Date().toISOString(),
                }
              : p,
          ),
        }));

        if (!isSupabaseConfigured) return;
        void (async () => {
          const supabase = createClient();
          const { error } = await supabase
            .from("proposals")
            .update({
              status,
              ...(plan ? { schedule_plan: plan as unknown as Json } : {}),
              updated_at: new Date().toISOString(),
            })
            .eq("id", id);
          if (error) {
            set((s) => ({
              proposals: s.proposals.map((p) =>
                p.id === id
                  ? { ...p, status: prev.status, schedule_plan: prev.schedule_plan }
                  : p,
              ),
            }));
            toast.error("Couldn't update status", {
              description: parseSupabaseError(error),
            });
          }
        })();
      },

      previewConversion: (proposalId, input) => {
        const quote = get().proposals.find((p) => p.id === proposalId);
        if (!quote) return null;
        const lines = input.seedTasks
          ? quote.line_items.filter((li) => li.title.trim())
          : [];
        const planned = Boolean(input.strategy && lines.length);
        const scaffold = phaseScaffold(quote, { buffered: !planned });
        // Planned = sprints: each build line gets its own test task.
        const seeds = planned ? sprintSeeds(quote, scaffold) : lines;
        const plan =
          input.strategy && planned
            ? planSeeds(quote, seeds, input.strategy, scaffold, undefined, {
                buffer: input.buffer !== false,
                sprints: true,
              })
            : null;
        return toPreview(seeds, scaffold, plan);
      },

      previewSchedule: (projectId, strategy) => {
        const quote = get().proposals.find((p) => p.project_id === projectId);
        if (!quote) return null;
        const {
          scaffold,
          phases,
          newPhases,
          newSeeds,
          taskUpdates,
          taskRemovals,
          taskOrphans,
          sprintMode,
          projectSprints,
        } = pendingScheduleWork(projectId, quote);
        const edits = describeTaskUpdates(taskUpdates, projectId);
        const removals = taskRemovals.map((t) => ({
          taskId: t.id,
          title: t.title,
        }));
        const kept = taskOrphans.map((t) => ({
          taskId: t.id,
          title: t.title,
          loggedHours: t.logged_hours ?? 0,
        }));
        // `kept` alone is not work — nothing would be written — so it does not
        // keep the dialog open; it rides along when there IS something to do.
        if (
          !newPhases.length &&
          !newSeeds.length &&
          !edits.length &&
          !removals.length
        ) {
          return toPreview([], [], null); // nothing to do — caller shows "up to date"
        }
        const planned =
          strategy && newSeeds.length
            ? planSeeds(quote, newSeeds, strategy, scaffold, phases)
            : null;
        const plan: SeedPlan | null =
          sprintMode && newSeeds.length
            ? {
                ...(planned ?? { byLineItem: new Map(), sprintDates: new Map(), planHours: null }),
                sprintOf: resyncPlacement(newSeeds, planned, projectSprints, phases),
              }
            : planned;
        return toPreview(newSeeds, newPhases, plan, edits, removals, kept, phases);
      },

      convertToProject: async (proposalId, input) => {
        const quote = get().proposals.find((p) => p.id === proposalId);
        if (!quote) return null;
        // ⚠️ Never twice. The editor offers Start project until the projects
        // store has loaded (it hydrates in parallel), and two admins can press
        // it at once — either way a second project used to be created, with
        // the first left holding the sprints, tasks and assignments unlinked.
        const alreadyLinked = (projectId: string | null | undefined) =>
          Boolean(
            projectId &&
              useProjectsStore.getState().projects.some((p) => p.id === projectId),
          );
        if (alreadyLinked(quote.project_id)) {
          toast.error("This estimate already has a project", {
            description: "Open it from the estimate's View project button.",
          });
          return null;
        }
        const name = input.name.trim() || quote.title;
        const description = quote.client_name
          ? `Client: ${quote.client_name}`
          : undefined;
        // Line items with a real title become tasks (estimate = line hours).
        const lines = input.seedTasks
          ? quote.line_items.filter((li) => li.title.trim())
          : [];
        // Resource-aware plan (dev/QA assignees + capacity-based dates) when a
        // strategy is chosen; null keeps the plain phase-scaffold behaviour.
        // A reviewed preview wins: persist exactly what the user approved rather
        // than recomputing against roster data that may have changed since.
        // Same buffering rule as the preview it persists: with a plan, the
        // buffer is planned into Development, not stretched over the phases.
        const planned =
          input.preview !== undefined
            ? Boolean(input.preview?.plan)
            : Boolean(input.strategy && lines.length);
        const scaffold = phaseScaffold(quote, { buffered: !planned });
        const phases = phaseSetOf(scaffold);
        // Planned = sprints, and each build line comes with its test task.
        const seeds = planned ? sprintSeeds(quote, scaffold) : lines;
        const plan =
          input.preview !== undefined
            ? (input.preview?.plan ?? null)
            : input.strategy && seeds.length
              ? planSeeds(quote, seeds, input.strategy, scaffold, phases, {
                  buffer: true,
                  sprints: true,
                })
              : null;
        const sprintDatesFor = makeSprintDateResolver(input.preview, plan);
        const sprintList = sprintsToCreate(scaffold, plan);
        const clientTasks = (plan?.checkpoints ?? []).map(checkpointTask);

        // ── Demo: synchronous store calls (no FK ordering to worry about). ──
        if (!isSupabaseConfigured) {
          const projectId = useProjectsStore.getState().createProject({
            name,
            description,
            status: "active",
            owner_id: String(useAuthStore.getState().user.id),
            // 0, not the estimate's buffer: the sprints scaffolded below are
            // ALREADY stretched by it (phaseScaffold). The project page treats
            // its percentage as not-yet-applied and offers "Apply", which
            // stretched the dates a second time (10% became ~21%). Same rule
            // as applying it on the project page: once in the dates, it's 0%.
            risk_buffer_pct: 0,
          });
          // Scaffold the tentative timeline as sprints, then slot tasks in.
          const sprintsStore = useSprintsStore.getState();
          const phaseSprint = new Map<string, string>();
          for (const ph of sprintList) {
            const d = sprintDatesFor(ph);
            phaseSprint.set(
              ph.label,
              sprintsStore.createSprint({
                project_id: projectId,
                name: ph.label,
                goal: ph.goal,
                status: "planning",
                start_date: d?.start ?? ph.start_date,
                end_date: d?.end ?? ph.end_date,
              }),
            );
          }
          const tasksStore = useTasksDataStore.getState();
          for (const li of seeds) {
            const p = plan?.byLineItem.get(li.id);
            tasksStore.createTask({
              title: li.title,
              description: undefined,
              status: "todo",
              priority: "medium",
              assignee_ids: p?.assigneeId ? [p.assigneeId] : [],
              reporter_id: CURRENT_USER_ID,
              project_id: projectId,
              sprint_id: phaseSprint.get(sprintLabelOf(li, plan, phases)) ?? null,
              due_date: p?.endDate ?? undefined,
              estimated_hours: seedHours(li, quote.requirements_unclear),
              logged_hours: undefined,
              tags: [phaseLabelForLineItem(li, phases)],
              // The link both directions of the sync are keyed on (0032/0033).
              source_line_item_id: li.id,
            });
          }
          for (const c of clientTasks) {
            tasksStore.createTask({
              title: c.title,
              description: c.description,
              status: "todo",
              priority: c.priority,
              assignee_ids: [],
              reporter_id: CURRENT_USER_ID,
              project_id: projectId,
              sprint_id: phaseSprint.get(c.sprintLabel) ?? null,
              due_date: c.due_date,
              estimated_hours: c.estimated_hours,
              logged_hours: undefined,
              tags: c.tags,
              source_line_item_id: null,
            });
          }
          set((s) => ({
            proposals: s.proposals.map((p) =>
              p.id === proposalId
                ? {
                    ...p,
                    project_id: projectId,
                    status: "approved",
                    updated_at: new Date().toISOString(),
                  }
                : p,
            ),
          }));
          toast.success("Project created from proposal");
          return projectId;
        }

        // ── Live: ordered, awaited inserts so tasks never beat the project FK. ──
        const ownerId = useAuthStore.getState().user.authId;
        if (!ownerId) {
          toast.error("You need to be signed in.");
          return null;
        }
        const supabase = createClient();
        // Re-read the link from the database: another session may have just
        // started this project, and this tab's copy wouldn't know.
        const { data: linkRow } = await supabase
          .from("proposals")
          .select("project_id")
          .eq("id", proposalId)
          .single();
        if (linkRow?.project_id) {
          const { data: existing } = await supabase
            .from("projects")
            .select("id")
            .eq("id", linkRow.project_id)
            .maybeSingle();
          if (existing) {
            set((s) => ({
              proposals: s.proposals.map((p) =>
                p.id === proposalId ? { ...p, project_id: linkRow.project_id } : p,
              ),
            }));
            toast.error("This estimate already has a project", {
              description: "Someone started it a moment ago — reload to see it.",
            });
            return null;
          }
        }
        const projectId = crypto.randomUUID();

        const { data: projRow, error: pErr } = await supabase
          .from("projects")
          .insert({
            id: projectId,
            name,
            description: description ?? null,
            status: "active",
            owner_id: ownerId,
            // Already in the scaffolded sprint dates — see the demo path above.
            risk_buffer_pct: 0,
          })
          .select()
          .single();
        if (pErr || !projRow) {
          toast.error("Couldn't create project", {
            description: parseSupabaseError(pErr),
          });
          return null;
        }
        // Optimistically add so navigation lands on a populated project.
        useProjectsStore.getState().applyRealtimeUpsert(projRow);

        // Scaffold the tentative timeline as sprints — awaited before tasks so
        // the task→sprint FK is satisfied. They stream in via realtime.
        const phaseSprint = new Map<string, string>();
        if (sprintList.length) {
          const sprintRows = sprintList.map((ph, i) => {
            const d = sprintDatesFor(ph);
            return {
              id: crypto.randomUUID(),
              project_id: projectId,
              name: ph.label,
              goal: ph.goal,
              status: "planning" as const,
              start_date: d?.start ?? ph.start_date,
              end_date: d?.end ?? ph.end_date,
              position: i,
            };
          });
          const { data: sData, error: sErr } = await supabase
            .from("sprints")
            .insert(sprintRows)
            .select();
          if (sErr) {
            toast.error("Project created, but the schedule didn't seed", {
              description: parseSupabaseError(sErr),
            });
          } else {
            // Optimistically add so the timeline shows without waiting on realtime.
            const sprintsStore = useSprintsStore.getState();
            for (const r of sData) {
              sprintsStore.applyRealtimeUpsert(r);
              phaseSprint.set(r.name, r.id);
            }
          }
        }

        if (seeds.length) {
          const taskRows = seeds.map((li, i) => ({
            id: crypto.randomUUID(),
            project_id: projectId,
            sprint_id: phaseSprint.get(sprintLabelOf(li, plan, phases)) ?? null,
            source_line_item_id: li.id,
            title: li.title,
            description: null,
            status: "todo" as const,
            priority: "medium" as const,
            reporter_id: ownerId,
            due_date: plan?.byLineItem.get(li.id)?.endDate ?? null,
            estimated_hours: seedHours(li, quote.requirements_unclear),
            logged_hours: null,
            tags: [phaseLabelForLineItem(li, phases)],
            position: i,
          }));
          const { data: tData, error: tErr } = await supabase
            .from("tasks")
            .insert(taskRows)
            .select();
          if (tErr) {
            toast.error("Project created, but tasks didn't seed", {
              description: parseSupabaseError(tErr),
            });
          } else {
            // Optimistically add so the board/backlog isn't empty pre-realtime.
            const tasksStore = useTasksDataStore.getState();
            for (const r of tData) tasksStore.applyRealtimeTaskUpsert(r);
            await seedAssignments(supabase, taskRows, seeds, plan, ownerId, projectId);
          }
        }

        if (clientTasks.length) {
          const { data: cData, error: cErr } = await supabase
            .from("tasks")
            .insert(
              clientTasks.map((c, i) => ({
                id: crypto.randomUUID(),
                project_id: projectId,
                sprint_id: phaseSprint.get(c.sprintLabel) ?? null,
                source_line_item_id: null,
                title: c.title,
                description: c.description,
                status: "todo" as const,
                priority: c.priority,
                reporter_id: ownerId,
                due_date: c.due_date,
                estimated_hours: c.estimated_hours,
                logged_hours: null,
                tags: c.tags,
                position: seeds.length + i,
              })),
            )
            .select();
          if (cErr) {
            toast.error("Project created, but the client checkpoints didn't save", {
              description: parseSupabaseError(cErr),
            });
          } else {
            const tasksStore = useTasksDataStore.getState();
            for (const r of cData) tasksStore.applyRealtimeTaskUpsert(r);
          }
        }

        const { error: qErr } = await supabase
          .from("proposals")
          .update({
            project_id: projectId,
            status: "approved",
            updated_at: new Date().toISOString(),
          })
          .eq("id", proposalId);
        if (qErr) {
          toast.error("Project created, but couldn't link the proposal", {
            description: parseSupabaseError(qErr),
          });
        } else {
          set((s) => ({
            proposals: s.proposals.map((p) =>
              p.id === proposalId
                ? { ...p, project_id: projectId, status: "approved" }
                : p,
            ),
          }));
        }
        toast.success("Project created from proposal");
        return projectId;
      },

      regenerateSchedule: async (projectId, strategy, preview) => {
        const quote = get().proposals.find((p) => p.project_id === projectId);
        if (!quote) {
          toast.error("No estimate is linked to this project.");
          return;
        }
        const {
          scaffold,
          seeds,
          sprintByName,
          phases,
          newPhases,
          newSeeds,
          taskUpdates,
          taskRemovals,
          sprintMode,
          projectSprints,
        } = pendingScheduleWork(projectId, quote);
        if (!scaffold.length && !seeds.length) {
          toast.error("This estimate has no work to schedule yet.");
          return;
        }
        if (
          !newPhases.length &&
          !newSeeds.length &&
          !taskUpdates.length &&
          !taskRemovals.length
        ) {
          toast.info("Schedule is already up to date with the estimate.");
          return;
        }
        const sprintsState = useSprintsStore.getState();
        const tasksState = useTasksDataStore.getState();

        // Bring existing tasks in line with their line items — renames, hours,
        // and the ones whose line item is gone. `updateTask`/`deleteTask` are
        // optimistic write-through, so this covers demo and live alike.
        // Suppressed so the project→estimate mirror doesn't echo the estimate's
        // own values straight back at it. Batched so each person gets ONE
        // notice (and email) for everything this sync changed under them.
        const syncedProject =
          useProjectsStore.getState().projects.find((p) => p.id === projectId)?.name ?? "the project";
        const syncActor = useAuthStore.getState().user.name?.trim() || "Someone";
        batchNotifications(
          {
            summary: (n) =>
              `${syncActor} synced "${syncedProject}" with its estimate: ${n} changes to your tasks`,
            href: `/projects/${projectId}`,
            projectId,
          },
          () =>
        withMirrorSuppressed(() => {
          // A reviewed preview wins over recomputing, same rule as the sprints.
          const edits = preview
            ? preview.edits.map((e): TaskPatch => ({
                taskId: e.taskId,
                title: e.newTitle,
                estimated_hours: e.toHours,
              }))
            : taskUpdates;
          for (const u of edits) {
            tasksState.updateTask(u.taskId, {
              ...(u.title !== undefined ? { title: u.title } : {}),
              ...(u.estimated_hours !== undefined
                ? { estimated_hours: u.estimated_hours }
                : {}),
            });
          }
          const gone = preview
            ? preview.removals.map((r) => r.taskId)
            : taskRemovals.map((t) => t.id);
          for (const taskId of gone) tasksState.deleteTask(taskId);
        }),
        );

        // A reviewed preview wins over recomputing (see convertToProject).
        const planned =
          preview !== undefined
            ? (preview?.plan ?? null)
            : strategy && newSeeds.length
              ? planSeeds(quote, newSeeds, strategy, scaffold, phases)
              : null;
        const plan: SeedPlan | null =
          sprintMode && newSeeds.length && !planned?.sprintOf
            ? {
                ...(planned ?? { byLineItem: new Map(), sprintDates: new Map(), planHours: null }),
                sprintOf: resyncPlacement(newSeeds, planned, projectSprints, phases),
              }
            : planned;
        const sprintDatesFor = makeSprintDateResolver(preview, plan);

        // ── Demo: store methods are already optimistic + synchronous. ──
        if (!isSupabaseConfigured) {
          for (const ph of newPhases) {
            const d = sprintDatesFor(ph);
            sprintByName.set(
              ph.label,
              sprintsState.createSprint({
                project_id: projectId,
                name: ph.label,
                goal: ph.goal,
                status: "planning",
                start_date: d?.start ?? ph.start_date,
                end_date: d?.end ?? ph.end_date,
              }),
            );
          }
          for (const li of newSeeds) {
            const p = plan?.byLineItem.get(li.id);
            tasksState.createTask({
              title: li.title,
              description: undefined,
              status: "todo",
              priority: "medium",
              assignee_ids: p?.assigneeId ? [p.assigneeId] : [],
              reporter_id: CURRENT_USER_ID,
              project_id: projectId,
              sprint_id: sprintByName.get(sprintLabelOf(li, plan, phases)) ?? null,
              due_date: p?.endDate ?? undefined,
              estimated_hours: seedHours(li, quote.requirements_unclear),
              logged_hours: undefined,
              tags: [phaseLabelForLineItem(li, phases)],
              source_line_item_id: li.id,
            });
          }
          // The live path inserts sprints straight through supabase rather than
          // createSprint(), so it never fires the sprint store's own notice.
          // Announce it once here instead — a sync that adds a phase can push
          // the project past the range its PBS purchase order was billed for.
          notifyProjectScheduleChanged(projectId);
          toast.success("Schedule synced from the estimate");
          return;
        }

        // ── Live: sprints first (awaited) so the task→sprint FK holds. ──
        const ownerId = useAuthStore.getState().user.authId;
        if (!ownerId) {
          toast.error("You need to be signed in.");
          return;
        }
        const supabase = createClient();

        if (newPhases.length) {
          const base = sprintsState.sprints.filter(
            (s) => s.project_id === projectId,
          ).length;
          const rows = newPhases.map((ph, i) => {
            const d = sprintDatesFor(ph);
            return {
              id: crypto.randomUUID(),
              project_id: projectId,
              name: ph.label,
              goal: ph.goal,
              status: "planning" as const,
              start_date: d?.start ?? ph.start_date,
              end_date: d?.end ?? ph.end_date,
              position: base + i,
            };
          });
          const { data, error } = await supabase
            .from("sprints")
            .insert(rows)
            .select();
          if (error) {
            toast.error("Couldn't create sprints", {
              description: parseSupabaseError(error),
            });
          } else {
            for (const r of data) {
              sprintsState.applyRealtimeUpsert(r);
              sprintByName.set(r.name, r.id);
            }
          }
        }

        if (newSeeds.length) {
          const rows = newSeeds.map((li, i) => ({
            id: crypto.randomUUID(),
            project_id: projectId,
            sprint_id: sprintByName.get(sprintLabelOf(li, plan, phases)) ?? null,
            source_line_item_id: li.id,
            title: li.title,
            description: null,
            status: "todo" as const,
            priority: "medium" as const,
            reporter_id: ownerId,
            due_date: plan?.byLineItem.get(li.id)?.endDate ?? null,
            estimated_hours: seedHours(li, quote.requirements_unclear),
            logged_hours: null,
            tags: [phaseLabelForLineItem(li, phases)],
            position: i,
          }));
          const { data, error } = await supabase
            .from("tasks")
            .insert(rows)
            .select();
          if (error) {
            toast.error("Couldn't seed tasks", {
              description: parseSupabaseError(error),
            });
          } else {
            for (const r of data) tasksState.applyRealtimeTaskUpsert(r);
            await seedAssignments(supabase, rows, newSeeds, plan, ownerId, projectId);
          }
        }

        notifyProjectScheduleChanged(projectId);
        toast.success("Schedule synced from the estimate");
      },

      deleteProposal: (id) => {
        const before = structuredClone(get().proposals);
        // A waiting Esther estimate keeps the client's file privately: it goes too.
        const storedFile = before.find((p) => p.id === id)?.context?.esther_pending?.file_path;
        set((s) => ({ proposals: s.proposals.filter((p) => p.id !== id) }));

        if (isSupabaseConfigured) {
          void (async () => {
            const supabase = createClient();
            const { error } = await supabase
              .from("proposals")
              .delete()
              .eq("id", id);
            if (error) {
              set({ proposals: before });
              toast.error("Couldn't delete quote", {
                description: parseSupabaseError(error),
              });
            } else if (storedFile) {
              await removeEstherDocument(storedFile);
            }
          })();
        }
      },

      addLineItem: (proposalId, init) => {
        const base = { ...emptyLineItem(), ...init };
        const line = {
          ...base,
          hours: computeLineHours(base.base_hours, base.tier, base.quantity),
        };
        set((s) => ({
          proposals: s.proposals.map((p) =>
            p.id === proposalId
              ? {
                  ...p,
                  line_items: [
                    ...p.line_items,
                    withPricing(line, p.platform, liveRates()),
                  ],
                  updated_at: new Date().toISOString(),
                }
              : p,
          ),
        }));
        persistQuoteDoc(proposalId, get, ["line_items"]);
      },

      addLineItemsFromCatalog: (proposalId, items) => {
        if (!items.length) return;
        set((s) => ({
          proposals: s.proposals.map((p) =>
            p.id === proposalId
              ? {
                  ...p,
                  line_items: [
                    ...p.line_items,
                    ...items.map((it) => lineItemFromCatalog(it, p.platform)),
                  ],
                  updated_at: new Date().toISOString(),
                }
              : p,
          ),
        }));
        persistQuoteDoc(proposalId, get, ["line_items"]);
      },

      updateLineItem: (proposalId, lineId, partial) => {
        set((s) => ({
          proposals: s.proposals.map((p) => {
            if (p.id !== proposalId) return p;
            return {
              ...p,
              line_items: p.line_items.map((li) => {
                if (li.id !== lineId) return li;
                const next: ProposalLineItem = { ...li, ...partial };
                if (
                  partial.base_hours !== undefined ||
                  partial.tier !== undefined ||
                  partial.quantity !== undefined
                ) {
                  return recomputeHours(next);
                }
                return next;
              }),
              updated_at: new Date().toISOString(),
            };
          }),
        }));
        persistQuoteDoc(proposalId, get, ["line_items"]);
      },

      removeLineItem: (proposalId, lineId) => {
        set((s) => ({
          proposals: s.proposals.map((p) => {
            if (p.id !== proposalId) return p;
            const nextLines = p.line_items
              .filter((li) => li.id !== lineId)
              .map((li) => ({
                ...li,
                depends_on: li.depends_on.filter((d) => d !== lineId),
              }));
            return {
              ...p,
              line_items: nextLines.length > 0 ? nextLines : [emptyLineItem()],
              updated_at: new Date().toISOString(),
            };
          }),
        }));
        persistQuoteDoc(proposalId, get, ["line_items"]);
      },
    }),
    {
      name: "timeline-proposal-estimator",
      version: 4,
      storage: proposalEstimatorStorage,
      // Live data is the source of truth in Supabase; don't persist it locally.
      partialize: (s) =>
        isSupabaseConfigured ? { proposals: [] } : { proposals: s.proposals },
      migrate: (state, fromVersion) => {
        if (isSupabaseConfigured) {
          return {
            ...(state as object),
            proposals: [],
          } as unknown as ProposalEstimatorState;
        }
        if (!state || typeof state !== "object") return state;
        // v2/v3 -> v4: add pm_basis to add-ons, requirements_unclear + status to quotes.
        if (fromVersion >= 2) {
          const current = state as {
            proposals?: Array<Record<string, unknown>>;
          };
          const proposals = Array.isArray(current.proposals)
            ? current.proposals.map((q) => {
                const addons =
                  q.addons && typeof q.addons === "object"
                    ? (q.addons as Record<string, unknown>)
                    : {};
                return {
                  ...q,
                  status: typeof q.status === "string" ? q.status : "draft",
                  requirements_unclear:
                    typeof q.requirements_unclear === "boolean"
                      ? q.requirements_unclear
                      : false,
                  addons: {
                    ...DEFAULT_ADDONS,
                    ...addons,
                    pm_basis:
                      addons.pm_basis === "complex" ||
                      addons.pm_basis === "custom"
                        ? addons.pm_basis
                        : "simple",
                  },
                };
              })
            : [];
          return { ...current, proposals } as unknown as ProposalEstimatorState;
        }
        // v1 -> v2 migration: map old complexity tiers + add new fields.
        const legacy = state as {
          proposals?: Array<Record<string, unknown>>;
        };
        const proposals = Array.isArray(legacy.proposals)
          ? legacy.proposals.map((q) => {
              const lineItemsRaw = Array.isArray(q.line_items)
                ? (q.line_items as Array<Record<string, unknown>>)
                : [];
              const line_items: ProposalLineItem[] = lineItemsRaw.map((li) => {
                const oldHours = typeof li.hours === "number" ? li.hours : 2;
                const title = typeof li.title === "string" ? li.title : "";
                return {
                  id:
                    typeof li.id === "string"
                      ? li.id
                      : `${Date.now()}-${Math.random()
                          .toString(36)
                          .slice(2, 9)}`,
                  title,
                  module: null,
                  category_id: null,
                  catalog_id: null,
                  base_hours: oldHours,
                  tier: "basic",
                  quantity: 1,
                  hours: oldHours,
                  depends_on: [],
                };
              });
              return {
                ...q,
                platform: "react_next",
                status: typeof q.status === "string" ? q.status : "draft",
                line_items,
                addons: { ...DEFAULT_ADDONS },
                requirements_unclear: false,
              };
            })
          : [];
        return { ...legacy, proposals } as unknown as ProposalEstimatorState;
      },
    },
  ),
);

/**
 * Project → Estimate: a seeded task's title or hours changing (or the task
 * being deleted) writes straight back onto its line item.
 *
 * Registered through `lib/sync/estimate-project-sync` rather than imported by
 * `tasks-store`, because the import graph runs the other way — this store
 * imports the tasks store, so a direct call back would be a cycle.
 *
 * Silently a no-op for a Member or Viewer: RLS scopes `proposals` to admin +
 * manager, so they hold no quote to find. Correct rather than unfortunate —
 * the write would be refused anyway, and the estimate is the coordinator's
 * document. Their task edit simply doesn't reprice the quote.
 */
const frozenNoticeShown = new Set<string>();

registerTaskMirror((event) => {
  const lineId = event.task.source_line_item_id;
  if (!lineId) return null;
  const quote = useProposalEstimatorStore
    .getState()
    .proposals.find((p) => p.project_id === event.task.project_id);
  if (!quote) return null;

  // Approved or billed: the quote is what the client agreed to, so the task
  // edit stays on the project. Said once per quote per session, not per edit.
  if (quoteIsFrozen(quote)) {
    if (!frozenNoticeShown.has(quote.id)) {
      frozenNoticeShown.add(quote.id);
      toast.info(`Estimate "${quote.title}" is ${quote.status === "approved" ? "approved" : "billed"}`, {
        description:
          "Task changes stay on the project — the estimate keeps the agreed price.",
      });
    }
    return null;
  }

  const next =
    event.kind === "delete"
      ? removeLineItem(quote.line_items, lineId)
      : applyTaskToLineItems(
          quote.line_items,
          lineId,
          event.patch,
          quote.requirements_unclear,
        );
  // null = the line item is already what the task says. Skipping the write
  // keeps a no-op edit from bumping `updated_at` and reshuffling the list.
  if (!next) return null;

  const before = quote.line_items;
  const writeLines = (lines: ProposalLineItem[]) => {
    useProposalEstimatorStore.setState((s) => ({
      proposals: s.proposals.map((p) =>
        p.id === quote.id
          ? { ...p, line_items: lines, updated_at: new Date().toISOString() }
          : p,
      ),
    }));
    persistQuoteDoc(quote.id, useProposalEstimatorStore.getState, ["line_items"]);
  };
  writeLines(next);

  toast.info(
    event.kind === "delete"
      ? `Removed from estimate "${quote.title}"`
      : `Estimate "${quote.title}" updated to match`,
    {
      description: quote.zoho?.deal_id
        ? "The Zoho deal still has the old figures — send it again to update."
        : undefined,
    },
  );

  // Handed back to the tasks store: the task write this mirrors is optimistic,
  // and a server refusal must not leave the quote holding the change.
  return () => writeLines(before);
});

/**
 * A project's schedule moved — warn if that pulls it away from the dates a PBS
 * purchase order was billed against.
 *
 * PBS has no update endpoint for a PO (and no delete), so this is the only
 * thing the app can do: say so at the moment of the edit, while the person who
 * made it is still looking. The PO badge carries the same drift persistently.
 */
const lastPoDriftWarning = new Map<string, string>();

registerScheduleWatcher((projectId) => {
  const quote = useProposalEstimatorStore
    .getState()
    .proposals.find((p) => p.project_id === projectId);
  const po = quote?.pbs;
  if (!po?.po_no) return;

  const range = projectDateRange(
    useSprintsStore
      .getState()
      .sprints.filter((s) => s.project_id === projectId),
  );
  const drift = poScheduleDrift(po, range);
  if (!drift) {
    lastPoDriftWarning.delete(projectId);
    return;
  }
  // Editing three sprints in a row is one drift, not three toasts.
  const key = `${drift.actual.start}|${drift.actual.end}`;
  if (lastPoDriftWarning.get(projectId) === key) return;
  lastPoDriftWarning.set(projectId, key);

  toast.warning(`PO ${po.po_no} no longer matches this schedule`, {
    description:
      `Billed ${drift.billed.start} → ${drift.billed.end}; the project now runs ` +
      `${drift.actual.start} → ${drift.actual.end}. PBS has no way to edit a PO, ` +
      `so update it there by hand.`,
    duration: 10000,
  });
});
