import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { goAnalysis, type GoAnalysis, type TracedQuestion } from './analysis.js';

/**
 * What a student's screen notes while they answer a test, sent with their
 * answers. Every test sends the same shape, so every test is read the same
 * way. It is the screen's own account - useful for the student and their
 * admins, never a ground for marking: the score comes from the answers alone.
 */

const SIX_HOURS = 6 * 60 * 60 * 1000;
const ms = z.number().int().min(0).max(SIX_HOURS);
const count = z.number().int().min(0).max(10_000);

/**
 * What proctoring noted, on a proctored test. Leaving the tab is `away`
 * above; this adds the rest: leaving the window for another app with the tab
 * still showing, leaving full screen, and pasting into an answer. Each, with
 * when it happened, in `events` (ms from the start).
 */
export const PROCTOR_EVENTS = ['TAB_HIDDEN', 'WINDOW_LEFT', 'FULLSCREEN_EXIT', 'PASTE', 'COPY'] as const;
export const proctorSchema = z.object({
  /** Whether the test was sat in full screen at all (some phones cannot). */
  fullscreen: z.boolean().default(false),
  fullscreenExits: count.default(0),
  windowLeaves: count.default(0),
  pastes: count.default(0),
  copies: count.default(0),
  events: z.array(z.object({ kind: z.enum(PROCTOR_EVENTS), at: ms })).max(300).default([]),
});
export type Proctor = z.infer<typeof proctorSchema>;

/** Above this many times out of the test - tab, window or full screen together - a go is marked for review. */
export const REVIEW_AFTER_LEAVES = 3;
/** Answers arriving later than this past the limit are marked as late; below it is the network. */
export const GRACE_SEC = 30;

/** Proctoring, read: the counts, and whether the go wants a second look. */
export function proctorSummary(row: { proctor: unknown; awayCount: number; overtimeSec: number }) {
  const p = proctorSchema.safeParse(row.proctor ?? null);
  if (!p.success) return null;
  const { fullscreen, fullscreenExits, windowLeaves, pastes, copies } = p.data;
  const leaves = row.awayCount + windowLeaves + fullscreenExits;
  const reasons: string[] = [];
  if (leaves >= REVIEW_AFTER_LEAVES) reasons.push(`Left the test ${leaves} times`);
  if (pastes > 0) reasons.push(`Pasted into an answer ${pastes === 1 ? 'once' : `${pastes} times`}`);
  if (row.overtimeSec > 0) reasons.push(`Answers arrived ${Math.ceil(row.overtimeSec / 60)} min after time ran out`);
  if (!fullscreen) reasons.push('Not sat in full screen');
  return {
    tabSwitches: row.awayCount,
    windowLeaves,
    fullscreen,
    fullscreenExits,
    pastes,
    copies,
    overtimeSec: row.overtimeSec,
    review: reasons.some((r) => !r.startsWith('Not sat')),
    reasons,
  };
}
export type ProctorSummary = NonNullable<ReturnType<typeof proctorSummary>>;

export const traceSchema = z.object({
  ms,
  away: z.object({ count, ms }).default({ count: 0, ms: 0 }),
  proctor: proctorSchema.optional(),
  endedBy: z.enum(['SUBMIT', 'TIMEOUT']).default('SUBMIT'),
  questions: z
    .record(
      z.string().max(40),
      z.object({
        ms,
        visits: count,
        changes: count,
        skipped: z.boolean().default(false),
        /** The first answer given: an option, or a list for the other kinds. */
        first: z.union([z.number().int().min(-1).max(20), z.array(z.number().int().min(-1).max(20)).max(20)]).nullable().optional(),
      }),
    )
    .refine((r) => Object.keys(r).length <= 200, 'Too many questions.'),
});
export type Trace = z.infer<typeof traceSchema>;

/** Read a trace sent beside answers; anything unreadable is left out rather than failing the submit. */
export function readTrace(raw: unknown): Trace | undefined {
  const parsed = traceSchema.safeParse(raw);
  return parsed.success ? parsed.data : undefined;
}

export type TraceKind = 'STARTING' | 'MOCK' | 'LEARN' | 'SIMULATION';

