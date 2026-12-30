import { NEW_ESTIMATE_ADDONS, DEFAULT_RISK_BUFFER_PCT, formatAmount, quotePricing } from "@/lib/constants/proposal-estimator";
import { format } from "date-fns";

import { addWorkingDays, type TeamCalendar } from "@/lib/discovery/team-calendar";
import { shortDay } from "@/lib/estimator/constraints";
import { currentAddonRates, withPricing } from "@/lib/pricing/line-pricing";
import type { HourlyRate } from "@/lib/pricing/hourly-rates";
import type { ClientQuote, ProposalLineItem, ProposalPlatform, ScheduleStrategy } from "@/types/proposal.types";

/**
 * Can this deadline / budget be met at all? Asked BEFORE Esther spends tokens
 * (decided 2026-12-29: a deadline of "today" ran the whole flow). Two levels:
 *
 *  - the FLOOR (free, no document needed): the smallest job there is, with the
 *    shortest client reviews and no buffer. A date before its launch can never
 *    work, so it's refused outright.
 *  - the ROUGH estimate: `rough_hours` from her reading, as a range. When even
 *    the low end misses, she stops before her questions; the coordinator
 *    changes the limit or knowingly continues.
 *
 * Both are what-if quotes run through the app's own pricing and people plan, so
 * the figures use the live rates, roster, booked work, leave and holidays.
 * Pure: `e2e/feasibility.spec.ts`.
 */

/** The smallest job there is. Kept tiny on purpose: below its floor there is no way to continue. */
export const FLOOR_HOURS = 1;
/** Her figure comes from one reading, before any question: say so with a range. */
const LOW = 0.7;
const HIGH = 1.3;

export interface RoughFigure {
  hours: number;
  price: number;
  /** yyyy-MM-dd, or null when there is no plan. */
  launch: string | null;
}

export interface Outlook {
  floor: RoughFigure;
  /** Null when there is no rough figure (a reading saved before 2026-12-29). */
  low: RoughFigure | null;
  high: RoughFigure | null;
}

export interface WhatIfInput {
  platform: ProposalPlatform;
  rates: HourlyRate[];
  strategy: ScheduleStrategy;
  start?: string | null;
  reviewDays?: number | null;
}

/**
 * A quote of about this many hours: mostly development in day-sized tasks that
 * people can share, plus testing and project management. No design phase, so
 * the date errs early and a "can't be done" is never overstated.
 */
export function whatIfQuote(hours: number, i: WhatIfInput, bufferPct = DEFAULT_RISK_BUFFER_PCT): ClientQuote {
  const line = (id: string, title: string, h: number, responsible: string): ProposalLineItem =>
    withPricing(
      { id, title, base_hours: h, hours: h, tier: "basic", quantity: 1, module: null, category_id: null, catalog_id: null, responsible, level: 1 } as ProposalLineItem,
      i.platform,
      i.rates,
    );
  const small = hours < 10;
  const qa = small ? 0 : Math.round(hours * 0.15);
  const pm = small ? 0 : Math.round(hours * 0.1);
  const build = hours - qa - pm;
  const n = Math.min(40, Math.max(1, Math.round(build / 6)));
  const lines = Array.from({ length: n }, (_, k) => line(`b${k}`, `Build ${k + 1}`, build / n, "IT"));
  if (qa) lines.push(line("qa", "Testing", qa, "QA Tester"));
  if (pm) lines.push(line("pm", "Project management", pm, "Project Manager"));
  const now = new Date().toISOString();
  return {
    id: "what-if",
    title: "What if",
    platform: i.platform,
    status: "draft",
    line_items: lines,
    addons: { ...NEW_ESTIMATE_ADDONS, rates: currentAddonRates(i.rates) },
    requirements_unclear: false,
    risk_buffer_pct: bufferPct,
    discovery: null,
    schedule_plan: {
      strategy: i.strategy,
      ...(i.start ? { start_date: i.start } : {}),
      ...(i.reviewDays ? { review_days: i.reviewDays } : {}),
    },
    created_at: now,
    updated_at: now,
  } as ClientQuote;
}

type Forecast = (quote: ClientQuote) => string | null;

const figure = (hours: number, quote: ClientQuote, forecast: Forecast): RoughFigure => ({
  hours,
  price: quotePricing(quote).grandAmount,
  launch: forecast(quote),
});

export function floorOf(i: WhatIfInput, forecast: Forecast): RoughFigure {
  return figure(FLOOR_HOURS, whatIfQuote(FLOOR_HOURS, { ...i, strategy: "quick", reviewDays: 1 }, 0), forecast);
}

