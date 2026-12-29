/**
 * Client quote / proposal estimator — coordinator line items (not sprint tasks).
 * Persisted locally until wired to Supabase (proposals table — see supabase/migrations/).
 *
 * v2 schema: replaces 4-tier complexity with Basic/Advanced/Custom multipliers,
 * adds platform, catalog references, dependencies, quantity, and global rollup
 * add-ons (PM/responsive/design/QA).
 */

import type { ProposalPlatform } from "@/lib/proposal-catalog";
import type { DiscoveryProject, StartingPoint } from "@/types/discovery.types";

export type { ProposalPlatform };

export type ProposalTier = "basic" | "advanced" | "custom";

/** Approval lifecycle: draft → sent → approved/rejected. Approved → convert to project. */
export type ProposalStatus = "draft" | "sent" | "approved" | "rejected";

export interface ProposalLineItem {
  id: string;
  /** Short description of work for the client quote */
  title: string;
  /**
   * Grouping label — **one field, two vocabularies**, which is the only thing
   * connecting the two:
   *
   *  - guided rows get a `PHASE_META` label ("Development") — a delivery phase;
   *  - catalog rows get the catalog's own module ("Homepage - Standard") — a
   *    scope category;
   *  - freehand rows get `null`, shown as "Custom / freehand".
   *
   * Downstream code tells them apart by membership (`module in
   * PHASE_LABEL_TO_ID`), and only phase labels carry delivery meaning — see
   * `phaseLabelForLineItem`, where a non-phase row is scheduled by its ROLE
   * (`responsible`: Creative → Design, QA Tester → QA, …, IT → Development).
   * `catalog_id` is the more reliable discriminator when you need to know which
   * vocabulary a row is using.
   */
  module?: string | null;
  /** Optional category id from the catalog. */
  category_id?: number | null;
  /** Reference back to the catalog row id (per platform). Null = freehand line. */
  catalog_id?: number | null;
  /**
   * Base hours per unit before tier multiplier. Pulled from the catalog when
   * an item is imported, editable manually for freehand lines.
   */
  base_hours: number;
  /** Tier multiplier: basic=1x, advanced=1.5x, custom=2x. */
  tier: ProposalTier;
  /** Quantity (e.g. "per product w/ variations" = multiply by product count). */
  quantity: number;
  /** Computed snapshot: base_hours * tierMultiplier(tier) * quantity. */
  hours: number;
  /** Ids of other line items on the same quote that this depends on. */
  depends_on: string[];
  /**
   * A custom line (not from the catalog or the questionnaire) has hours somebody
   * typed — they need a developer's say-so before the quote goes out. True once
   * someone ticks "Hours confirmed by a developer"; missing = not yet. Inside
   * the `line_items` jsonb, so no migration. See `needsDevConfirm`.
   */
  hours_confirmed?: boolean;
  /**
   * Who does this work and at what seniority — the workbook's Responsible +
   * Level, i.e. the lookup key into `hourly_rates` ("IT|Level 2"). Set when the
   * line is created (catalog row → guided phase → IT Level 1 for freehand) and
   * editable per line. Optional: lines saved before pricing Phase 3 may lack it.
   */
  responsible?: string | null;
  level?: 1 | 2 | null;
  /**
   * The hourly rate this line was PRICED AT — a snapshot, never a lookup. An
   * admin changing a rate must not reprice a quote that was already sent (plan
   * decision 1); "Update to current rates" re-snapshots on purpose. Missing
   * means the line predates Phase 3 and was priced at `LEGACY_HOURLY_RATE`.
   */
  rate?: number | null;
  /**
   * Why Esther added this line ("Let Esther estimate"), in plain words, shown
   * in the line's details for the reviewer. Missing on every other line.
   * Inside the `line_items` jsonb, so no migration.
   */
  esther_note?: string | null;
}

/** Rate snapshots for the roll-up add-ons (plan decision 3: each uses its role's Level 1 rate). */
export interface AddonRates {
  responsive: number;
  design: number;
  qa: number;
  pm: number;
}

/** How the PM percentage is chosen — preset simple/complex or a manual value. */
export type ProposalPmBasis = "simple" | "complex" | "custom";

export interface ProposalAddons {
  pm_enabled: boolean;
  /** Drives `pm_pct`: simple = 10%, complex = 15%, custom = manual entry. */
  pm_basis: ProposalPmBasis;
  pm_pct: number;
  responsive_enabled: boolean;
  responsive_pct: number;
  design_enabled: boolean;
  design_pct: number;
  qa_enabled: boolean;
  qa_pct: number;
  /**
   * The rates the add-on hours were priced at (snapshot, like a line's `rate`).
   * Missing = the quote predates Phase 3 and every add-on hour was priced at
   * `LEGACY_HOURLY_RATE`. Rides inside the existing `addons` jsonb, so no new
   * column and no whitelist changes.
   */
  rates?: AddonRates;
}

