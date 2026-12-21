import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { GENERAL, LEVELS, librariesOf, streamOptions, studentTenantId, type Author } from '../baseline/baseline.service.js';
import { markAttempt, percent } from '../baseline/baseline.score.js';
import { keepTrace, readTrace } from '../analysis/trace.js';

/**
 * Learn: courses of short lessons, in every stream - soft skills included.
 *
 * Each lesson is watch (a YouTube or Vimeo link), read (notes), then check
 * (a few questions, every answer explained). For soft skills the check is a
 * situation and the best response. A course can point at a mock test to
 * practise with afterwards.
 *
 * The same libraries and the same people as mock tests: the platform's,
 * seen by everybody, written by the platform team and content authors; and
 * each institution's own, seen by its students only. Progress belongs to the
 * student. Nothing is certified and nobody else sees it.
 */

export const SOFT_SKILLS = 'Soft skills';

/** The streams a course can be in: the test streams, with soft skills always there. */
export async function courseOptions() {
  const { streams, levels } = await streamOptions();
  return { streams: [GENERAL, SOFT_SKILLS, ...streams.filter((s) => s !== GENERAL && s !== SOFT_SKILLS)], levels };
}

/* --- video links ------------------------------------------------------------ */

/**
 * Only https links, and only to the two hosts the student screen can play.
 * Anything else would either not play or play somebody else's page inside
 * ours; a lesson that needs another source can link it from its notes.
 */
const VIDEO_HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be', 'vimeo.com', 'www.vimeo.com', 'player.vimeo.com'];

const videoUrl = z
  .string()
  .trim()
  .max(500)
  .refine(
    (v) => {
      try {
        const u = new URL(v);
        return u.protocol === 'https:' && VIDEO_HOSTS.includes(u.hostname);
      } catch {
        return false;
      }
    },
    { message: 'Use a YouTube or Vimeo link starting with https://' },
  );

/* --- for a student ------------------------------------------------------------ */

const orderLessons = [{ position: 'asc' as const }, { createdAt: 'asc' as const }];

async function visibleTo(candidateId: string): Promise<Prisma.LearnCourseWhereInput> {
  return { isActive: true, lessons: { some: {} }, OR: await librariesOf(candidateId) };
}

function interestsOf(raw: Prisma.JsonValue | null | undefined): string[] {
  return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
}

export async function listCourses(candidateId: string) {
  const [courses, me] = await Promise.all([
    prisma.learnCourse.findMany({
      where: await visibleTo(candidateId),
      orderBy: [{ stream: 'asc' }, { title: 'asc' }],
      include: {
        lessons: {
          select: { minutes: true, progress: { where: { candidateId }, select: { completedAt: true } } },
        },
      },
    }),
    prisma.candidate.findUnique({ where: { id: candidateId }, select: { interests: true } }),
  ]);
  const mine = interestsOf(me?.interests);

  return {
    myStreams: mine,
    streams: [...new Set(courses.map((c) => c.stream))],
    courses: courses.map((c) => {
      const done = c.lessons.filter((l) => l.progress[0]?.completedAt).length;
      return {
        id: c.id,
        title: c.title,
        summary: c.summary,
        stream: c.stream,
        level: c.level,
        lessonCount: c.lessons.length,
        minutes: c.lessons.reduce((n, l) => n + (l.minutes ?? 0), 0),
        done,
        // Soft skills are for everybody, like General.
        forYou: c.stream === GENERAL || c.stream === SOFT_SKILLS || mine.includes(c.stream),
        fromInstitution: c.tenantId !== null,
      };
    }),
  };
}

async function requireVisibleCourse(candidateId: string, id: string) {
  const course = await prisma.learnCourse.findFirst({
    where: { ...(await visibleTo(candidateId)), id },
    include: {
      lessons: {
        orderBy: orderLessons,
        include: {
          _count: { select: { questions: true } },
          progress: { where: { candidateId } },
        },
      },
      practiceTest: { select: { id: true, title: true, isActive: true, kind: true, tenantId: true } },
    },
  });
  if (!course) throw notFound('This course is not available.');
  return course;
}

