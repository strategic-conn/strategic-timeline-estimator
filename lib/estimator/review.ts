/**
 * Team review of an estimate's hours, and the CSV round trip (2026-12-15).
 *
 * Pure: no store, no network. Used by the creator's editor, the reviewer's
 * page and the /api/estimate-reviews routes, so all three apply the same rules.
 *
 *  - A reviewer sees `ReviewLine`s: hours, quantity, tier and role — never a
 *    rate or a price (decided: hours only).
 *  - Who must review is DERIVED from the lines: any Creative line needs a
 *    creative, any other billable line a developer (`requiredDisciplines`).
 *  - A reviewer's copy (or an uploaded CSV) is compared with the lines it
 *    started from (`diffLines`), and only those changes are applied onto the
 *    estimate as it is NOW (`applyLineChanges`) — so the creator's own edits
 *    made meanwhile are kept.
 */
import { computeLineHours, TIER_MULTIPLIERS } from "@/lib/constants/proposal-estimator";
import { RESPONSIBLE_ROLES, type HourlyRate } from "@/lib/pricing/hourly-rates";
import { currentRate, defaultRoleFor, roleOf, withPricing } from "@/lib/pricing/line-pricing";
import type { ProposalPlatform } from "@/lib/proposal-catalog";
import type { ProposalLineItem, ProposalTier } from "@/types/proposal.types";

export type Discipline = "dev" | "creative";
export type ReviewStatus = "pending" | "submitted" | "accepted";

export const DISCIPLINE_LABEL: Record<Discipline, string> = {
  dev: "Development",
  creative: "Creative",
};

/** What a reviewer sees and edits of one line. No rate, no price. */
export interface ReviewLine {
  id: string;
  title: string;
  module: string | null;
  responsible: string;
  level: 1 | 2;
  tier: ProposalTier;
  quantity: number;
  base_hours: number;
  /** base_hours × tier × quantity — derived, never trusted from input. */
  hours: number;
  /** From the catalog (read-only context for the reviewer). */
  catalog: boolean;
}

export interface EstimateReview {
  id: string;
  proposal_id: string;
  reviewer_id: string;
  discipline: Discipline;
  status: ReviewStatus;
  request_note: string;
  reply_note: string;
  base_lines: ReviewLine[];
  proposed_lines: ReviewLine[];
  requested_by: string | null;
  requested_at: string;
  submitted_at: string | null;
  accepted_at: string | null;
}

const TIERS: ProposalTier[] = ["basic", "advanced", "custom"];
const MAX_LINES = 500;

/** Which discipline reviews work done by this role. PM / Coordinator: nobody. */
export function disciplineOfRole(responsible: string | null | undefined): Discipline | null {
  if (responsible === "Creative") return "creative";
  if (responsible === "IT" || responsible === "QA Tester") return "dev";
  return null;
}

