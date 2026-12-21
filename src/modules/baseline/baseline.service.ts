import { schedulesForCandidate } from '../mis/mis.service.js';
import { z } from 'zod';
import { Prisma, type BaselineAttempt, type BaselineKind, type BaselineQuestion, type BaselineTest } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { activeInterests } from '../students/lists.js';
import { shownOrder } from '../companyApp/pages.js';
import { GRACE_SEC, analysisFor, keepTrace, questionsOf, readTrace, type MarkedQuestion, type Trace, type TraceKind } from '../analysis/trace.js';
import {
  isRight,
  kindOf,
  markAttempt,
  percent,
  QUESTION_KINDS,
  readGiven,
  sectionCounts,
  sectionName,
  solutionOf,
  weakestSection,
  type Given,
  type SectionTally,
} from './baseline.score.js';

/**
 * Tests written by the platform team, in two kinds.
 *
 * The STARTING test is offered once, when a student signs in. It can be
 * skipped - skipping is kept, so they are not asked at every sign-in - and
 * taken later from the dashboard. Once taken it is not taken again: it
 * measures where somebody started. At most one is live.
 *
 * MOCK tests are practice. Any number can be live, a student can take each
 * as often as they like, and every go is kept so they can see themselves
 * improve. Nothing is reviewed and no certificate is issued: the score and
 * the answers are the whole of it.
 *
 * Both are frozen once a student has begun them, so every result in the
 * platform team's view was marked against the questions that student saw.
 *
 * Mocks live in one of two libraries. The platform's (tenantId null) is
 * seen by every student; an institution's is seen only by its own students.
 * Only admins write them: the platform team, and each institution's admin.
 * Content authors write into the platform's library but cannot publish:
 * they ask, and somebody who can publish decides.
 */

export const GENERAL = 'General';
export const LEVELS = ['Beginner', 'Intermediate', 'Advanced'] as const;

/* --- shared ---------------------------------------------------------------- */

export const orderQuestions = [{ position: 'asc' as const }, { createdAt: 'asc' as const }];

function resultOf(a: Pick<BaselineAttempt, 'score' | 'total' | 'sections' | 'finishedAt' | 'number'>) {
  const sections = (a.sections ?? {}) as SectionTally;
  return {
    number: a.number,
    score: a.score ?? 0,
    total: a.total ?? 0,
    percent: percent(a.score ?? 0, a.total ?? 0),
    sections: Object.entries(sections).map(([key, t]) => ({
      section: sectionName(key),
      correct: t.correct,
      total: t.total,
      percent: percent(t.correct, t.total),
    })),
    weakest: weakestSection(sections),
    finishedAt: a.finishedAt,
  };
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : []);

/**
 * One question as a student is sent it: never the answer. A put-in-order
 * question's items come shuffled - the same shuffle every time, so the
 * answer can be mapped back - and a sort's items come with the groups.
 */
function forStudent(q: Pick<BaselineQuestion, 'id' | 'section' | 'stem' | 'kind' | 'options' | 'groups'>) {
  const kind = kindOf(q);
  const options = strings(q.options);
  return {
    id: q.id,
    section: sectionName(q.section),
    stem: q.stem,
    kind,
    options: kind === 'order' ? shownOrder(q.id, options.length).map((i) => options[i]!) : options,
    groups: kind === 'sort' ? strings(q.groups) : null,
  };
}

/**
 * How late the answers are, in seconds past the time limit, by the server's
 * clock. Within the grace (the network, a slow phone) it is 0. A screen
 * submits by itself when its clock runs out, so a late go means the screen's
 * clock was stopped or the answers were sent some other way: it is marked
 * for review, not refused, so nobody loses a whole test to a bad connection.
 */
export function overtimeOf(startedAt: Date | null, minutes: number, now: Date): number {
  if (!startedAt) return 0;
  const late = Math.round((now.getTime() - startedAt.getTime()) / 1000 - minutes * 60);
  return late > GRACE_SEC ? late : 0;
}

/** The questions as a student sees them while sitting the test: never the answers. */
async function sittingFor(test: BaselineTest, attempt: BaselineAttempt) {
  const questions = await prisma.baselineQuestion.findMany({
    where: { testId: test.id },
    orderBy: orderQuestions,
    select: { id: true, section: true, stem: true, kind: true, options: true, groups: true },
  });
  const startedAt = attempt.startedAt ?? new Date();
  return {
    testId: test.id,
    kind: test.kind,
    title: test.title,
    minutes: test.minutes,
    proctored: test.proctored,
    number: attempt.number,
    startedAt,
    endsAt: new Date(startedAt.getTime() + test.minutes * 60_000),
    questions: questions.map(forStudent),
  };
}