/** A course, its lessons in order, and how far this student has got. */
export async function courseForStudent(candidateId: string, id: string) {
  const c = await requireVisibleCourse(candidateId, id);
  const mine = await studentTenantId(candidateId);
  // Offer the practice test only where the student could open it.
  const t = c.practiceTest;
  const practice =
    t && t.isActive && t.kind === 'MOCK' && (t.tenantId === null || t.tenantId === mine) ? { id: t.id, title: t.title } : null;

  return {
    id: c.id,
    title: c.title,
    summary: c.summary,
    stream: c.stream,
    level: c.level,
    fromInstitution: c.tenantId !== null,
    practice,
    lessons: c.lessons.map((l) => {
      const p = l.progress[0];
      return {
        id: l.id,
        section: l.section,
        title: l.title,
        minutes: l.minutes,
        hasVideo: !!l.videoUrl,
        questionCount: l._count.questions,
        completed: !!p?.completedAt,
        lastPercent: p?.total ? percent(p.score ?? 0, p.total) : null,
        bestPercent: p?.total ? percent(p.bestScore ?? 0, p.total) : null,
        tries: p?.tries ?? 0,
      };
    }),
  };
}

/** One lesson to study: the video, the notes, and the check without its answers. */
export async function lessonForStudent(candidateId: string, courseId: string, lessonId: string) {
  const course = await requireVisibleCourse(candidateId, courseId);
  const index = course.lessons.findIndex((l) => l.id === lessonId);
  if (index < 0) throw notFound('No such lesson in this course.');
  const lesson = await prisma.learnLesson.findUniqueOrThrow({
    where: { id: lessonId },
    include: { questions: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] } },
  });
  const p = course.lessons[index]!.progress[0];

  return {
    course: { id: course.id, title: course.title },
    id: lesson.id,
    section: lesson.section,
    title: lesson.title,
    videoUrl: lesson.videoUrl,
    notes: lesson.notes,
    minutes: lesson.minutes,
    number: index + 1,
    of: course.lessons.length,
    previousId: course.lessons[index - 1]?.id ?? null,
    nextId: course.lessons[index + 1]?.id ?? null,
    completed: !!p?.completedAt,
    questions: lesson.questions.map((q) => ({ id: q.id, stem: q.stem, options: q.options as string[] })),
    // Their last check, with the answers, so coming back shows where they were.
    last: p?.total ? await reviewOf(lesson.questions, (p.answers ?? {}) as Record<string, number>, p.score ?? 0, p.total) : null,
    record: recordOf(p),
  };
}

/** Every go at a lesson's check: how many, and the best of them. */
function recordOf(p: { tries: number; bestScore: number | null; total: number | null } | null | undefined) {
  return { tries: p?.tries ?? 0, bestPercent: p?.total ? percent(p.bestScore ?? 0, p.total) : null };
}

type QuestionRow = { id: string; stem: string; options: Prisma.JsonValue; answerIndex: number; explanation: string | null };

async function reviewOf(questions: QuestionRow[], answers: Record<string, number>, score: number, total: number) {
  return {
    score,
    total,
    percent: percent(score, total),
    review: questions.map((q) => ({
      id: q.id,
      stem: q.stem,
      options: q.options as string[],
      answerIndex: q.answerIndex,
      given: answers[q.id] ?? null,
      explanation: q.explanation,
    })),
  };
}

export const checkSchema = z.object({
  /** What the screen noted while they answered - see analysis/trace.ts. */
  trace: z.unknown().optional(),
  answers: z.record(z.string().max(40), z.number().int().min(0).max(10)),
});

/**
 * Finish a lesson. With a check, the answers are marked and explained; the
 * lesson counts as done whatever the score - this is learning, and they can
 * take the check again as often as they like. Every go is counted and the
 * best kept, so they can see themselves improve. Without a check, marking it
 * done is enough.
 */
