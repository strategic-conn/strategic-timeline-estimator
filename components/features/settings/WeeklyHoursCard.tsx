"use client";

import { MemberWeeklyHoursInput } from "@/components/features/workload/MemberWeeklyHoursInput";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { tourAnchor } from "@/lib/tours/ids";
import { useAuthStore } from "@/store/auth-store";
import { getEffectiveWeeklyHours, useWeeklyCapacityStore } from "@/store/weekly-capacity-store";

/**
 * Your own weekly hours (`weekly_capacity`, self-writable since 0002). Used to
 * live only on Workload's Team view, which members can't open — so a member
 * had no way to say they work 20 hours a week. Settings → Profile + profile setup.
 */
export function WeeklyHoursCard() {
  const selfId = useAuthStore((s) => s.user.authId ?? String(s.user.id));
  const name = useAuthStore((s) => s.user.name);
  const overrides = useWeeklyCapacityStore((s) => s.overrides);
  const loaded = useWeeklyCapacityStore((s) => s.loaded);
  const role = useAuthStore((s) => s.user.role);
  if (role === "viewer") return null; // never given work

  return (
    <Card {...tourAnchor("settings.hours")}>
      <CardHeader>
        <CardTitle>Your working week</CardTitle>
        <CardDescription>
          The hours you can give to project work in a normal week. Timelines and task
          assignments plan around it. Days off go under Settings → Time off.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex items-center gap-3 text-sm">
        {loaded ? (
          <MemberWeeklyHoursInput
            memberId={selfId}
            committedHours={getEffectiveWeeklyHours(overrides, selfId)}
            label={name || "you"}
          />
        ) : (
          <Skeleton className="h-8 w-16" />
        )}
        <span className="text-muted-foreground">hours a week</span>
      </CardContent>
    </Card>
  );
}