/** Disciplines whose work-key holders are suggested as reviewers. */
export function holdsDiscipline(workKeys: string[] | undefined, d: Discipline): boolean {
  return (workKeys ?? []).some((k) => disciplineOfRole(k.split("|")[0]) === d);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** A line as a reviewer sees it. */
export function toReviewLines(
  lines: ProposalLineItem[],
  platform: ProposalPlatform,
): ReviewLine[] {
  return lines
    .filter((li) => li.title.trim() || li.base_hours > 0)
    .map((li) => {
      const role = roleOf(li) ?? defaultRoleFor(li, platform);
      return {
        id: li.id,
        title: li.title,
        module: li.module ?? null,
        responsible: role.responsible,
        level: role.level,
        tier: li.tier,
        quantity: li.quantity,
        base_hours: li.base_hours,
        hours: computeLineHours(li.base_hours, li.tier, li.quantity),
        catalog: li.catalog_id != null,
      };
    });
}

/** Which disciplines this estimate needs a review from. */
export function requiredDisciplines(
  lines: ProposalLineItem[],
  platform: ProposalPlatform,
): Discipline[] {
  const set = new Set<Discipline>();
  for (const l of toReviewLines(lines, platform)) {
    const d = disciplineOfRole(l.responsible);
    if (d) set.add(d);
  }
  return (["dev", "creative"] as const).filter((d) => set.has(d));
}

export interface ReviewGate {
  required: Discipline[];
  /** Required disciplines without an ACCEPTED review. */
  missing: Discipline[];
  /** Reviews still with the reviewer, or waiting for the creator. */
  open: EstimateReview[];
  ok: boolean;
}

/** May this estimate go to Zoho / be approved? */
export function reviewGate(
  reviews: EstimateReview[],
  lines: ProposalLineItem[],
  platform: ProposalPlatform,
): ReviewGate {
  const required = requiredDisciplines(lines, platform);
  const accepted = new Set(
    reviews.filter((r) => r.status === "accepted").map((r) => r.discipline),
  );
  const missing = required.filter((d) => !accepted.has(d));
  const open = reviews.filter((r) => r.status !== "accepted");
  return { required, missing, open, ok: missing.length === 0 && open.length === 0 };
}

// ---------------------------------------------------------------- changes

export interface LineUpdate {
  id: string;
  before: ReviewLine;
  after: ReviewLine;
  /** Field names that changed, for the preview ("hours", "title", …). */
  fields: string[];
}

export interface LineChanges {
  updated: LineUpdate[];
  added: ReviewLine[];
  removed: ReviewLine[];
}

export function hasChanges(c: LineChanges): boolean {
  return c.updated.length + c.added.length + c.removed.length > 0;
}

const COMPARED: (keyof ReviewLine)[] = [
  "title",
  "module",
  "responsible",
  "level",
  "tier",
  "quantity",
  "base_hours",
];

/** What changed between the lines sent and the lines that came back. */
export function diffLines(before: ReviewLine[], after: ReviewLine[]): LineChanges {
  const was = new Map(before.map((l) => [l.id, l]));
  const now = new Map(after.map((l) => [l.id, l]));
  const updated: LineUpdate[] = [];
  const added: ReviewLine[] = [];
  for (const a of after) {
    const b = was.get(a.id);
    if (!b) {
      added.push(a);
      continue;
    }
    const fields = COMPARED.filter((k) => (b[k] ?? null) !== (a[k] ?? null)).map(
      (k) => (k === "base_hours" || k === "quantity" || k === "tier" ? "hours" : k),
    );
    if (fields.length) updated.push({ id: a.id, before: b, after: a, fields: [...new Set(fields)] });
  }
  const removed = before.filter((b) => !now.has(b.id));
  return { updated, added, removed };
}

function newId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

/**
 * Apply reviewed / uploaded changes onto the estimate's CURRENT lines.
 * A role change re-snapshots that role's rate as of now (as the line's own
 * role picker does). A line the creator deleted meanwhile is skipped.
 * `confirmDisciplines`: lines of these disciplines get `hours_confirmed`
 * (a reviewer has now checked them).
 */
export function applyLineChanges(
  current: ProposalLineItem[],
  changes: LineChanges,
  platform: ProposalPlatform,
  rates: HourlyRate[],
  confirmDisciplines: Discipline[] = [],
): ProposalLineItem[] {
  const removed = new Set(changes.removed.map((l) => l.id));
  const updates = new Map(changes.updated.map((u) => [u.id, u.after]));
  const confirm = new Set(confirmDisciplines);

  const next: ProposalLineItem[] = current
    .filter((li) => !removed.has(li.id))
    .map((li) => {
      const u = updates.get(li.id);
      let line: ProposalLineItem = li;
      if (u) {
        const oldRole = roleOf(li) ?? defaultRoleFor(li, platform);
        const roleChanged =
          oldRole.responsible !== u.responsible || oldRole.level !== u.level;
        line = {
          ...li,
          title: u.title,
          module: u.module,
          responsible: u.responsible,
          level: u.level,
          tier: u.tier,
          quantity: u.quantity,
          base_hours: u.base_hours,
          hours: computeLineHours(u.base_hours, u.tier, u.quantity),
          rate: roleChanged
            ? currentRate(rates, { responsible: u.responsible, level: u.level })
            : li.rate,
        };
      }
      const d = disciplineOfRole((roleOf(line) ?? defaultRoleFor(line, platform)).responsible);
      if (d && confirm.has(d)) line = { ...line, hours_confirmed: true };
      return line;
    })
    .map((li) => ({
      ...li,
      depends_on: (li.depends_on ?? []).filter((d) => !removed.has(d)),
    }));

  const taken = new Set(next.map((l) => l.id));
  for (const a of changes.added) {
    const id = a.id && !taken.has(a.id) ? a.id : newId();
    taken.add(id);
    const line = withPricing(
      {
        id,
        title: a.title,
        module: a.module,
        category_id: null,
        catalog_id: null,
        base_hours: a.base_hours,
        tier: a.tier,
        quantity: a.quantity,
        hours: computeLineHours(a.base_hours, a.tier, a.quantity),
        depends_on: [],
        responsible: a.responsible,
        level: a.level,
        hours_confirmed: (() => {
          const d = disciplineOfRole(a.responsible);
          return d ? confirm.has(d) : false;
        })(),
      } satisfies ProposalLineItem,
      platform,
      rates,
    );
    next.push(line);
  }
  return next;
}

// ---------------------------------------------------------------- input

/** Clean one line from untrusted input (a reviewer's save, a CSV row). */
export function cleanReviewLine(raw: Partial<ReviewLine>): ReviewLine | string {
  const title = String(raw.title ?? "").trim().slice(0, 300);
  if (!title) return "A task has no name.";
  const responsible = String(raw.responsible ?? "IT");
  if (!(RESPONSIBLE_ROLES as readonly string[]).includes(responsible)) {
    return `"${title}": unknown role "${responsible}" (use ${RESPONSIBLE_ROLES.join(", ")}).`;
  }
  const level = Number(raw.level) === 2 ? 2 : Number(raw.level) === 1 || raw.level == null ? 1 : NaN;
  if (Number.isNaN(level)) return `"${title}": level must be 1 or 2.`;
  const tier = String(raw.tier ?? "basic").toLowerCase() as ProposalTier;
  if (!TIERS.includes(tier)) return `"${title}": tier must be Basic, Advanced or Custom.`;
  const quantity = Number(raw.quantity ?? 1);
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 10_000) {
    return `"${title}": quantity must be a number above 0.`;
  }
  const base = Number(raw.base_hours);
  if (!Number.isFinite(base) || base < 0 || base > 2_000) {
    return `"${title}": hours must be a number from 0 to 2000.`;
  }
  const base_hours = round2(base);
  return {
    id: String(raw.id ?? "").trim().slice(0, 80),
    title,
    module: raw.module ? String(raw.module).trim().slice(0, 200) || null : null,
    responsible,
    level: level as 1 | 2,
    tier,
    quantity,
    base_hours,
    hours: computeLineHours(base_hours, tier, quantity),
    catalog: Boolean(raw.catalog),
  };
}