export async function completeLesson(
  candidateId: string,
  courseId: string,
  lessonId: string,
  given: Record<string, number>,
  rawTrace?: unknown,
) {
  const course = await requireVisibleCourse(candidateId, courseId);
  if (!course.lessons.some((l) => l.id === lessonId)) throw notFound('No such lesson in this course.');
  const questions = await prisma.learnQuestion.findMany({ where: { lessonId }, orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] });

  const marked = markAttempt(
    questions.map((q) => ({ id: q.id, section: 'Check', answerIndex: q.answerIndex })),
    given,
  );
  const before = await prisma.learnProgress.findUnique({ where: { lessonId_candidateId: { lessonId, candidateId } } });
  const checked = questions.length > 0;
  // The best is compared as a share, since questions may have been added since.
  const better = !before?.total || before.bestScore === null || marked.score / marked.total > before.bestScore / before.total;
  const data = {
    score: checked ? marked.score : null,
    total: checked ? marked.total : null,
    answers: checked ? marked.answers : undefined,
    tries: (before?.tries ?? 0) + (checked ? 1 : 0),
    bestScore: checked ? (better ? marked.score : before!.bestScore) : (before?.bestScore ?? null),
    completedAt: before?.completedAt ?? new Date(),
  };
  // A best kept against an older total is rescaled to today's, so the share stays true.
  if (checked && !better && before?.total && before.total !== marked.total) {
    data.bestScore = Math.round(((before.bestScore ?? 0) / before.total) * marked.total);
  }
  const after = await prisma.learnProgress.upsert({
    where: { lessonId_candidateId: { lessonId, candidateId } },
    create: { lessonId, candidateId, ...data },
    update: data,
  });

  if (!checked) return null;
  // What the screen noted, kept as this try - every try, not only the latest.
  const analysis = await keepTrace({
    kind: 'LEARN',
    candidateId,
    testId: lessonId,
    attemptId: `${after.id}:${after.tries}`,
    trace: readTrace(rawTrace),
    questions: questions.map((q) => ({
      id: q.id,
      section: 'Check',
      kind: 'one',
      answered: typeof marked.answers[q.id] === 'number',
      right: marked.answers[q.id] === q.answerIndex,
      judge: (x: number) => x === q.answerIndex,
    })),
    score: marked.score,
    total: marked.total,
  });
  return {
    ...(await reviewOf(questions, marked.answers as Record<string, number>, marked.score, marked.total)),
    record: recordOf(after),
    analysis,
  };
}

/* --- for authors ---------------------------------------------------------------- */

const details = {
  title: z.string().trim().min(3).max(120),
  summary: z.string().trim().max(2000).optional().nullable(),
  stream: z.string().trim().min(1).max(80),
  level: z.enum(LEVELS).optional().nullable(),
  practiceTestId: z.string().trim().max(40).optional().nullable(),
};
export const courseSchema = z.object(details);

export const lessonSchema = z.object({
  section: z.string().trim().max(80).optional().nullable(),
  title: z.string().trim().min(2).max(160),
  videoUrl: videoUrl.optional().nullable().or(z.literal('')),
  notes: z.string().trim().max(20000).optional().nullable(),
  minutes: z.number().int().min(1).max(240).optional().nullable(),
});

export const questionSchema = z
  .object({
    stem: z.string().trim().min(3).max(2000),
    options: z.array(z.string().trim().min(1).max(300)).min(2).max(6),
    answerIndex: z.number().int().min(0),
    explanation: z.string().trim().max(2000).optional().nullable(),
  })
  .refine((q) => q.answerIndex < q.options.length, { message: 'The right answer must be one of the options.', path: ['answerIndex'] });

const mayChange = (who: Author, c: { createdById: string | null; isActive: boolean }) =>
  who.canPublish || (c.createdById === who.userId && !c.isActive);

async function requireCourse(who: Author, id: string) {
  const course = await prisma.learnCourse.findFirst({ where: { id, tenantId: who.tenantId } });
  if (!course) throw notFound('No such course.');
  return course;
}

/** The same rule as tests: an author changes their own drafts; publishers change anything. */
async function requireChangeable(who: Author, id: string) {
  const course = await requireCourse(who, id);
  if (!who.canPublish) {
    if (course.createdById !== who.userId) throw forbidden('You can change only the courses you wrote.');
    if (course.isActive) {
      throw forbidden('This course is live. Ask somebody who can publish to unpublish it before you change it.');
    }
  }
  return course;
}

async function requireLesson(who: Author, courseId: string, lessonId: string) {
  await requireChangeable(who, courseId);
  const lesson = await prisma.learnLesson.findFirst({ where: { id: lessonId, courseId } });
  if (!lesson) throw notFound('No such lesson in this course.');
  return lesson;
}

/** A practice test must be a mock in the same library, or the platform's for an institution. */
async function checkPracticeTest(who: Author, id: string | null | undefined) {
  if (!id) return null;
  const test = await prisma.baselineTest.findFirst({
    where: { id, kind: 'MOCK', OR: who.tenantId ? [{ tenantId: null }, { tenantId: who.tenantId, collegeId: null }] : [{ tenantId: null }] },
  });
  if (!test) throw badRequest('Choose one of the mock tests in your library.');
  return test.id;
}