/** A question's right answer and a student's, in words: what the review shows. */
function inWords(q: BaselineQuestion, chosen: Given | undefined) {
  const kind = kindOf(q);
  const options = strings(q.options);
  const list = Array.isArray(chosen) ? chosen : typeof chosen === 'number' ? [chosen] : [];
  if (kind === 'one' || kind === 'many') {
    const right = kind === 'one' ? [q.answerIndex] : (solutionOf(q) as number[]);
    return { answer: right.map((i) => options[i] ?? '?'), given: chosen === undefined ? null : list.map((i) => options[i] ?? '?') };
  }
  if (kind === 'sort') {
    const groups = strings(q.groups);
    const want = solutionOf(q) as number[];
    return {
      answer: options.map((t, i) => `${t} → ${groups[want[i] ?? -1] ?? '?'}`),
      given: chosen === undefined ? null : options.map((t, i) => `${t} → ${groups[list[i] ?? -1] ?? 'not placed'}`),
    };
  }
  // Put in order: a student's answer is shown positions; map them back to the items.
  const shown = shownOrder(q.id, options.length);
  return { answer: options, given: chosen === undefined ? null : list.map((k) => options[shown[k] ?? -1] ?? '?') };
}

/** Every question with its answer, what was chosen, and why - shown once a go is over. */
async function reviewOf(testId: string, answers: Record<string, unknown>) {
  const questions = await prisma.baselineQuestion.findMany({ where: { testId }, orderBy: orderQuestions });
  return questions.map((q) => {
    const chosen = readGiven(q, answers[q.id]);
    const words = inWords(q, chosen);
    return {
      id: q.id,
      section: sectionName(q.section),
      stem: q.stem,
      kind: kindOf(q),
      options: strings(q.options),
      answerIndex: q.answerIndex,
      chosen: chosen ?? null,
      right: isRight(q, chosen),
      answerText: words.answer,
      chosenText: words.given,
      explanation: q.explanation,
    };
  });
}

/**
 * Mark and keep a go. Submitting after the clock is accepted - the screen
 * sends what was answered when time runs out, and a slow network should not
 * cost a student their whole test.
 */
/** Each question of a go, marked, as the analysis reads it. */
export function markedQuestions(questions: BaselineQuestion[], answers: Record<string, unknown>): MarkedQuestion[] {
  return questions.map((q) => {
    const given = readGiven(q, answers[q.id]);
    return {
      id: q.id,
      section: sectionName(q.section),
      kind: kindOf(q),
      answered: given !== undefined,
      right: isRight(q, given),
      judge: kindOf(q) === 'one' ? (x: number) => x === q.answerIndex : undefined,
    };
  });
}

/** Time on each question, beside the review, when the go's screen noted it. */
function withTimes<T extends { id: string }>(review: T[], times: Map<string, number>) {
  return review.map((r) => ({ ...r, ms: times.get(r.id) ?? null }));
}

/** The go before this one - for "since last time". */
async function previousGo(a: Pick<BaselineAttempt, 'testId' | 'candidateId' | 'number'>, kind: TraceKind) {
  const prev = await prisma.baselineAttempt.findFirst({
    where: { testId: a.testId, candidateId: a.candidateId, status: 'COMPLETED', number: { lt: a.number } },
    orderBy: { number: 'desc' },
  });
  if (!prev) return null;
  const trace = await prisma.testTrace.findUnique({ where: { kind_attemptId: { kind, attemptId: prev.id } }, select: { totalMs: true } });
  return { number: prev.number, percent: percent(prev.score ?? 0, prev.total ?? 0), totalMs: trace?.totalMs ?? null };
}

async function finishAttempt(attempt: BaselineAttempt, given: Record<string, unknown>, kind: TraceKind, rawTrace?: unknown) {
  const questions = await prisma.baselineQuestion.findMany({ where: { testId: attempt.testId }, orderBy: orderQuestions });
  const test = await prisma.baselineTest.findUniqueOrThrow({ where: { id: attempt.testId }, select: { minutes: true, proctored: true } });
  // The time limit, by the server's clock from when the go started - not the screen's.
  const overtimeSec = overtimeOf(attempt.startedAt, test.minutes, new Date());
  const marked = markAttempt(questions, given);
  const saved = await prisma.baselineAttempt.update({
    where: { id: attempt.id },
    data: {
      status: 'COMPLETED',
      answers: marked.answers as Prisma.InputJsonValue,
      score: marked.score,
      total: marked.total,
      sections: marked.sections as Prisma.InputJsonValue,
      finishedAt: new Date(),
    },
  });
  const trace: Trace | undefined = readTrace(rawTrace);
  const analysis = await keepTrace({
    kind,
    candidateId: attempt.candidateId,
    testId: attempt.testId,
    attemptId: attempt.id,
    trace,
    questions: markedQuestions(questions, marked.answers),
    score: marked.score,
    total: marked.total,
    overtimeSec,
    proctored: test.proctored,
  });
  const times = new Map(Object.entries(trace?.questions ?? {}).map(([id, t]) => [id, t.ms]));
  return {
    result: resultOf(saved),
    review: withTimes(await reviewOf(attempt.testId, marked.answers), times),
    analysis,
    previous: await previousGo(saved, kind),
  };
}

