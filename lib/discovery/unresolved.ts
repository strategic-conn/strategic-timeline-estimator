import {
  DISCOVERY_QUESTIONS,
  SETUP_SECTION,
  isBlank,
  isQuestionRequired,
  isQuestionVisible,
  isSectionSkipped,
  type DiscoveryQuestion,
} from "@/lib/discovery/questions";
import type { DiscoveryProject, UnresolvedAnswer } from "@/types/discovery.types";

/**
 * Revision 3: required answers are never a silent blank. Before Generate line
 * items each blank required question is answered, ASSUMED (a stand-in value,
 * printed on the quote as "to confirm") or SKIPPED (left blank after someone
 * confirms it won't change the hours or dates). Both are logged who + when on
 * `discovery.unresolved`. Pure, so the dialog, Before you send and the tests
 * read the same rules.
 */

/** Required, visible questionnaire questions still blank and not skipped. */
export function missingRequired(p: DiscoveryProject): DiscoveryQuestion[] {
  return DISCOVERY_QUESTIONS.filter(
    (q) =>
      // Setup's own questions (URL, industry type) are asked on Setup.
      q.section !== SETUP_SECTION &&
      !isSectionSkipped(p, q.section) &&
      isQuestionVisible(q, p) &&
      isQuestionRequired(q, p) &&
      isBlank(p[q.id], q.type) &&
      p.unresolved?.[q.id]?.kind !== "skipped",
  );
}

/** The stand-in value as the client would read it ("10", "Stripe"). */
export function assumeLabel(q: DiscoveryQuestion, p: DiscoveryProject): string | null {
  if (!q.assume) return null;
  const v = q.assume(p);
  if (v === "" || v == null) return null;
  const opts = q.optionsFor?.(p) ?? q.options;
  return opts?.find((o) => String(o.value) === String(v))?.label ?? String(v);
}

const mark = (p: DiscoveryProject, id: string, entry: UnresolvedAnswer) => ({
  ...p.unresolved,
  [id]: entry,
});

/** Fill in the stand-in value and log it as assumed. */
export function assumeAnswer(p: DiscoveryProject, q: DiscoveryQuestion, by: string, at: string): DiscoveryProject {
  if (!q.assume) return p;
  return { ...p, [q.id]: q.assume(p), unresolved: mark(p, q.id, { kind: "assumed", by, at }) };
}

/** Leave it blank and log who said it doesn't matter. */
export function skipAnswer(p: DiscoveryProject, q: DiscoveryQuestion, by: string, at: string): DiscoveryProject {
  return { ...p, unresolved: mark(p, q.id, { kind: "skipped", by, at }) };
}

/** A real answer replaces an assumption or a skip. */
export function clearUnresolved(p: DiscoveryProject, id: string): DiscoveryProject {
  if (!p.unresolved?.[id]) return p;
  const rest = { ...p.unresolved };
  delete rest[id];
  return { ...p, unresolved: rest };
}

export type UnresolvedRow = { q: DiscoveryQuestion; entry: UnresolvedAnswer; value: string | null };

/** Every logged assumption / skip still standing, for Before you send. */
export function unresolvedRows(p: DiscoveryProject): UnresolvedRow[] {
  const out: UnresolvedRow[] = [];
  for (const q of DISCOVERY_QUESTIONS) {
    const entry = p.unresolved?.[q.id];
    if (!entry || isSectionSkipped(p, q.section) || !isQuestionVisible(q, p)) continue;
    const opts = q.optionsFor?.(p) ?? q.options;
    const raw = p[q.id];
    const value = entry.kind === "assumed" && raw != null && raw !== ""
      ? opts?.find((o) => String(o.value) === String(raw))?.label ?? String(raw)
      : null;
    out.push({ q, entry, value });
  }
  return out;
}

/** Assumed answers as scope assumptions, grouped under "Still to confirm". */
export function assumedAssumptions(p: DiscoveryProject): string[] {
  return unresolvedRows(p)
    .filter((r) => r.entry.kind === "assumed" && r.value)
    .map((r) => `${r.q.label}: ${r.value} (assumed, not confirmed)`);
}
