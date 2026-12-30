import { z } from "zod";

import { STARTING_POINTS } from "@/lib/discovery/constants";
import { DEAL_BREAKER_KEYS } from "@/lib/estimator/deal-breakers";
import { RESPONSIBLE_ROLES } from "@/lib/pricing/hourly-rates";

/**
 * "Let Esther estimate" — what crosses the wire between the browser and the
 * two server routes (`/api/esther/scan`, `/api/esther/draft`).
 *
 * Shared by both sides, so it holds no server code. Each Claude reply is
 * checked against these Zod schemas before anything uses it: structured
 * outputs guarantee the SHAPE, but a catalog id, a role or an hour count still
 * has to be checked against this app's data (see `build.ts`).
 */

export const ESTHER_PLATFORMS = [
  "wordpress",
  "shopify",
  "wix",
  "squarespace",
  "php",
  "react_next",
  "custom",
] as const;

export const ESTHER_GOALS = [
  "lead_gen",
  "ecommerce",
  "brand_awareness",
  "recruiting",
  "customer_portal",
  "event_registration",
  "other",
] as const;

export const ESTHER_REGULATED = ["healthcare", "finance", "legal", "education", "other"] as const;

/** Where a value came from. Drives the green / amber / "please answer" tags. */
export const SOURCES = ["document", "guess", "none"] as const;
export type Source = (typeof SOURCES)[number];

/** Limits shared by the dropzone and the routes. Vercel caps a request at 4.5 MB. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
export const MAX_TEXT_CHARS = 300_000;
export const ACCEPTED_EXTENSIONS = [".pdf", ".docx", ".xlsx", ".xls", ".csv", ".txt", ".md"] as const;
export const ACCEPTED_LABEL = "Esther reads PDF, Word (.docx), Excel (.xlsx), CSV and text files.";

// Quotes and suggestions are "" when empty, not null: structured outputs allow at
// most 16 nullable fields per schema, and every value here already is one.
const sourced = <T extends z.ZodTypeAny>(value: T) =>
  z.object({ value, source: z.enum(SOURCES), quote: z.string() });
/**
 * No quote: the value IS the client's words (a web address, blackout notes).
 * Also keeps the scan under the API's grammar size limit — with a quote on
 * these two, every scan was refused with "The compiled grammar is too large"
 * (found 2026-12-28). `e2e/esther-estimate.spec.ts` checks the size budget.
 */
const sourcedPlain = <T extends z.ZodTypeAny>(value: T) =>
  z.object({ value, source: z.enum(SOURCES) });

export const scanResultSchema = z.object({
  project_title: z.string(),
  client_name: z.string().nullable(),
  summary: z.string(),
  /** Total team hours, roughly: checked against the deadline and budget before she asks anything. */
  rough_hours: z.number(),
  platform: sourced(z.enum(ESTHER_PLATFORMS).nullable()),
  // No quote: a goal is her reading of the brief, and the scan is at its size limit.
  primary_goal: sourcedPlain(z.enum(ESTHER_GOALS).nullable()),
  starting_point: sourced(z.enum(STARTING_POINTS).nullable()),
  current_url: sourcedPlain(z.string().nullable()),
  regulated_industry: sourced(z.boolean().nullable()),
  regulated_type: sourcedPlain(z.enum(ESTHER_REGULATED).nullable()),
  start_date: sourced(z.string().nullable()),
  hard_deadline: sourced(z.string().nullable()),
  review_days: sourced(z.number().nullable()),
  blackout: sourced(z.boolean().nullable()),
  blackout_notes: sourcedPlain(z.string().nullable()),
  requirements: z
    .array(z.object({ id: z.string(), area: z.string(), text: z.string(), quote: z.string() })),
  questions: z.array(
    z.object({
      id: z.string(),
      question: z.string(),
      why: z.string(),
      kind: z.enum(["choice", "number", "yes_no", "text"]),
      options: z.array(z.string()),
      suggested: z.string(),
      /** Her answers as scope sentences: one per option, then one with "{answer}" (`statements.ts`). */
      statements: z.array(z.string()),
      /** What the answer moves (revision 3). Anything but "neither" can't be skipped without a confirm. */
      affects: z.enum(["hours", "timeline", "both", "neither"]),
    }),
  ),
});
/**
 * A reading as the app keeps it. `said` is the sentence for the answer already
 * given when an older reading was worded on resume; it is not in the schema
 * Claude fills in (that one is at its size limit).
 */
export const savedScanSchema = scanResultSchema.extend({
  questions: z.array(
    scanResultSchema.shape.questions.element.extend({
      said: z.object({ answer: z.string(), statement: z.string() }).optional(),
    }),
  ),
});
export type ScanResult = z.infer<typeof savedScanSchema>;
export type ScanQuestion = ScanResult["questions"][number];
export type ScanRequirement = ScanResult["requirements"][number];