export const submitSchema = z.object({
  // The option picked, or for the drag and pick-several kinds a list.
  answers: z.record(z.string().max(40), z.union([z.number().int().min(0).max(10), z.array(z.number().int().min(-1).max(20)).max(20)])),
  /** What the screen noted while they answered - see analysis/trace.ts. Read leniently. */
  trace: z.unknown().optional(),
});

/* --- the starting test, for a student ------------------------------------ */

const liveStarting = () =>
  prisma.baselineTest.findFirst({
    where: { kind: 'STARTING', isActive: true, tenantId: null },
    include: { questions: { select: { section: true }, orderBy: orderQuestions } },
  });

const firstGo = (testId: string, candidateId: string) =>
  prisma.baselineAttempt.findFirst({ where: { testId, candidateId }, orderBy: { number: 'asc' } });

/**
 * Whether there is a starting test, and whether this student still owes it
 * an answer. `due` is what sends a student to it after signing in.
 */
export async function studentStatus(candidateId: string) {
  const test = await liveStarting();
  if (!test || test.questions.length === 0) return { due: false, test: null, attempt: null };

  const attempt = await firstGo(test.id, candidateId);
  return {
    due: !attempt || attempt.status === 'STARTED',
    test: {
      id: test.id,
      title: test.title,
      intro: test.intro,
      minutes: test.minutes,
      proctored: test.proctored,
      questionCount: test.questions.length,
      sections: sectionCounts(test.questions),
    },
    attempt: attempt
      ? {
          status: attempt.status,
          startedAt: attempt.startedAt,
          result: attempt.status === 'COMPLETED' ? resultOf(attempt) : null,
        }
      : null,
  };
}

async function requireLiveStarting() {
  const test = await liveStarting();
  if (!test || test.questions.length === 0) throw notFound('There is no starting test to take right now.');
  return test;
}

/** Begin, or carry on with, the test. Carrying on keeps the first start time. */
export async function startTest(candidateId: string) {
  const test = await requireLiveStarting();
  const existing = await firstGo(test.id, candidateId);
  if (existing?.status === 'COMPLETED') throw conflict('You have already taken this test.');

  const attempt =
    existing?.status === 'STARTED'
      ? existing
      : existing
        ? await prisma.baselineAttempt.update({ where: { id: existing.id }, data: { status: 'STARTED', startedAt: new Date() } })
        : await prisma.baselineAttempt.create({
            data: { testId: test.id, candidateId, number: 1, status: 'STARTED', startedAt: new Date() },
          });
  return sittingFor(test, attempt);
}

export async function submitTest(candidateId: string, given: Record<string, unknown>, trace?: unknown) {
  const test = await requireLiveStarting();
  const attempt = await firstGo(test.id, candidateId);
  if (!attempt || attempt.status !== 'STARTED') {
    throw conflict(attempt?.status === 'COMPLETED' ? 'You have already taken this test.' : 'Start the test first.');
  }
  return finishAttempt(attempt, given, 'STARTING', trace);
}

/** Not now. Kept, so the student is not stopped at every sign-in. */
export async function skipTest(candidateId: string) {
  const test = await requireLiveStarting();
  const existing = await firstGo(test.id, candidateId);
  if (existing?.status === 'COMPLETED') throw conflict('You have already taken this test.');
  if (existing) {
    await prisma.baselineAttempt.update({ where: { id: existing.id }, data: { status: 'SKIPPED', startedAt: null } });
  } else {
    await prisma.baselineAttempt.create({ data: { testId: test.id, candidateId, number: 1, status: 'SKIPPED' } });
  }
  return studentStatus(candidateId);
}

/* --- mock tests, for a student --------------------------------------------- */

function interestsOf(raw: Prisma.JsonValue | null | undefined): string[] {
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
}

function mySummary(attempts: BaselineAttempt[]) {
  const done = attempts.filter((a) => a.status === 'COMPLETED');
  const best = done.reduce<number | null>((b, a) => {
    const p = percent(a.score ?? 0, a.total ?? 0);
    return p === null ? b : b === null ? p : Math.max(b, p);
  }, null);
  const last = [...done].sort((a, b) => b.number - a.number)[0];
  return {
    taken: done.length,
    best,
    last: last ? percent(last.score ?? 0, last.total ?? 0) : null,
    lastAt: last?.finishedAt ?? null,
    inProgress: attempts.some((a) => a.status === 'STARTED'),
  };
}

/**
 * The institution a student belongs to: their college's, or for a student on
 * a university-wide batch, the batch's. The same rule sign-in uses.
 */
