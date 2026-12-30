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
  /** The sentence for one exact answer, written on resume for an older reading. */
  said?: { answer: string; statement: string };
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
  if (q.said?.statement.trim() && same(q.said.answer, answer)) return q.said.statement.trim();
  const list = (q.statements ?? []).map((s) => s.trim());
  const options = q.kind === "yes_no" ? ["Yes", "No"] : (q.options ?? []);
  // The conversation adds a plain "No" to a choice without one; its sentence follows the options'.
  const i = same(answer, "No") && !options.some((o) => same(o, "No")) ? options.length : options.findIndex((o) => same(o, answer));
  const exact = i >= 0 ? list[i] : "";
  const s = exact && !exact.match(SLOT) ? exact : list.find((x) => x.match(SLOT))?.replace(SLOT, () => answer.trim().replace(/[.\s]+$/, ""));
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

/** Questions of an older saved reading that still need their wording. */
export const unworded = <Q extends StatedQuestion>(questions: Q[]): Q[] =>
  questions.filter((q) => !q.said && !(q.statements ?? []).some((s) => s.trim()));

/** Her wording from `/api/esther/statements`, put onto the questions it was asked for. */
export function withWording<Q extends StatedQuestion>(
  questions: Q[],
  asked: { id: string; question: string; answer: string }[],
  worded: { id: string; said: string; statements: string[] }[],
): Q[] {
  return questions.map((q) => {
    const w = worded.find((x) => x.id === q.id);
    const a = asked.find((x) => x.id === q.id && x.question === q.question);
    if (!w || !a) return q;
    const said = a.answer.trim() && w.said.trim() ? { answer: a.answer.trim(), statement: w.said.trim() } : undefined;
    return { ...q, statements: w.statements, ...(said ? { said } : {}) };
  });
}