/** The mock tests a course can point at, for the picker. */
export async function practiceOptions(who: Author) {
  const tests = await prisma.baselineTest.findMany({
    where: { kind: 'MOCK', OR: who.tenantId ? [{ tenantId: null }, { tenantId: who.tenantId, collegeId: null }] : [{ tenantId: null }] },
    orderBy: { title: 'asc' },
    select: { id: true, title: true, stream: true, isActive: true },
  });
  return tests;
}

export async function listAuthorCourses(who: Author) {
  const courses = await prisma.learnCourse.findMany({
    where: { tenantId: who.tenantId },
    orderBy: [{ isActive: 'desc' }, { updatedAt: 'desc' }],
    include: {
      createdBy: { select: { fullName: true } },
      lessons: { select: { id: true, _count: { select: { progress: { where: { completedAt: { not: null } } } } } } },
    },
  });
  return Promise.all(
    courses.map(async (c) => ({
      id: c.id,
      title: c.title,
      stream: c.stream,
      level: c.level,
      isActive: c.isActive,
      submittedAt: c.submittedAt,
      author: c.createdBy?.fullName ?? null,
      canEdit: mayChange(who, c),
      lessonCount: c.lessons.length,
      learners: await learners(c.id),
      updatedAt: c.updatedAt,
    })),
  );
}

/** Different students who have finished at least one lesson. A count, never names. */
async function learners(courseId: string) {
  const rows = await prisma.learnProgress.findMany({
    where: { lesson: { courseId }, completedAt: { not: null } },
    distinct: ['candidateId'],
    select: { candidateId: true },
  });
  return rows.length;
}

export async function authorCourse(who: Author, id: string) {
  const c = await prisma.learnCourse.findFirst({
    where: { id, tenantId: who.tenantId },
    include: {
      createdBy: { select: { fullName: true } },
      practiceTest: { select: { id: true, title: true } },
      lessons: {
        orderBy: orderLessons,
        include: {
          questions: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] },
          _count: { select: { progress: { where: { completedAt: { not: null } } } } },
        },
      },
    },
  });
  if (!c) throw notFound('No such course.');
  return {
    id: c.id,
    title: c.title,
    summary: c.summary,
    stream: c.stream,
    level: c.level,
    practiceTest: c.practiceTest,
    isActive: c.isActive,
    submittedAt: c.submittedAt,
    author: c.createdBy?.fullName ?? null,
    canEdit: mayChange(who, c),
    learners: await learners(c.id),
    lessons: c.lessons.map((l) => ({
      id: l.id,
      section: l.section,
      title: l.title,
      videoUrl: l.videoUrl,
      notes: l.notes,
      minutes: l.minutes,
      completedBy: l._count.progress,
      questions: l.questions.map((q) => ({
        id: q.id,
        stem: q.stem,
        options: q.options as string[],
        answerIndex: q.answerIndex,
        explanation: q.explanation,
      })),
    })),
  };
}

export async function createCourse(who: Author, data: z.infer<typeof courseSchema>) {
  const c = await prisma.learnCourse.create({
    data: {
      tenantId: who.tenantId,
      createdById: who.userId,
      title: data.title,
      summary: data.summary || null,
      stream: data.stream,
      level: data.level ?? null,
      practiceTestId: await checkPracticeTest(who, data.practiceTestId),
    },
  });
  return authorCourse(who, c.id);
}

export async function updateCourse(who: Author, id: string, data: z.infer<typeof courseSchema>) {
  await requireChangeable(who, id);
  await prisma.learnCourse.update({
    where: { id },
    data: {
      title: data.title,
      summary: data.summary || null,
      stream: data.stream,
      level: data.level ?? null,
      practiceTestId: await checkPracticeTest(who, data.practiceTestId),
    },
  });
  return authorCourse(who, id);
}

export async function deleteCourse(who: Author, id: string) {
  await requireChangeable(who, id);
  await prisma.learnCourse.delete({ where: { id } });
}

export async function submitCourse(who: Author, id: string) {
  const c = await requireChangeable(who, id);
  if (c.isActive) throw conflict('This course is already published.');
  if ((await prisma.learnLesson.count({ where: { courseId: id } })) === 0) throw badRequest('Add at least one lesson first.');
  await prisma.learnCourse.update({ where: { id }, data: { submittedAt: new Date() } });
  return authorCourse(who, id);
}

export async function withdrawCourse(who: Author, id: string) {
  await requireChangeable(who, id);
  await prisma.learnCourse.update({ where: { id }, data: { submittedAt: null } });
  return authorCourse(who, id);
}