export async function studentTenantId(candidateId: string): Promise<string | null> {
  const me = await prisma.candidate.findUnique({
    where: { id: candidateId },
    select: {
      college: { select: { tenantId: true } },
      batchMemberships: { select: { batch: { select: { tenantId: true } } }, take: 1 },
    },
  });
  return me?.college?.tenantId ?? me?.batchMemberships[0]?.batch.tenantId ?? null;
}

/** Whose libraries a student sees: the platform's, and their own institution's. */
export async function librariesOf(candidateId: string): Promise<{ tenantId: string | null }[]> {
  const tenantId = await studentTenantId(candidateId);
  return tenantId ? [{ tenantId: null }, { tenantId }] : [{ tenantId: null }];
}

/** The mocks a student may see: the platform's, their institution's, and their own college's. */
async function visibleTo(candidateId: string): Promise<Prisma.BaselineTestWhereInput> {
  const [tenantId, me] = await Promise.all([
    studentTenantId(candidateId),
    prisma.candidate.findUnique({ where: { id: candidateId }, select: { collegeId: true } }),
  ]);
  const or: Prisma.BaselineTestWhereInput[] = [{ tenantId: null }];
  if (tenantId) or.push({ tenantId, collegeId: null });
  if (me?.collegeId) or.push({ collegeId: me.collegeId });
  return { kind: 'MOCK', OR: or };
}

/**
 * Every live mock test, with this student's own record on each. Mocks in the
 * streams the student picked, and General ones, are marked as theirs, so the
 * screen can put them first; every stream stays open to everybody.
 */
export async function listMocks(candidateId: string) {
  const where = await visibleTo(candidateId);
  const [tests, me] = await Promise.all([
    prisma.baselineTest.findMany({
      where: { ...where, isActive: true, questions: { some: {} } },
      orderBy: [{ stream: 'asc' }, { title: 'asc' }],
      include: {
        questions: { select: { section: true }, orderBy: orderQuestions },
        attempts: { where: { candidateId } },
      },
    }),
    prisma.candidate.findUnique({ where: { id: candidateId }, select: { interests: true } }),
  ]);
  const mine = interestsOf(me?.interests);
  const scheduled = await schedulesForCandidate(candidateId);

  return {
    myStreams: mine,
    streams: [...new Set(tests.map((t) => t.stream))],
    tests: tests.map((t) => ({
      id: t.id,
      title: t.title,
      intro: t.intro,
      stream: t.stream,
      level: t.level,
      minutes: t.minutes,
      proctored: t.proctored,
      questionCount: t.questions.length,
      sections: sectionCounts(t.questions),
      forYou: t.stream === GENERAL || mine.includes(t.stream),
      fromInstitution: t.tenantId !== null,
      fromCollege: t.collegeId !== null,
      mine: mySummary(t.attempts),
      scheduled: scheduleOf(scheduled.get(t.id), t.attempts),
    })),
  };
}

/** A window set for the student's batch: when it closes, and whether they took it inside it. */
function scheduleOf(s: { opensAt: Date; closesAt: Date; note: string | null } | undefined, attempts: BaselineAttempt[]) {
  if (!s) return null;
  const done = attempts.some((a) => a.status === 'COMPLETED' && a.finishedAt && a.finishedAt >= s.opensAt && a.finishedAt <= s.closesAt);
  return { opensAt: s.opensAt, closesAt: s.closesAt, note: s.note, done };
}

export async function requireLiveMock(candidateId: string, id: string) {
  const test = await prisma.baselineTest.findFirst({
    where: { ...(await visibleTo(candidateId)), id, isActive: true },
    include: { questions: { select: { section: true }, orderBy: orderQuestions } },
  });
  if (!test || test.questions.length === 0) throw notFound('This mock test is not available.');
  return test;
}

/** One mock, and every go this student has had at it, newest first. */
export async function mockDetail(candidateId: string, id: string) {
  const test = await requireLiveMock(candidateId, id);
  const attempts = await prisma.baselineAttempt.findMany({
    where: { testId: id, candidateId },
    orderBy: { number: 'desc' },
  });
  const timed = new Map(
    (
      await prisma.testTrace.findMany({
        where: { kind: 'MOCK', attemptId: { in: attempts.map((a) => a.id) } },
        select: { attemptId: true, totalMs: true },
      })
    ).map((t) => [t.attemptId, t.totalMs]),
  );
  return {
    id: test.id,
    title: test.title,
    intro: test.intro,
    stream: test.stream,
    level: test.level,
    minutes: test.minutes,
    proctored: test.proctored,
    questionCount: test.questions.length,
    sections: sectionCounts(test.questions),
    fromInstitution: test.tenantId !== null,
    fromCollege: test.collegeId !== null,
    mine: mySummary(attempts),
    scheduled: scheduleOf((await schedulesForCandidate(candidateId)).get(test.id), attempts),
    attempts: attempts
      .filter((a) => a.status === 'COMPLETED')
      .map((a) => ({
        number: a.number,
        score: a.score ?? 0,
        total: a.total ?? 0,
        percent: percent(a.score ?? 0, a.total ?? 0),
        /** Time taken, when the go's screen noted it. */
        totalMs: timed.get(a.id) ?? null,
        finishedAt: a.finishedAt,
      })),
  };
}