/**
 * Snapshot of the Zoho CRM Deal a quote was imported from. Stored as jsonb on
 * `proposals.zoho` (migration 0029) so the CRM context (and a link back) is
 * available without calling Zoho again.
 */
/** A Zoho Products record picked for an estimate (and, later, for its Deal). */
export interface ZohoProductLink {
  id: string;
  name: string;
  code?: string | null;
  /** Standard `Product_Category` picklist (Creative / Sysdev / …). */
  category?: string | null;
  /** The org's own category field (ONBOARDING / SEO / …), when it has one. */
  tag?: string | null;
  /** Catalogue price from Zoho — reference only; the quote is priced by hours. */
  unit_price?: number | null;
}

/**
 * The estimate's link into PBS (the billing system).
 *
 * `client_id` is a PBS-internal numeric id — NOT the Zoho account id. The two
 * systems share no identifiers, and PBS has no clients endpoint, so the id is
 * picked in the estimator from a list derived from PO history.
 */
export interface ProposalPbsLink {
  client_id?: string | null;
  /** Three-letter client code, kept for display so the UI needn't re-derive it. */
  client_code?: string | null;
  po_id?: number | string | null;
  po_no?: string | null;
  /** When the PO was created (by this app, or in PBS if it was adopted). */
  created_at?: string | null;
  /**
   * The PO already existed in PBS and somebody linked it here, rather than this
   * app creating it. Set only by the explicit "Link PO …" confirmation in the
   * Create PO dialog — the match is on name-within-client, which is a candidate
   * and not an identifier, so the provenance is worth recording.
   */
  adopted?: boolean | null;
  /**
   * The project date range the PO was filed with (`YYYY-MM-DD`).
   *
   * Kept here because PBS stores it in a separate `po_parameter` record that no
   * endpoint this app may call returns — `fetch-po` gives back the PO row only.
   * So this is the app's only record of what was sent, and it is never refreshed
   * from PBS the way `status` is.
   */
  start_date?: string | null;
  end_date?: string | null;
  /**
   * The PO's status letter as PBS holds it — live history shows N, A, B, C and
   * E in use, so a PO does move after this app creates it. Refreshed by reading
   * `fetch-po` with the stored `po_id`; exact, so unlike linking it needs no
   * confirmation.
   */
  status?: string | null;
  /** When `status` was last confirmed against PBS. */
  status_synced_at?: string | null;
  /** PBS answered "PO not found" — the number here no longer exists there. */
  missing?: boolean | null;
  /**
   * Server-side claim while a PO is being created — the compare-and-set that
   * stops two submits creating two POs. PBS has no delete endpoint.
   */
  creating_at?: string | null;
}

export interface ProposalZohoLink {
  /** Set when the quote was started from a Deal. */
  deal_id?: string | null;
  deal_name?: string | null;
  /** Company (Accounts module) — the client being billed. */
  account_id?: string | null;
  account?: string | null;
  /** Person at that company (Contacts module). An account can have several. */
  contact_id?: string | null;
  contact?: string | null;
  contact_email?: string | null;
  contact_phone?: string | null;
  /** Salesperson who owns the record (Owner). */
  owner?: string | null;
  closing_date?: string | null;
  amount?: number | null;
  currency?: string | null;
  quote_number?: string | number | null;
  /**
   * Files this app has put on the deal, `filename -> ISO timestamp`.
   *
   * Zoho does NOT dedupe attachments — the same filename twice makes two
   * records, and there is no DELETE scope to remove one. The filename carries
   * the estimate's date, so an edited estimate produces a genuinely new document
   * that is worth attaching, while re-sending the same one is skipped.
   */
  attachments?: Record<string, string> | null;
  /** Deal stage as of the last time this app read or wrote it in Zoho. */
  stage?: string | null;
  /** When `stage` was last confirmed against Zoho (absent = as of import). */
  stage_synced_at?: string | null;
  /**
   * Products this estimate is selling, chosen from the CRM's Products module.
   * Stored on the quote, not (yet) written onto the Deal — that needs the API
   * name of this org's "Packages" subform.
   */
  products?: ZohoProductLink[] | null;
  /** Set when THIS app opened the deal (POST /api/zoho/deals), not imported it. */
  created_in_zoho_at?: string | null;
  /**
   * Server-side claim marker while a deal is being created — the compare-and-set
   * that stops two concurrent requests opening two deals. Cleared on both the
   * success and failure paths; a value older than 2 min is treated as a crashed
   * request and stolen.
   */
  creating_at?: string | null;
  /** Deep link into the Zoho CRM record. */
  web_url?: string | null;
  imported_at: string;
  /**
   * CRM stage → when this app pushed it, e.g.
   * `{ "Proposal Sent": "2026-08-…", "Project Completed": "2026-09-…" }`.
   *
   * Per-stage rather than a single flag, because the deal advances more than
   * once over its life. It's the idempotency guard: Zoho does NOT dedupe
   * attachments, so re-pushing a stage would duplicate its file. Written
   * server-side by `POST /api/zoho/deals/[id]/push`.
   *
   * Read it via `zohoPushes()` — that folds in the legacy fields below.
   */
  pushes?: Record<string, string> | null;
  /** @deprecated Superseded by `pushes`; kept so quotes pushed before it still read correctly. */
  pushed_at?: string | null;
  /** @deprecated Superseded by `pushes`. */
  pushed_stage?: string | null;
}