export function cleanReviewLines(raw: unknown): { lines: ReviewLine[]; errors: string[] } {
  if (!Array.isArray(raw)) return { lines: [], errors: ["Expected a list of tasks."] };
  if (raw.length > MAX_LINES) return { lines: [], errors: [`At most ${MAX_LINES} tasks.`] };
  const lines: ReviewLine[] = [];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const r of raw as Partial<ReviewLine>[]) {
    const c = cleanReviewLine(r ?? {});
    if (typeof c === "string") errors.push(c);
    else {
      if (!c.id || seen.has(c.id)) c.id = newId();
      seen.add(c.id);
      lines.push(c);
    }
  }
  return { lines, errors };
}

// ---------------------------------------------------------------- CSV

const HEADERS = [
  "ID",
  "Phase / module",
  "Task",
  "Role",
  "Level",
  "Tier",
  "Quantity",
  "Hours per unit",
  "Total hours",
] as const;

function csvCell(v: string | number | null): string {
  const s = v == null ? "" : String(v);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const TIER_LABEL: Record<ProposalTier, string> = {
  basic: "Basic",
  advanced: "Advanced",
  custom: "Custom",
};

/** The lines as a CSV a spreadsheet opens (BOM so Excel reads UTF-8). */
export function linesToCsv(lines: ReviewLine[]): string {
  const rows = [
    HEADERS.join(","),
    ...lines.map((l) =>
      [
        l.id,
        l.module,
        l.title,
        l.responsible,
        l.level,
        TIER_LABEL[l.tier],
        l.quantity,
        l.base_hours,
        l.hours,
      ]
        .map(csvCell)
        .join(","),
    ),
  ];
  return "﻿" + rows.join("\r\n") + "\r\n";
}

/** RFC 4180 parsing: quoted fields, doubled quotes, newlines inside quotes. */
export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (quoted) {
      if (ch === '"') {
        if (s[i + 1] === '"') {
          cell += '"';
          i++;
        } else quoted = false;
      } else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += ch;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

/**
 * A CSV back into lines. Rows are matched to `before` by ID; a row with no or
 * an unknown ID is a new line; a line missing from the file is removed. If
 * only "Total hours" was edited, hours per unit are worked back from it.
 */
export function csvToLines(
  text: string,
  before: ReviewLine[],
): { lines: ReviewLine[]; errors: string[] } {
  const rows = parseCsv(text);
  if (!rows.length) return { lines: [], errors: ["The file is empty."] };
  const head = rows[0].map((h) => h.trim().toLowerCase());
  const col = (name: string) => head.indexOf(name.toLowerCase());
  const at = {
    id: col("ID"),
    module: col("Phase / module"),
    title: col("Task"),
    role: col("Role"),
    level: col("Level"),
    tier: col("Tier"),
    qty: col("Quantity"),
    per: col("Hours per unit"),
    total: col("Total hours"),
  };
  if (at.title < 0 || (at.per < 0 && at.total < 0)) {
    return {
      lines: [],
      errors: [
        'This doesn\'t look like an estimate CSV: it needs a "Task" column and "Hours per unit" or "Total hours". Download the CSV from the estimate and edit that.',
      ],
    };
  }
  const was = new Map(before.map((l) => [l.id, l]));
  const raw: Partial<ReviewLine>[] = [];
  const errors: string[] = [];
  rows.slice(1).forEach((r, i) => {
    const get = (k: number) => (k >= 0 ? (r[k] ?? "").trim() : "");
    const id = get(at.id);
    const prev = was.get(id);
    const tier = (get(at.tier) || prev?.tier || "basic").toLowerCase() as ProposalTier;
    const quantity = Number(get(at.qty) || prev?.quantity || 1);
    let base = get(at.per) === "" ? NaN : Number(get(at.per));
    const total = get(at.total) === "" ? NaN : Number(get(at.total));
    const mult = (TIER_MULTIPLIERS[tier] ?? 1) * (quantity > 0 ? quantity : 1);
    const perUnchanged = prev && Number.isFinite(base) && base === prev.base_hours;
    if (Number.isFinite(total) && (!Number.isFinite(base) || (perUnchanged && total !== prev.hours))) {
      base = round2(total / mult);
    }
    if (!Number.isFinite(base)) {
      errors.push(`Row ${i + 2}: no hours.`);
      return;
    }
    raw.push({
      id: prev ? id : "",
      title: get(at.title),
      module: get(at.module) || null,
      responsible: get(at.role) || prev?.responsible || "IT",
      level: (Number(get(at.level)) || prev?.level || 1) as 1 | 2,
      tier,
      quantity,
      base_hours: base,
      catalog: prev?.catalog ?? false,
    });
  });
  const cleaned = cleanReviewLines(raw);
  return { lines: cleaned.lines, errors: [...errors, ...cleaned.errors] };
}