/** A new go, or the one already under way - only one runs at a time. */
export async function startMock(candidateId: string, id: string) {
  const test = await requireLiveMock(candidateId, id);
  const open = await prisma.baselineAttempt.findFirst({ where: { testId: id, candidateId, status: 'STARTED' } });
  if (open) return sittingFor(test, open);

  const last = await prisma.baselineAttempt.findFirst({ where: { testId: id, candidateId }, orderBy: { number: 'desc' } });
  const attempt = await prisma.baselineAttempt.create({
    data: { testId: id, candidateId, number: (last?.number ?? 0) + 1, status: 'STARTED', startedAt: new Date() },
  });
  return sittingFor(test, attempt);
}

export async function submitMock(candidateId: string, id: string, given: Record<string, unknown>, trace?: unknown) {
  await requireLiveMock(candidateId, id);
  const open = await prisma.baselineAttempt.findFirst({ where: { testId: id, candidateId, status: 'STARTED' } });
  if (!open) throw conflict('Start the test first.');
  return finishAttempt(open, given, 'MOCK', trace);
}

/** A finished go, with every question and its answer, to look back at. */
export async function mockAttempt(candidateId: string, id: string, number: number) {
  const test = await prisma.baselineTest.findFirst({ where: { ...(await visibleTo(candidateId)), id } });
  if (!test) throw notFound('No such mock test.');
  const attempt = await prisma.baselineAttempt.findFirst({ where: { testId: id, candidateId, number, status: 'COMPLETED' } });
  if (!attempt) throw notFound('No such attempt.');
  const trace = await prisma.testTrace.findUnique({ where: { kind_attemptId: { kind: 'MOCK', attemptId: attempt.id } } });
  const times = new Map(trace ? questionsOf(trace).map((q) => [q.id, q.ms]) : []);
  return {
    title: test.title,
    result: resultOf(attempt),
    review: withTimes(await reviewOf(id, (attempt.answers ?? {}) as Record<string, unknown>), times),
    analysis: await analysisFor('MOCK', attempt.id),
    previous: await previousGo(attempt, 'MOCK'),
  };
}

/* --- the authors' side ---------------------------------------------------- */

/**
 * Who is writing, and in which library.
 *
 * `tenantId` null is the platform's library; an institution's id is that
 * institution's own. Every lookup is narrowed to it, so an institution never
 * sees, let alone edits, another's tests or the platform's. `canPublish` is whether
 * this person may put a test in front of students - and so also change one
 * that is already there.
 */
export interface Author {
  userId: string;
  tenantId: string | null;
  /** A college's own library, inside its institution. */
  collegeId?: string | null;
  canPublish: boolean;
}

/** Exactly one library: the platform's, an institution's, or a college's. */
const libraryOf = (who: Author) => ({ tenantId: who.tenantId, collegeId: who.collegeId ?? null });

const details = {
  title: z.string().trim().min(3).max(120),
  intro: z.string().trim().max(2000).optional().nullable(),
  stream: z.string().trim().min(1).max(80),
  level: z.enum(LEVELS).optional().nullable(),
  minutes: z.number().int().min(1).max(180),
  proctored: z.boolean().default(true),
};

export const createSchema = z.object({ kind: z.enum(['STARTING', 'MOCK']), ...details });
export const updateSchema = z.object(details);

/**
 * A question, in any of the four kinds. `options` holds the choices, or for
 * sort and put-in-order the items (for put-in-order, in the right order).
 * `answer` holds the right options for pick several, and each item's group
 * for sort. Left out, the kind is pick one - as every question once was.
 */