/** Best-fit / Fastest plan with real people; Manual = team-level, nobody assigned. */
export type ScheduleStrategy = "efficient" | "quick" | "none";

export interface ProposalSchedulePlan {
  strategy: ScheduleStrategy;
  /** Launch date (YYYY-MM-DD) quoted when approved; null until then. */
  quoted_finish?: string | null;
  quoted_at?: string | null;
  /**
   * Set when the quote is approved with the risk buffer PRICED in. An
   * approved/billed quote without it was agreed before the buffer was priced,
   * so it keeps the price the client saw (see `riskBufferPriced`).
   */
  buffer_priced?: boolean;
  /**
   * Client review time in working days for every client checkpoint (scope
   * sign-off, design approval, acceptance testing…). Null/missing = the
   * questionnaire's "client review turnaround", else 3 (`reviewDaysOf`).
   */
  review_days?: number | null;
  /**
   * The schedule answers, set on the Adjust tab for EVERY estimate (moved out
   * of the questionnaire's section 7, 2026-11-12). Missing = the questionnaire's
   * old answer, if there is one (`scheduleInputsOf`). Inside this jsonb, so no
   * migration and no new whitelist entry.
   */
  start_date?: string | null; // YYYY-MM-DD; empty = today
  hard_deadline?: string | null; // YYYY-MM-DD; empty = none
  blackout?: boolean | null;
  blackout_notes?: string | null;
}

/**
 * Project context set on the Setup tab (`proposals.context`, migration 0054).
 * Missing keys read the questionnaire's old answers — see `contextOf`.
 */
export interface ProposalContext {
  primary_goal?: string;
  primary_goal_other?: string;
  starting_point?: StartingPoint | "";
  /** Legacy (before starting_point): read only as a fallback by `contextOf`. */
  is_redesign?: boolean;
  current_url?: string;
  regulated_industry?: boolean;
  regulated_type?: string;
  regulated_type_other?: string;
  /**
   * Scope assumptions printed on a LINE-ITEMS-ONLY quote (one per line). A
   * guided quote keeps its own (`discovery.assumptions`, generated from the
   * answers); this is the list a coordinator types when there is no
   * questionnaire. Missing / empty = the quote prints none.
   */
  assumptions?: string[] | null;
  /**
   * Set when Esther drafted this estimate from a client document: the file,
   * her summary, the requirements she found, what no line covers and what a
   * developer should check. Read by the Line items tab's "Esther's draft" card.
   */
  esther?: import("@/lib/esther/estimate/types").EstherDraftMeta | null;
  /**
   * "Save and finish later" in Let Esther estimate (revision 3): her reading
   * and the answers so far, while the coordinator checks with the client.
   * Saved from her first screen too (no scan / draft yet). The client's file is
   * kept privately in the `esther-documents` bucket (0057) at `file_path`,
   * pasted text in `pasted`; both go once she drafts or the row is deleted.
   * Cleared (the row replaced) once she drafts.
   */
  esther_pending?: {
    scan?: import("@/lib/esther/estimate/types").ScanResult | null;
    draft?: import("@/components/features/esther-estimate/EstherDetails").DetailsDraft | null;
    /** Where it was left: her first screen, or a step of the conversation ("review", "q:Q2", …). */
    step?: "drop" | "details";
    at?: string | null;
    /** The client's file in the private bucket, or null (pasted / none / not kept). */
    file_path?: string | null;
    /** Pasted text instead of a file. */
    pasted?: string | null;
    deal_breakers: import("@/lib/estimator/deal-breakers").DealBreakers;
    /** The project constraint picked on Esther's first screen. */
    constraint?: import("@/lib/esther/estimate/types").ConfirmedAnswers["constraint"];
    /** The deadline typed on Esther's first screen ("" / missing = not given). */
    deadline?: string;
    note: string;
    file_name: string;
    saved_at: string;
  } | null;
  /** What the client won't move on (Setup / Esther's first screen) — `lib/estimator/deal-breakers.ts`. */
  deal_breakers?: import("@/lib/estimator/deal-breakers").DealBreakers | null;
  /**
   * The project's constraints (New-estimate dialog, Esther, Setup) —
   * `lib/estimator/constraints.ts`. Any combination of Time (fixed deadline),
   * Scope (fixed requirements) and Cost (fixed budget); `[]` = None. Missing on
   * estimates made before the question: they plan as they always did. Read
   * ONLY through `constraintsOf`, which also maps `constraint` below.
   */
  constraints?: ConstraintKey[] | null;
  /** Legacy single choice (first cut, never shipped) — mapped by `constraintsOf`. */
  constraint?: ProjectConstraint | null;
  /** Scope's question: "Do you have all the requirements from the client?" null = not answered. */
  requirements_complete?: boolean | null;
  /** Which constraint the coordinator protects when they conflict ("all" = keep all, review alternatives). */
  constraint_priority?: ConstraintKey | "all" | null;
  /** Every change to a fixed deadline / budget / scope, with the client's approval (newest last). */
  constraint_changes?: ConstraintChange[];
  /** Lines moved to a phase 2 to resolve a conflict — kept so they can be restored. */
  phase2_lines?: ProposalLineItem[];
}