export async function publishCourse(who: Author, id: string) {
  if (!who.canPublish) throw forbidden('Your role cannot publish. Send it for publishing instead.');
  await requireCourse(who, id);
  if ((await prisma.learnLesson.count({ where: { courseId: id } })) === 0) throw badRequest('Add at least one lesson before publishing.');
  await prisma.learnCourse.update({ where: { id }, data: { isActive: true, submittedAt: null } });
  return authorCourse(who, id);
}

export async function unpublishCourse(who: Author, id: string) {
  if (!who.canPublish) throw forbidden('Your role cannot unpublish.');
  await requireCourse(who, id);
  await prisma.learnCourse.update({ where: { id }, data: { isActive: false } });
  return authorCourse(who, id);
}

const lessonData = (l: z.infer<typeof lessonSchema>) => ({
  section: l.section || null,
  title: l.title,
  videoUrl: l.videoUrl || null,
  notes: l.notes || null,
  minutes: l.minutes ?? null,
});

export async function addLesson(who: Author, courseId: string, l: z.infer<typeof lessonSchema>) {
  await requireChangeable(who, courseId);
  const last = await prisma.learnLesson.findFirst({ where: { courseId }, orderBy: { position: 'desc' } });
  await prisma.learnLesson.create({ data: { courseId, position: (last?.position ?? -1) + 1, ...lessonData(l) } });
  return authorCourse(who, courseId);
}

export async function updateLesson(who: Author, courseId: string, lessonId: string, l: z.infer<typeof lessonSchema>) {
  await requireLesson(who, courseId, lessonId);
  await prisma.learnLesson.update({ where: { id: lessonId }, data: lessonData(l) });
  return authorCourse(who, courseId);
}

/** Up or down one place. */
export async function moveLesson(who: Author, courseId: string, lessonId: string, by: -1 | 1) {
  await requireLesson(who, courseId, lessonId);
  const lessons = await prisma.learnLesson.findMany({ where: { courseId }, orderBy: orderLessons, select: { id: true } });
  const at = lessons.findIndex((l) => l.id === lessonId);
  const to = at + by;
  if (to < 0 || to >= lessons.length) return authorCourse(who, courseId);
  [lessons[at], lessons[to]] = [lessons[to]!, lessons[at]!];
  await prisma.$transaction(lessons.map((l, i) => prisma.learnLesson.update({ where: { id: l.id }, data: { position: i } })));
  return authorCourse(who, courseId);
}

export async function deleteLesson(who: Author, courseId: string, lessonId: string) {
  await requireLesson(who, courseId, lessonId);
  await prisma.learnLesson.delete({ where: { id: lessonId } });
  // An emptied live course is switched off, so students are not sent to nothing.
  if ((await prisma.learnLesson.count({ where: { courseId } })) === 0) {
    await prisma.learnCourse.update({ where: { id: courseId }, data: { isActive: false } });
  }
  return authorCourse(who, courseId);
}

export async function addQuestion(who: Author, courseId: string, lessonId: string, q: z.infer<typeof questionSchema>) {
  await requireLesson(who, courseId, lessonId);
  const last = await prisma.learnQuestion.findFirst({ where: { lessonId }, orderBy: { position: 'desc' } });
  await prisma.learnQuestion.create({
    data: {
      lessonId,
      stem: q.stem,
      options: q.options,
      answerIndex: q.answerIndex,
      explanation: q.explanation || null,
      position: (last?.position ?? -1) + 1,
    },
  });
  return authorCourse(who, courseId);
}

export async function updateQuestion(
  who: Author,
  courseId: string,
  lessonId: string,
  questionId: string,
  q: z.infer<typeof questionSchema>,
) {
  await requireLesson(who, courseId, lessonId);
  const found = await prisma.learnQuestion.findFirst({ where: { id: questionId, lessonId } });
  if (!found) throw notFound('No such question in this lesson.');
  await prisma.learnQuestion.update({
    where: { id: questionId },
    data: { stem: q.stem, options: q.options, answerIndex: q.answerIndex, explanation: q.explanation || null },
  });
  return authorCourse(who, courseId);
}

export async function deleteQuestion(who: Author, courseId: string, lessonId: string, questionId: string) {
  await requireLesson(who, courseId, lessonId);
  const found = await prisma.learnQuestion.findFirst({ where: { id: questionId, lessonId } });
  if (!found) throw notFound('No such question in this lesson.');
  await prisma.learnQuestion.delete({ where: { id: questionId } });
  return authorCourse(who, courseId);
}
