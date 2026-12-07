import type { Metadata } from "next";

import { ProfileSetup } from "@/components/features/onboarding/ProfileSetup";

export const metadata: Metadata = {
  title: "Set up your profile",
  description: "Photo, skills, working hours and notifications.",
};

export default function SetupPage() {
  return <ProfileSetup />;
}