/** Time = fixed deadline, Scope = fixed requirements, Cost = fixed budget. Not exclusive. */
export type ConstraintKey = "time" | "scope" | "cost";

/** Legacy single choice — see `constraintsOf`. */
export type ProjectConstraint = "time" | "scope" | "cost" | "all" | "none";

/** A change to a fixed constraint, documented with the client's approval. */
export interface ConstraintChange {
  kind: "deadline" | "budget" | "scope";
  from: string; // e.g. "2027-03-01", "$40,000", "Line A, Line B"
  to: string;
  /** Who at the client approved it; null when the constraint wasn't fixed (no approval needed). */
  client_contact: string | null;
  method: string | null; // Email / Call / Meeting / Signed change order
  approved_on: string | null; // YYYY-MM-DD
  note: string;
  by: string | null; // who recorded it (name)
  at: string; // ISO timestamp
}

export interface ClientQuote {
  id: string;
  /**
   * Who created it (`proposals.owner_id`). Read-only: set on insert, never
   * sent by `quoteUpdatePayload`. Read by the Getting started checklist.
   */
  owner_id?: string | null;
  title: string;
  /** Optional link to an internal project for context */
  project_id?: string | null;
  client_name?: string;
  notes?: string;
  /** Which platform's catalog this quote pulls from. */
  platform: ProposalPlatform;
  /** Approval lifecycle. New quotes start as `draft`. */
  status: ProposalStatus;
  line_items: ProposalLineItem[];
  /** Roll-up add-ons applied on top of dev hours (PM, responsive, design, QA). */
  addons: ProposalAddons;
  /**
   * Guided-scoping answers (the merged Discovery questionnaire). Present when the
   * estimate was built via the guided path; risk/timeline/Min-Mid-Max derive from
   * it (lib/discovery). Null/undefined = a catalog/manual quote with no scope.
   */
  discovery?: DiscoveryProject | null;
  /**
   * When true, requirements aren't pinned down yet — every line is priced as
   * Advanced (1.5×) for the totals regardless of its own tier (workbook rule).
   */
  requirements_unclear: boolean;
  /**
   * Schedule contingency, 0–100 (migration 0036).
   *
   * ⚠️ Stretches the TIMELINE only. Hours — and therefore the price — are
   * untouched; `requirements_unclear` is the control that reprices for risk.
   */
  risk_buffer_pct: number;
  /**
   * How the timeline is planned (Adjust tab, migration 0050) and the launch
   * date quoted when the estimate was approved. Null = Best-fit. Dates only.
   */
  schedule_plan?: ProposalSchedulePlan | null;
  /** Setup tab's project context (goal, redesign, regulated industry). */
  context?: ProposalContext | null;
  /** Set when the quote was imported from a Zoho CRM Deal. */
  zoho?: ProposalZohoLink | null;
  /** Which PBS client this bills to, and the PO once it exists. */
  pbs?: ProposalPbsLink | null;
  created_at: string;
  updated_at: string;
}
