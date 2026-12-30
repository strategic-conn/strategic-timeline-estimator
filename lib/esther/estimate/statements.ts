/**
 * The coordinator's answers to Esther's questions, as scope statements ("The
 * calculator shows results only, with no checkout.") rather than question +
 * answer. Esther writes the wording while she reads (`questions[].statements`):
 * one sentence per option, then one with "{answer}" for anything else. Shown on
 * the risk review and added to the quote's assumptions. Pure:
 * `e2e/pre-run-review.spec.ts`.
 */
export interface StatedQuestion {
  id: string;
  question: string;
  suggested: string;
  kind?: string;
  options?: string[];
  statements?: string[];
}

const SLOT = /\{answer\}/gi;
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** "Not sure — assume X" is stored as "X (assumed, not confirmed)". */
export function splitAssumed(answer: string): { answer: string; assumed: boolean } {
  const bare = answer.trim().replace(/\s*\(assumed, not confirmed\)$/, "");
  return { answer: bare, assumed: bare !== answer.trim() };
}

/** Esther's sentence for this answer, or null when she wrote none (older readings). */
export function writtenStatement(q: StatedQuestion, answer: string): string | null {
  const list = (q.statements ?? []).map((s) => s.trim());
  const options = q.kind === "yes_no" ? ["Yes", "No"] : (q.options ?? []);
  const i = options.findIndex((o) => same(o, answer));
  const exact = i >= 0 ? list[i] : "";
  const s = exact && !exact.match(SLOT) ? exact : list.find((x) => x.match(SLOT))?.replace(SLOT, () => answer.trim());
  return s ? s[0].toUpperCase() + s.slice(1) : null;
}

/** For the review: never the question, unless the answer means nothing without it ("No", "20"). */
export function statementFor(q: StatedQuestion, answer: string): string {
  const written = writtenStatement(q, answer);
  if (written) return written;
  return /^(yes|no|[\d.,\s]+)$/i.test(answer.trim()) ? `${q.question} ${answer.trim()}` : answer.trim();
}

/** The quote's assumptions from her questions: only those she worded; unsure ones marked to confirm. */
export function quoteStatements(
  questions: StatedQuestion[],
  extra: Record<string, string>,
  skipped: readonly string[] = [],
): string[] {
  return questions.flatMap((q) => {
    const given = extra[q.id]?.trim() ?? "";
    if (!given && (skipped.includes(q.id) || !q.suggested.trim())) return [];
    const { answer, assumed } = given ? splitAssumed(given) : { answer: q.suggested, assumed: true };
    const s = writtenStatement(q, answer);
    return s ? [assumed ? `${s.replace(/\.$/, "")} (to confirm)` : s] : [];
  });
}