/** `/api/esther/statements`: wording for a reading saved before she wrote `statements`. */
export const statementsRequestSchema = z.object({
  summary: z.string().max(4000),
  questions: z
    .array(
      z.object({
        id: z.string().max(40),
        question: z.string().max(1000),
        kind: z.enum(["choice", "number", "yes_no", "text"]),
        options: z.array(z.string().max(500)).max(10),
        /** The answer already given, or her suggestion when there is none ("" = neither). */
        answer: z.string().max(1000),
      }),
    )
    .min(1)
    .max(20),
});
export type StatementsRequest = z.infer<typeof statementsRequestSchema>;
export const statementsResultSchema = z.object({
  questions: z.array(z.object({ id: z.string(), said: z.string(), statements: z.array(z.string()) })),
});
export type StatementsResult = z.infer<typeof statementsResultSchema>;

export const draftLineSchema = z.object({
  catalog_id: z.number().int().nullable(),
  title: z.string(),
  base_hours: z.number(),
  responsible: z.enum(RESPONSIBLE_ROLES),
  level: z.union([z.literal(1), z.literal(2)]),
  tier: z.enum(["basic", "advanced", "custom"]),
  quantity: z.number().int(),
  /** Catalog lines only: per-unit hours backed by finished-task history, else null. */
  adjusted_hours: z.number().nullable(),
  requirement_ids: z.array(z.string()),
  note: z.string(),
});
export type DraftLine = z.infer<typeof draftLineSchema>;

export const draftResultSchema = z.object({
  lines: z.array(draftLineSchema).min(1),
  assumptions: z.array(z.string()),
  open_questions: z.array(z.string()),
  requirements_unclear: z.boolean(),
});
export type DraftResult = z.infer<typeof draftResultSchema>;

/**
 * What the coordinator confirmed in the conversation with Esther (EstherDetails). Sent with
 * the draft request (so Esther prices what was agreed, not what she guessed)
 * and written onto the estimate (Setup's context + the Adjust tab's schedule).
 */
export const confirmedAnswersSchema = z.object({
  title: z.string().min(1).max(200),
  client_name: z.string().max(200),
  platform: z.enum(ESTHER_PLATFORMS),
  primary_goal: z.enum(ESTHER_GOALS).nullable(),
  starting_point: z.enum(STARTING_POINTS),
  current_url: z.string().max(500),
  regulated_industry: z.boolean(),
  regulated_type: z.enum(ESTHER_REGULATED).nullable(),
  start_date: z.string().max(10), // YYYY-MM-DD or "" = as soon as approved
  hard_deadline: z.string().max(10), // YYYY-MM-DD or "" = none
  review_days: z.number().int().min(1).max(30),
  blackout: z.boolean(),
  blackout_notes: z.string().max(1000),
  /** Esther's own questions: id → the answer as text ("" = "not sure, assume"). */
  extra: z.record(z.string(), z.string().max(1000)),
  /** Her questions the coordinator skipped after confirming they change nothing. */
  skipped: z.array(z.string().max(40)).max(20).optional(),
  /**
   * The project constraints (Esther's first screen, required for new drafts):
   * any of Time / Scope / Cost, [] = None. Optional so an older saved
   * "finish later" still parses.
   */
  constraint: z
    .object({
      keys: z.array(z.enum(["time", "scope", "cost"])).max(3),
      requirements_complete: z.boolean().nullable(),
      strategy: z.enum(["efficient", "quick", "none"]).nullable(),
    })
    .nullable()
    .optional(),
  /** Ticked on Esther's first screen — saved on the estimate as Setup's deal-breakers. */
  deal_breakers: z
    .object({
      picked: z.array(z.enum(DEAL_BREAKER_KEYS)).max(DEAL_BREAKER_KEYS.length),
      budget_cap: z.number().min(0).max(100_000_000).nullable().optional(),
      must_haves: z.string().max(1000).optional(),
      other: z.string().max(1000).optional(),
    })
    .nullable()
    .optional(),
});
export type ConfirmedAnswers = z.infer<typeof confirmedAnswersSchema>;

/** Kept on the estimate (`proposals.context.esther`) so reviewers see where the draft came from. */
export interface EstherDraftMeta {
  file_name: string;
  drafted_at: string;
  summary: string;
  requirements: ScanRequirement[];
  /** Requirement ids no line covers — shown to the reviewer as "not priced". */
  uncovered: string[];
  open_questions: string[];
  /** The past approved estimates Esther was shown (ids, for "Based on" links). */
  based_on?: string[];
  /** How many uploaded past estimates (Settings → Esther's past estimates) she was shown. */
  references_used?: number;
  /** Her questions skipped as "won't change the hours or dates" — the log (revision 3). */
  skipped?: { question: string; by: string; at: string }[];
  /** "I've reviewed these risks and assumptions", ticked before she drafted: who, when, what was shown. */
  review_ack?: { by: string; at: string; assumptions: string[]; answers?: string[]; risks: string[] };
}

/** The errors the routes return, so the UI can say something useful for each. */
export type EstherErrorCode =
  | "not_configured"
  | "bad_input"
  | "too_large"
  | "unreadable"
  | "refused"
  | "busy"
  | "failed";
