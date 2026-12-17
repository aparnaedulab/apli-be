/**
 * Marking a test - the starting test and mock tests alike.
 *
 * Pure, so the arithmetic is tested without a database, and so the result a
 * student sees and the one the platform team sees cannot disagree.
 *
 * A section is whatever the test's author called it - "Quantitative", "SEO",
 * "Accounting" - so a test can be written for any field.
 *
 * A question is one of the kinds a simulation's quick check has - pick one,
 * pick several, sort into groups, put in order - and counts only when it is
 * wholly right, the same rule as there.
 */

import { shownOrder } from '../companyApp/pages.js';

/**
 * The names the first tests used, before sections were free text. Results
 * kept from then still carry these keys; they are shown by their names.
 */
const LEGACY: Record<string, string> = {
  QUANT: 'Quantitative',
  REASONING: 'Logical reasoning',
  VERBAL: 'Verbal ability',
  TECHNICAL: 'Technical',
};

export const sectionName = (key: string) => LEGACY[key] ?? key;

export const QUESTION_KINDS = ['one', 'many', 'sort', 'order'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];

/** A student's answer: the option picked, or for the other kinds a list (see `solutionOf`). */
export type Given = number | number[];

export interface MarkableQuestion {
  id: string;
  section: string;
  answerIndex: number;
  /** Left out - as for a Learn check - it is a pick-one question. */
  kind?: string;
  options?: unknown;
  answer?: unknown;
}

export const kindOf = (q: { kind?: string }): QuestionKind =>
  (QUESTION_KINDS as readonly string[]).includes(q.kind ?? '') ? (q.kind as QuestionKind) : 'one';

const ints = (v: unknown): number[] => (Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)) : []);
const count = (v: unknown) => (Array.isArray(v) ? v.length : 0);

/**
 * The right answer, in the same terms as a student's: for pick one, the
 * option; pick several, the options, in order; sort, each item's group; put
 * in order, the items' shown positions taken in the right order.
 */
export function solutionOf(q: MarkableQuestion): Given {
  const kind = kindOf(q);
  if (kind === 'one') return q.answerIndex;
  if (kind === 'many') return [...ints(q.answer)].sort((a, b) => a - b);
  if (kind === 'sort') return ints(q.answer);
  const n = count(q.options);
  const shown = shownOrder(q.id, n);
  return Array.from({ length: n }, (_, right) => shown.indexOf(right));
}

/** What a student sent for one question, if it is an answer at all. */
export function readGiven(q: MarkableQuestion, raw: unknown): Given | undefined {
  if (kindOf(q) === 'one') return typeof raw === 'number' && Number.isInteger(raw) ? raw : undefined;
  const list = Array.isArray(raw) ? raw : null;
  if (!list || list.length === 0 || !list.every((x) => Number.isInteger(x))) return undefined;
  // A sort with nothing placed is not an answer.
  if (kindOf(q) === 'sort' && list.every((x) => x < 0)) return undefined;
  return list as number[];
}

export function isRight(q: MarkableQuestion, given: Given | undefined): boolean {
  if (given === undefined) return false;
  const want = solutionOf(q);
  if (typeof want === 'number') return given === want;
  if (!Array.isArray(given) || given.length !== want.length) return false;
  if (kindOf(q) === 'many') {
    const g = [...given].sort((a, b) => a - b);
    return g.every((v, i) => v === want[i]);
  }
  return given.every((v, i) => v === want[i]);
}

export type SectionTally = Record<string, { correct: number; total: number }>;

export interface Marked {
  score: number;
  total: number;
  /** In the order the sections first appear in the test. */
  sections: SectionTally;
  /** Only the answers that belong to this test, so nothing else is stored. */
  answers: Record<string, Given>;
}

/**
 * One mark per right answer. An unanswered question counts against the
 * total, the same as a wrong one: the test measures what a student can do in
 * the time, and leaving one blank is part of that.
 */
export function markAttempt(questions: MarkableQuestion[], given: Record<string, unknown>): Marked {
  const sections: SectionTally = {};
  const answers: Record<string, Given> = {};
  let score = 0;

  for (const q of questions) {
    const tally = (sections[q.section] ??= { correct: 0, total: 0 });
    tally.total += 1;
    const chosen = readGiven(q, given[q.id]);
    if (chosen === undefined) continue;
    answers[q.id] = chosen;
    if (isRight(q, chosen)) {
      tally.correct += 1;
      score += 1;
    }
  }

  return { score, total: questions.length, sections, answers };
}

/** A whole-number percentage, or null when there is nothing to divide by. */
export function percent(correct: number, total: number): number | null {
  return total > 0 ? Math.round((100 * correct) / total) : null;
}

/** The section with the lowest share right - where a student should start practising. */
export function weakestSection(sections: SectionTally): string | null {
  let worst: string | null = null;
  let worstShare = Infinity;
  for (const [name, t] of Object.entries(sections)) {
    if (t.total === 0) continue;
    const share = t.correct / t.total;
    if (share < worstShare) {
      worst = name;
      worstShare = share;
    }
  }
  return worst === null ? null : sectionName(worst);
}

/** Sections in the order they first appear, each with how many questions it has. */
export function sectionCounts(questions: { section: string }[]) {
  const counts = new Map<string, number>();
  for (const q of questions) counts.set(q.section, (counts.get(q.section) ?? 0) + 1);
  return [...counts].map(([section, count]) => ({ section: sectionName(section), count }));
}