/** To the nearest 5 hours; small jobs to the hour. */
const tidy = (n: number) => (n < 10 ? Math.max(FLOOR_HOURS, Math.round(n)) : Math.round(n / 5) * 5);

export function outlookOf(roughHours: number | null | undefined, i: WhatIfInput, forecast: Forecast): Outlook {
  const floor = floorOf(i, forecast);
  const h = typeof roughHours === "number" && Number.isFinite(roughHours) ? Math.min(5000, roughHours) : 0;
  if (h <= 0) return { floor, low: null, high: null };
  const at = (x: number) => {
    const f = figure(x, whatIfQuote(x, i), forecast);
    // A rough price reads as one: to the nearest $100.
    return { ...f, price: f.price < 1000 ? f.price : Math.round(f.price / 100) * 100 };
  };
  return { floor, low: at(tidy(h * LOW)), high: at(tidy(h * HIGH)) };
}

/** impossible = below the floor · misses = even the low end · tight = only the high end · ok. */
export type Fit = "impossible" | "misses" | "tight" | "ok";

export interface Feasibility {
  /** Null = no limit to check (or no figure to check it with). */
  time: Fit | null;
  cost: Fit | null;
  /** One plain sentence per limit that isn't ok. */
  messages: string[];
  /** Esther stops here unless the coordinator changes something. */
  blocks: boolean;
  /** No "continue anyway" for these. */
  impossible: boolean;
}

function fit<T extends string | number>(limit: T, floor: T | null, low: T | null, high: T | null): Fit | null {
  if (floor != null && limit < floor) return "impossible";
  if (low != null && limit < low) return "misses";
  if (high != null && limit < high) return "tight";
  return floor == null && low == null ? null : "ok";
}

export function checkFeasibility(o: Outlook, limits: { deadline?: string | null; budget?: number | null }): Feasibility {
  const { deadline, budget } = limits;
  const time = deadline ? fit(deadline, o.floor.launch, o.low?.launch ?? null, o.high?.launch ?? null) : null;
  const cost = budget && budget > 0 ? fit(budget, o.floor.price, o.low?.price ?? null, o.high?.price ?? null) : null;
  const messages: string[] = [];
  if (time === "impossible") messages.push(tooSoonText(deadline!, o.floor.launch!));
  if (time === "misses")
    messages.push(`It can't be live by ${shortDay(deadline!)}. Even at the low end, it launches around ${shortDay(o.low!.launch!)}.`);
  if (time === "tight")
    messages.push(`${shortDay(deadline!)} is tight. At the high end, it launches around ${shortDay(o.high!.launch!)}.`);
  if (cost === "impossible") messages.push(tooLowText(budget!, o.floor.price));
  if (cost === "misses")
    messages.push(`It doesn't fit the ${formatAmount(budget!)} budget. Even at the low end, it costs around ${formatAmount(o.low!.price)}.`);
  if (cost === "tight")
    messages.push(`The ${formatAmount(budget!)} budget is tight. At the high end, it costs around ${formatAmount(o.high!.price)}.`);
  const impossible = time === "impossible" || cost === "impossible";
  return { time, cost, messages, impossible, blocks: impossible || time === "misses" || cost === "misses" };
}

export const tooSoonText = (deadline: string, earliest: string) =>
  `Even the smallest job can't be live by ${shortDay(deadline)}. With building, testing and the client's reviews, the earliest possible launch is ${shortDay(earliest)}.`;

/**
 * A rush job (decided 2026-12-31): above the floor, but sooner than this many
 * working days. 7 is what an 8-hour job takes with the default 3-day client
 * reviews. A warning to tick past, never a block — small jobs with a quick
 * client really do go live in 2-3 days.
 */
export const RUSH_WORKING_DAYS = 7;

/** The first deadline that isn't a rush: weekends, holidays and booked leave don't count. */
export const rushBefore = (today: Date, cal?: TeamCalendar | null): string =>
  format(addWorkingDays(today, RUSH_WORKING_DAYS, cal), "yyyy-MM-dd");

export const isRush = (deadline: string | null | undefined, before: string | null | undefined): boolean =>
  Boolean(before) && /^20\d{2}-\d{2}-\d{2}$/.test(deadline ?? "") && deadline! < before!;

export const rushText = (deadline: string) =>
  `${shortDay(deadline)} is less than ${RUSH_WORKING_DAYS} working days away. Even an 8-hour job usually takes that long with normal client reviews.`;

export const tooLowText = (budget: number, least: number) =>
  `${formatAmount(budget)} doesn't cover even the smallest job (${formatAmount(least)}).`;
