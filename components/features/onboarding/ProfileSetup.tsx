"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check } from "lucide-react";
import { toast } from "sonner";

import { WorkspacePageHeader } from "@/components/layouts/workspace-page-header";
import { EmailNotificationsCard } from "@/components/features/settings/EmailNotificationsCard";
import { ProfileForm } from "@/components/features/settings/ProfileForm";
import { TwoFactorCard } from "@/components/features/settings/TwoFactorCard";
import { WeeklyHoursCard } from "@/components/features/settings/WeeklyHoursCard";
import { MemberSkillsEditor } from "@/components/features/skills/MemberSkillsEditor";
import { useTourUserId } from "@/components/features/tour/use-tours";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { notifyUsers } from "@/lib/activity/workspace-push";
import { SKILL_GROUPS, type SkillGroup } from "@/lib/constants/skills";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { PROFILE_SETUP_ID } from "@/lib/tours/checklist";
import { cn } from "@/lib/utils";
import { useAuthStore } from "@/store/auth-store";
import { useMemberSkills } from "@/store/member-skills-store";
import { useTeamStore } from "@/store/team-store";
import { useTourStore } from "@/store/tour-store";
import { useWeeklyCapacityStore } from "@/store/weekly-capacity-store";

/**
 * /setup — the first thing a newcomer is asked to do (TourHost offers it
 * before the welcome tour). Every step is the same card Settings uses, so
 * there is one place each thing is saved; this page only puts them in order.
 * Viewers are never given work, so they skip skills and hours.
 */
export function ProfileSetup() {
  const router = useRouter();
  const userId = useTourUserId();
  const selfId = useAuthStore((s) => s.user.authId ?? String(s.user.id));
  const name = useAuthStore((s) => s.user.name);
  const role = useAuthStore((s) => s.user.role);
  const record = useTourStore((s) => s.record);
  const deferSetup = useTourStore((s) => s.deferSetup);
  const members = useTeamStore((s) => s.members);
  const skills = useMemberSkills(selfId);
  const doesWork = role !== "viewer";

  const [groups, setGroups] = React.useState<SkillGroup[]>([]);
  const suggestFirst = React.useMemo(
    () => groups.flatMap((g) => SKILL_GROUPS[g].skills),
    [groups],
  );

  const finish = () => {
    if (doesWork) {
      // Saving the hours the card shows (40 untouched) is what tells the
      // planner and the checklist they were actually set.
      const cap = useWeeklyCapacityStore.getState();
      if (!(selfId in cap.overrides)) cap.setWeeklyHours(selfId, cap.getWeeklyHours(selfId));
      // Work keys decide who can be given which task, and only an admin sets
      // them — so the admins hear the moment someone is ready for them.
      const admins = members
        .filter((m) => m.role === "admin" && !m.deactivated_at && String(m.id) !== selfId)
        .map((m) => String(m.id));
      if (isSupabaseConfigured && admins.length) {
        const what = skills.length
          ? `${skills.length} skill${skills.length === 1 ? "" : "s"}`
          : "no skills yet";
        notifyUsers(
          admins,
          `${name || "A new teammate"} finished setting up their profile (${what}). Set their work keys so they can be given tasks.`,
          "/team",
        );
      }
    }
    record(userId, PROFILE_SETUP_ID, 1, "completed");
    toast.success("You're all set", { description: "You can change any of this later in Settings." });
    router.push("/dashboard");
  };

  const later = () => {
    deferSetup();
    router.push("/dashboard");
  };

  let n = 0;
  const step = (title: string) => (
    <p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted-foreground">
      Step {++n} · {title}
    </p>
  );

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <WorkspacePageHeader
        eyebrow="Welcome"
        title="Set up your profile"
        description="About two minutes. It helps coordinators give you the right work. You can change any of it later in Settings."
      />

      <section>
        {step("Your photo and name")}
        <ProfileForm />
      </section>

      {doesWork ? (
        <>
          <section>
            {step("What do you do?")}
            <Card>
              <CardHeader>
                <CardTitle>Pick everything that fits</CardTitle>
                <CardDescription>
                  This puts the right tools first in the next step. Your admin sets what work you
                  can be assigned.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-2">
                {(Object.keys(SKILL_GROUPS) as SkillGroup[]).map((g) => {
                  const on = groups.includes(g);
                  return (
                    <button
                      key={g}
                      type="button"
                      aria-pressed={on}
                      onClick={() =>
                        setGroups((cur) => (on ? cur.filter((x) => x !== g) : [...cur, g]))
                      }
                      className={cn(
                        "inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                        on
                          ? "border-primary bg-primary/10 font-medium text-foreground"
                          : "text-muted-foreground hover:bg-muted",
                      )}
                    >
                      {on ? <Check className="size-3.5" aria-hidden /> : null}
                      {SKILL_GROUPS[g].label}
                    </button>
                  );
                })}
              </CardContent>
            </Card>
          </section>

          <section>
            {step("Your skills")}
            <Card>
              <CardHeader>
                <CardTitle>What you work with</CardTitle>
                <CardDescription>
                  Add the tools and platforms you use and rate your confidence from 1 to 5 stars.
                  Timelines use it to pick who does each task.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <MemberSkillsEditor profileId={selfId} editable suggestFirst={suggestFirst} />
              </CardContent>
            </Card>
          </section>

          <section>
            {step("Your working week")}
            <WeeklyHoursCard />
          </section>
        </>
      ) : null}

      {isSupabaseConfigured ? (
        <>
          <section>
            {step("Emails")}
            <EmailNotificationsCard />
          </section>
          <section>
            {step("Two-factor sign-in (recommended)")}
            <TwoFactorCard />
          </section>
        </>
      ) : null}

      <div className="flex flex-col-reverse gap-2 border-t pt-6 sm:flex-row sm:justify-end">
        <Button type="button" variant="ghost" onClick={later}>
          I&apos;ll finish later
        </Button>
        <Button type="button" onClick={finish}>
          Finish setup
        </Button>
      </div>
    </div>
  );
}