export const questionSchema = z
  .object({
    kind: z.enum(QUESTION_KINDS).default('one'),
    section: z.string().trim().min(1).max(80),
    stem: z.string().trim().min(3).max(2000),
    options: z.array(z.string().trim().min(1).max(300)).min(2).max(10),
    answerIndex: z.number().int().min(0).optional(),
    answer: z.array(z.number().int().min(0).max(9)).max(10).optional().nullable(),
    groups: z.array(z.string().trim().min(1, 'A group needs a name.').max(80)).max(6).optional().nullable(),
    explanation: z.string().trim().max(2000).optional().nullable(),
  })
  .superRefine((q, ctx) => {
    const issue = (message: string, path: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, message, path: [path] });
    const n = q.options.length;
    const answer = q.answer ?? [];
    if (q.kind === 'one') {
      if (n > 6) issue('Up to six options.', 'options');
      if (q.answerIndex === undefined || q.answerIndex >= n) issue('The right answer must be one of the options.', 'answerIndex');
    } else if (q.kind === 'many') {
      if (n > 6) issue('Up to six options.', 'options');
      if (answer.length === 0) issue('Tick at least one right answer.', 'answer');
      if (answer.some((i) => i >= n) || new Set(answer).size !== answer.length) issue('Tick answers that exist, once each.', 'answer');
    } else if (q.kind === 'sort') {
      const groups = q.groups ?? [];
      if (groups.length < 2) issue('Give at least two groups.', 'groups');
      if (answer.length !== n || answer.some((g) => g >= groups.length)) issue('Put every item in a group.', 'answer');
    } else if (n < 3 || n > 8) {
      issue('Give three to eight items to put in order.', 'options');
    }
  })
  .transform((q) => {
    const answer = q.kind === 'many' ? [...(q.answer ?? [])].sort((a, b) => a - b) : q.kind === 'sort' ? (q.answer ?? []) : null;
    return {
      kind: q.kind,
      section: q.section,
      stem: q.stem,
      options: q.options,
      // Pick one keeps its answer here; the others keep a placeholder.
      answerIndex: q.kind === 'one' ? q.answerIndex! : q.kind === 'many' ? answer![0]! : 0,
      answer,
      groups: q.kind === 'sort' ? (q.groups ?? []) : null,
      explanation: q.explanation || null,
    };
  });

type QuestionInput = z.output<typeof questionSchema>;

/** A question as stored. */
const storedQuestion = (q: QuestionInput) => ({
  kind: q.kind,
  section: q.section,
  stem: q.stem,
  options: q.options,
  answerIndex: q.answerIndex,
  answer: q.answer ?? Prisma.DbNull,
  groups: q.groups ?? Prisma.DbNull,
  explanation: q.explanation,
});

const BANK_SECTIONS = ['QUANT', 'REASONING', 'VERBAL', 'TECHNICAL'] as const;

export const fromBankSchema = z.object({
  perSection: z.number().int().min(1).max(25),
  sections: z.array(z.enum(BANK_SECTIONS)).min(1).optional(),
});

/** The streams a test can belong to: General, then the platform's career interests. */
export async function streamOptions() {
  return { streams: [GENERAL, ...(await activeInterests()).filter((s) => s !== GENERAL)], levels: LEVELS };
}

export async function requireTest(who: Author, id: string) {
  const test = await prisma.baselineTest.findFirst({ where: { id, ...libraryOf(who) } });
  if (!test) throw notFound('No such test.');
  return test;
}

/** What `requireChangeable` allows, said in advance so a screen can offer only that. */
const mayChange = (who: Author, t: { createdById: string | null; isActive: boolean }) =>
  who.canPublish || (t.createdById === who.userId && !t.isActive);

/** A live test is in front of students: only somebody who can publish may change it. */
async function requireChangeable(who: Author, id: string) {
  const test = await requireTest(who, id);
  if (!who.canPublish) {
    // An author works on their own drafts, not on each other's.
    if (test.createdById !== who.userId) throw forbidden('You can change only the tests you wrote.');
    if (test.isActive) {
      throw forbidden('This test is live. Ask somebody who can publish to unpublish it before you change it.');
    }
  }
  return test;
}

/** Whether any student has begun the test - after that its questions stay as they are. */
async function isLocked(testId: string) {
  const taken = await prisma.baselineAttempt.count({ where: { testId, status: { in: ['STARTED', 'COMPLETED'] } } });
  return taken > 0;
}

async function requireEditable(who: Author, testId: string) {
  await requireChangeable(who, testId);
  if (await isLocked(testId)) {
    throw conflict('Students have already started this test, so its questions are fixed. Make a new test to change them.');
  }
}

async function countsFor(testId: string) {
  const rows = await prisma.baselineAttempt.groupBy({ by: ['status'], where: { testId }, _count: { _all: true } });
  const by = Object.fromEntries(rows.map((r) => [r.status, r._count._all]));
  const students = await prisma.baselineAttempt.findMany({
    where: { testId, status: 'COMPLETED' },
    distinct: ['candidateId'],
    select: { candidateId: true },
  });
  return { started: by.STARTED ?? 0, skipped: by.SKIPPED ?? 0, completed: by.COMPLETED ?? 0, students: students.length };
}