export interface MarkedQuestion {
  id: string;
  section: string;
  kind: string;
  answered: boolean;
  /** Null for a written answer. */
  right: boolean | null;
  /** For a pick-one question: whether a given answer would be right. */
  judge?: (given: number) => boolean;
}

/** The questions of one go, joined with what the screen noted about each. */
export function traced(questions: MarkedQuestion[], trace: Trace): TracedQuestion[] {
  return questions.map((q, i) => {
    const t = trace.questions[q.id];
    const changes = t?.changes ?? 0;
    let firstRight: boolean | null = q.right;
    if (changes > 0 && q.judge && typeof t?.first === 'number') firstRight = q.judge(t.first);
    return {
      id: q.id,
      n: i + 1,
      section: q.section,
      kind: q.kind,
      ms: t?.ms ?? 0,
      visits: t?.visits ?? 0,
      changes,
      skipped: t?.skipped ?? false,
      answered: q.answered,
      right: q.right,
      firstRight,
    };
  });
}

/**
 * Keep the trace of one go, beside its result. A go without one - sent by a
 * screen from before this was noted - keeps nothing. Keeping it never stops
 * the go's result being saved.
 */
export async function keepTrace(input: {
  kind: TraceKind;
  candidateId: string;
  testId: string;
  attemptId: string;
  trace: Trace | undefined;
  questions: MarkedQuestion[];
  score: number;
  total: number;
  /** Seconds past the limit by the server's clock; 0 when on time or untimed. */
  overtimeSec?: number;
  /** Whether the test was proctored: the proctoring notes are kept only then. */
  proctored?: boolean;
}): Promise<GoAnalysis | null> {
  if (!input.trace) return null;
  const questions = traced(input.questions, input.trace);
  const data = {
    candidateId: input.candidateId,
    kind: input.kind,
    testId: input.testId,
    attemptId: input.attemptId,
    questions: questions as unknown as Prisma.InputJsonValue,
    totalMs: input.trace.ms,
    awayCount: input.trace.away.count,
    awayMs: input.trace.away.ms,
    endedBy: input.trace.endedBy,
    // A proctored test sat on a screen that sent no notes still gets a record, with nothing in it.
    proctor: input.proctored ? ((input.trace.proctor ?? proctorSchema.parse({})) as Prisma.InputJsonValue) : Prisma.DbNull,
    overtimeSec: input.overtimeSec ?? 0,
    score: input.score,
    total: input.total,
  };
  try {
    await prisma.testTrace.upsert({
      where: { kind_attemptId: { kind: input.kind, attemptId: input.attemptId } },
      create: data,
      update: data,
    });
  } catch (err) {
    console.error('[analysis] could not keep a test trace', err);
  }
  return goAnalysis(questions, {
    totalMs: data.totalMs,
    awayCount: data.awayCount,
    awayMs: data.awayMs,
    endedBy: data.endedBy,
    proctor: proctorSummary({ proctor: input.proctored ? data.proctor : null, awayCount: data.awayCount, overtimeSec: data.overtimeSec }),
  });
}

type TraceRow = {
  questions: Prisma.JsonValue;
  totalMs: number;
  awayCount: number;
  awayMs: number;
  endedBy: string;
  proctor?: Prisma.JsonValue;
  overtimeSec?: number;
};

export const questionsOf = (row: { questions: Prisma.JsonValue }) =>
  (Array.isArray(row.questions) ? row.questions : []) as unknown as TracedQuestion[];

export const analysisOf = (row: TraceRow): GoAnalysis =>
  goAnalysis(questionsOf(row), { ...row, proctor: proctorSummary({ proctor: row.proctor ?? null, awayCount: row.awayCount, overtimeSec: row.overtimeSec ?? 0 }) });

/** A kept go's analysis, if its screen sent one. */
export async function analysisFor(kind: TraceKind, attemptId: string): Promise<GoAnalysis | null> {
  const row = await prisma.testTrace.findUnique({ where: { kind_attemptId: { kind, attemptId } } });
  return row ? analysisOf(row) : null;
}
