"use client";

import * as React from "react";

import { useTeamCalendar } from "@/hooks/useTeamCalendar";
import { floorOf, outlookOf, rushBefore, type Outlook, type RoughFigure } from "@/lib/estimator/feasibility";
import { DEFAULT_PLATFORM } from "@/lib/proposal-catalog";
import { useAvailabilityStore } from "@/store/availability-store";
import { useHourlyRatesStore } from "@/store/hourly-rates-store";
import { forecastFinish } from "@/store/proposal-estimator-store";
import { useTasksDataStore } from "@/store/tasks-store";
import { useTeamStore } from "@/store/team-store";
import { useWorkspaceSettingsStore } from "@/store/workspace-settings-store";
import type { ProposalPlatform, ScheduleStrategy } from "@/types/proposal.types";

/** What the people plan reads; null until the team has loaded (no verdict on an empty roster). */
function usePlanInputs() {
  const loaded = useTeamStore((s) => s.loaded);
  const members = useTeamStore((s) => s.members);
  const tasks = useTasksDataStore((s) => s.tasks);
  const leave = useAvailabilityStore((s) => s.entries);
  const sprintWeeks = useWorkspaceSettingsStore((s) => s.sprintWeeks);
  const rates = useHourlyRatesStore((s) => s.rates);
  return { loaded, rates, members, tasks, leave, sprintWeeks };
}

/** The earliest launch and lowest price any job could have. Free: no document, no tokens. */
export function useFloor(enabled = true): RoughFigure | null {
  const { loaded, rates, members, tasks, leave, sprintWeeks } = usePlanInputs();
  return React.useMemo(
    () => (loaded && enabled ? floorOf({ platform: DEFAULT_PLATFORM, rates, strategy: "quick" }, forecastFinish) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- what the forecast reads
    [loaded, enabled, rates, members, tasks, leave, sprintWeeks],
  );
}

/** A deadline before this day is a rush job. Null until the team has loaded. */
export function useRushBefore(): string | null {
  const loaded = useTeamStore((s) => s.loaded);
  const calendar = useTeamCalendar();
  return React.useMemo(() => (loaded ? rushBefore(new Date(), calendar) : null), [loaded, calendar]);
}

/** The rough estimate from Esther's reading, before she asks or drafts anything. */
export function useOutlook(
  i: {
    roughHours: number | null;
    platform: ProposalPlatform;
    strategy: ScheduleStrategy;
    start: string | null;
    reviewDays: number | null;
  } | null,
): Outlook | null {
  const { loaded, rates, members, tasks, leave, sprintWeeks } = usePlanInputs();
  return React.useMemo(
    () =>
      loaded && i
        ? outlookOf(
            i.roughHours,
            { platform: i.platform, rates, strategy: i.strategy, start: i.start, reviewDays: i.reviewDays },
            forecastFinish,
          )
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- what the forecast reads
    [loaded, i?.roughHours, i?.platform, i?.strategy, i?.start, i?.reviewDays, rates, members, tasks, leave, sprintWeeks],
  );
}