export async function listTests(who: Author, kind?: BaselineKind) {
  const tests = await prisma.baselineTest.findMany({
    where: { ...libraryOf(who), ...(kind ? { kind } : {}) },
    orderBy: [{ kind: 'asc' }, { isActive: 'desc' }, { updatedAt: 'desc' }],
    include: { _count: { select: { questions: true } }, createdBy: { select: { fullName: true } } },
  });
  return Promise.all(
    tests.map(async (t) => ({
      id: t.id,
      kind: t.kind,
      title: t.title,
      stream: t.stream,
      level: t.level,
      minutes: t.minutes,
      proctored: t.proctored,
      isActive: t.isActive,
      submittedAt: t.submittedAt,
      author: t.createdBy?.fullName ?? null,
      canEdit: mayChange(who, t),
      questionCount: t._count.questions,
      updatedAt: t.updatedAt,
      attempts: await countsFor(t.id),
    })),
  );
}

export async function testDetail(who: Author, id: string) {
  const test = await prisma.baselineTest.findFirst({
    where: { id, ...libraryOf(who) },
    include: { questions: { orderBy: orderQuestions }, createdBy: { select: { fullName: true } } },
  });
  if (!test) throw notFound('No such test.');

  const completed = await prisma.baselineAttempt.findMany({
    where: { testId: id, status: 'COMPLETED' },
    orderBy: { finishedAt: 'desc' },
    include: { candidate: { select: { user: { select: { fullName: true } }, college: { select: { name: true } } } } },
  });

  // Section averages across every finished go.
  const sums: SectionTally = {};
  for (const a of completed) {
    for (const [key, t] of Object.entries((a.sections ?? {}) as SectionTally)) {
      const name = sectionName(key);
      const s = (sums[name] ??= { correct: 0, total: 0 });
      s.correct += t.correct;
      s.total += t.total;
    }
  }
  const scoreSum = completed.reduce((n, a) => n + (a.score ?? 0), 0);
  const totalSum = completed.reduce((n, a) => n + (a.total ?? 0), 0);

  return {
    id: test.id,
    kind: test.kind,
    title: test.title,
    intro: test.intro,
    stream: test.stream,
    level: test.level,
    minutes: test.minutes,
      proctored: test.proctored,
    isActive: test.isActive,
    submittedAt: test.submittedAt,
    author: test.createdBy?.fullName ?? null,
    canEdit: mayChange(who, test),
    locked: await isLocked(id),
    questions: test.questions.map((q) => ({
      id: q.id,
      kind: kindOf(q),
      section: sectionName(q.section),
      stem: q.stem,
      options: strings(q.options),
      answerIndex: q.answerIndex,
      answer: Array.isArray(q.answer) ? (q.answer as number[]) : null,
      groups: Array.isArray(q.groups) ? (q.groups as string[]) : null,
      explanation: q.explanation,
    })),
    attempts: await countsFor(id),
    averagePercent: percent(scoreSum, totalSum),
    sectionAverages: Object.entries(sums).map(([section, t]) => ({ section, percent: percent(t.correct, t.total) })),
    // Names are for the people who run the library. An author sees how the
    // test went, never which student scored what.
    recent: (who.canPublish ? completed.slice(0, 50) : []).map((a) => ({
      id: a.id,
      name: a.candidate.user.fullName,
      college: a.candidate.college?.name ?? null,
      number: a.number,
      score: a.score ?? 0,
      total: a.total ?? 0,
      percent: percent(a.score ?? 0, a.total ?? 0),
      finishedAt: a.finishedAt,
    })),
  };
}

export async function createTest(who: Author, data: z.infer<typeof createSchema>) {
  // The starting test is everybody's first impression of the platform: the
  // platform's to set, by somebody who can publish.
  if (data.kind === 'STARTING' && (who.tenantId !== null || who.collegeId || !who.canPublish)) {
    throw forbidden('Only the platform team can make a starting test. Make a mock test instead.');
  }
  const test = await prisma.baselineTest.create({
    data: {
      tenantId: who.tenantId,
      collegeId: who.collegeId ?? null,
      createdById: who.userId,
      kind: data.kind,
      title: data.title,
      intro: data.intro || null,
      stream: data.stream,
      level: data.level ?? null,
      minutes: data.minutes,
      proctored: data.proctored,
    },
  });
  return testDetail(who, test.id);
}

export async function updateTest(who: Author, id: string, data: z.infer<typeof updateSchema>) {
  await requireChangeable(who, id);
  await prisma.baselineTest.update({
    where: { id },
    data: { title: data.title, intro: data.intro || null, stream: data.stream, level: data.level ?? null, minutes: data.minutes, proctored: data.proctored },
  });
  return testDetail(who, id);
}

/**
 * An author who cannot publish says the test is ready. Nothing reaches
 * students until somebody who can publish looks at it and publishes it.
 */
export async function submitForPublishing(who: Author, id: string) {
  const test = await requireChangeable(who, id);
  if (test.isActive) throw conflict('This test is already published.');
  const questions = await prisma.baselineQuestion.count({ where: { testId: id } });
  if (questions === 0) throw badRequest('Add at least one question first.');
  await prisma.baselineTest.update({ where: { id }, data: { submittedAt: new Date() } });
  return testDetail(who, id);
}

