"use client";

import * as React from "react";

import { createClient } from "@/lib/supabase/client";
import { isSupabaseConfigured } from "@/lib/supabase/config";

/**
 * Does the signed-in person have a verified authenticator app? `null` until
 * read (and always in demo mode, which has no auth server). Feeds the
 * Getting started item and the periodic set-up reminder.
 */
export function useHasTwoFactor(): boolean | null {
  const [has, setHas] = React.useState<boolean | null>(null);
  React.useEffect(() => {
    if (!isSupabaseConfigured) return;
    let on = true;
    const auth = createClient().auth;
    const read = () =>
      void auth.mfa.listFactors().then(({ data, error }) => {
        if (on && !error) setHas(data.totp.some((f) => f.status === "verified"));
      });
    read();
    // Re-read when a code is verified: this hook mounts once (dashboard
    // layout), and someone who sets up 2FA in /setup or Settings afterwards
    // was still "without" it, so the reminder toast nagged them anyway.
    const { data: sub } = auth.onAuthStateChange((event) => {
      if (event === "MFA_CHALLENGE_VERIFIED" || event === "SIGNED_IN") read();
    });
    return () => {
      on = false;
      sub.subscription.unsubscribe();
    };
  }, []);
  return has;
}