/** Taking the request back, to keep working on it. */
export async function withdrawSubmission(who: Author, id: string) {
  await requireChangeable(who, id);
  await prisma.baselineTest.update({ where: { id }, data: { submittedAt: null } });
  return testDetail(who, id);
}

/**
 * Offer this test to students. A starting test replaces whichever starting
 * test was live; a mock simply joins the others.
 */
export async function activateTest(who: Author, id: string) {
  if (!who.canPublish) throw forbidden('Your role cannot publish tests. Send it for publishing instead.');
  const test = await requireTest(who, id);
  const questions = await prisma.baselineQuestion.count({ where: { testId: id } });
  if (questions === 0) throw badRequest('Add at least one question before switching the test on.');
  if (test.kind === 'STARTING') {
    await prisma.$transaction([
      prisma.baselineTest.updateMany({ where: { kind: 'STARTING', isActive: true, NOT: { id } }, data: { isActive: false } }),
      prisma.baselineTest.update({ where: { id }, data: { isActive: true, submittedAt: null } }),
    ]);
  } else {
    await prisma.baselineTest.update({ where: { id }, data: { isActive: true, submittedAt: null } });
  }
  return testDetail(who, id);
}

export async function deactivateTest(who: Author, id: string) {
  if (!who.canPublish) throw forbidden('Your role cannot unpublish tests.');
  await requireTest(who, id);
  await prisma.baselineTest.update({ where: { id }, data: { isActive: false } });
  return testDetail(who, id);
}

export async function deleteTest(who: Author, id: string) {
  await requireChangeable(who, id);
  const completed = await prisma.baselineAttempt.count({ where: { testId: id, status: 'COMPLETED' } });
  if (completed > 0) {
    throw conflict('Students have results on this test. Switch it off instead, so their results are kept.');
  }
  await prisma.baselineTest.delete({ where: { id } });
}

async function nextPosition(testId: string) {
  const last = await prisma.baselineQuestion.findFirst({ where: { testId }, orderBy: { position: 'desc' } });
  return (last?.position ?? -1) + 1;
}

export async function addQuestion(who: Author, testId: string, q: QuestionInput) {
  await requireEditable(who, testId);
  await prisma.baselineQuestion.create({ data: { testId, ...storedQuestion(q), position: await nextPosition(testId) } });
  return testDetail(who, testId);
}

export async function updateQuestion(who: Author, testId: string, questionId: string, q: QuestionInput) {
  await requireEditable(who, testId);
  const found = await prisma.baselineQuestion.findFirst({ where: { id: questionId, testId } });
  if (!found) throw notFound('No such question on this test.');
  await prisma.baselineQuestion.update({
    where: { id: questionId },
    data: storedQuestion(q),
  });
  return testDetail(who, testId);
}

export async function deleteQuestion(who: Author, testId: string, questionId: string) {
  await requireEditable(who, testId);
  const found = await prisma.baselineQuestion.findFirst({ where: { id: questionId, testId } });
  if (!found) throw notFound('No such question on this test.');
  await prisma.baselineQuestion.delete({ where: { id: questionId } });
  // An emptied live test is switched off, so students are not sent to nothing.
  if ((await prisma.baselineQuestion.count({ where: { testId } })) === 0) {
    await prisma.baselineTest.update({ where: { id: testId }, data: { isActive: false } });
  }
  return testDetail(who, testId);
}

/**
 * Fill the test from the shared aptitude practice bank, a few questions per
 * section, skipping any whose wording the test already has. A quick start
 * for a General test, which the team then edits.
 */
export async function addFromBank(
  who: Author,
  testId: string,
  perSection: number,
  sections: readonly (typeof BANK_SECTIONS)[number][] = BANK_SECTIONS,
) {
  await requireEditable(who, testId);
  const have = new Set((await prisma.baselineQuestion.findMany({ where: { testId }, select: { stem: true } })).map((q) => q.stem));
  let position = await nextPosition(testId);
  let added = 0;

  for (const section of sections) {
    const pool = (await prisma.aptitudeQuestion.findMany({ where: { tenantId: null, isActive: true, section } })).filter(
      (q) => !have.has(q.stem),
    );
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [pool[i], pool[j]] = [pool[j]!, pool[i]!];
    }
    for (const q of pool.slice(0, perSection)) {
      await prisma.baselineQuestion.create({
        data: {
          testId,
          section: sectionName(section),
          stem: q.stem,
          options: q.options as Prisma.InputJsonValue,
          answerIndex: q.answerIndex,
          explanation: q.explanation,
          position: position++,
        },
      });
      added += 1;
    }
  }

  if (added === 0) throw badRequest('The shared practice bank has no more questions to add for those sections.');
  return { added, test: await testDetail(who, testId) };
}
