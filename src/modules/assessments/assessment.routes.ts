import { Router } from 'express';
import { z } from 'zod';
import { AssessmentStatus as A, Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireCandidateId, requireCompanyId, requireRole } from '../../middleware/auth.js';
import { can } from '../roles/can.js';
import { ASSIGNMENT_INCLUDE, assign, effectiveStatus, endsAt, finish, GRACE_MS, nextAttempt, serialise, settleOverdue } from './assessment.service.js';
import { answersSchema, forStudent, inWords, testAsCheck, testQuestionsSchema, type Answers } from '../companyApp/pages.js';

/* -------------------------------------------------------------------------- */
/* The company's side: set a test, assign it, record what came back            */
/* -------------------------------------------------------------------------- */

export const companyAssessmentRouter = Router();
companyAssessmentRouter.use(requireRole('COMPANY'));

/**
 * Layer 3 for an assessment: reachable only through the company that set it.
 */
async function owned(companyId: string, id: string) {
  const row = await prisma.assessment.findFirst({ where: { id, companyId } });
  if (!row) throw notFound('No such assessment.');
  return row;
}

const bodySchema = z
  .object({
    title: z.string().trim().min(2).max(160),
    instructions: z.string().trim().max(4000).optional().or(z.literal('')),
    /* Where it is taken when it is not taken on Apli.ai: the platform the
       company already uses. */
    url: z.string().trim().url().max(2000).optional().or(z.literal('')),
    /* Or the questions themselves, taken here and marked here. */
    questions: testQuestionsSchema.optional(),
    passPct: z.coerce.number().int().min(1).max(100).optional().nullable(),
    durationMin: z.coerce.number().int().min(1).max(600).optional().nullable(),
    supervised: z.boolean().default(false),
    retakes: z.coerce.number().int().min(0).max(5).default(0),
  })
  .refine((b) => (b.questions?.length ?? 0) > 0 || !!b.url, {
    message: 'Write the questions, or give the link where the test is taken.',
    path: ['questions'],
  });

/** The columns a test's form writes. With questions, it is taken here and any link is dropped. */
const columns = (body: z.infer<typeof bodySchema>) => ({
  title: body.title,
  instructions: body.instructions || null,
  url: body.questions?.length ? null : body.url || null,
  questions: body.questions?.length ? body.questions : Prisma.DbNull,
  passPct: body.questions?.length ? (body.passPct ?? null) : null,
  durationMin: body.durationMin ?? null,
  supervised: body.supervised,
  retakes: body.retakes,
});

/** GET /api/company/assessments */
companyAssessmentRouter.get(
  '/',
  can('application:read'),
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);
    const rows = await prisma.assessment.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
      include: { _count: { select: { assignments: true } } },
    });

    // How many are still owed, so a recruiter can see what is outstanding
    // without opening each one.
    const owed = await prisma.assessmentAssignment.groupBy({
      by: ['assessmentId'],
      where: { assessment: { companyId }, status: A.ASSIGNED },
      _count: true,
    });
    const owedBy = new Map(owed.map((o) => [o.assessmentId, o._count]));
    // Handed in and waiting for the company to decide.
    await settleOverdue({ assessment: { companyId } });
    const toRead = await prisma.assessmentAssignment.groupBy({
      by: ['assessmentId'],
      where: { assessment: { companyId }, status: A.SUBMITTED },
      _count: true,
    });
    const toReadBy = new Map(toRead.map((o) => [o.assessmentId, o._count]));

    res.json({
      assessments: rows.map((r) => ({
        id: r.id,
        title: r.title,
        instructions: r.instructions,
        url: r.url,
        durationMin: r.durationMin,
        supervised: r.supervised,
        retakes: r.retakes,
        createdAt: r.createdAt,
        assigned: r._count.assignments,
        outstanding: owedBy.get(r.id) ?? 0,
        toDecide: toReadBy.get(r.id) ?? 0,
        hosted: Array.isArray(r.questions) && r.questions.length > 0,
        questionCount: Array.isArray(r.questions) ? r.questions.length : 0,
        passPct: r.passPct,
        practiceShared: r.practiceSharedAt !== null,
      })),
    });
  }),
);

/** POST /api/company/assessments */
companyAssessmentRouter.post(
  '/',
  can('application:advance'),
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);
    const body = bodySchema.parse(req.body);

    const row = await prisma.assessment.create({
      data: { companyId, ...columns(body), createdById: req.session.userId! },
    });

    res.status(201).json({ assessment: row });
  }),
);

/** GET /api/company/assessments/:id - one test with its questions and answers, for editing. */
companyAssessmentRouter.get(
  '/:id',
  can('application:read'),
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);
    const row = await owned(companyId, req.params.id!);
    const started = await prisma.assessmentAssignment.count({
      where: { assessmentId: row.id, OR: [{ startedAt: { not: null } }, { submittedAt: { not: null } }] },
    });
    const assigned = await prisma.assessmentAssignment.count({ where: { assessmentId: row.id } });
    res.json({ assessment: { ...row, questions: Array.isArray(row.questions) ? row.questions : [], started, assigned } });
  }),
);

/**
 * PUT /api/company/assessments/:id
 *
 * Its wording, time and pass mark can change at any point. Its questions
 * cannot once a student has started: a score is only comparable with
 * another taken on the same questions.
 */
companyAssessmentRouter.put(
  '/:id',
  can('application:advance'),
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);
    const row = await owned(companyId, req.params.id!);
    const body = bodySchema.parse(req.body);
    const started = await prisma.assessmentAssignment.count({
      where: { assessmentId: row.id, OR: [{ startedAt: { not: null } }, { submittedAt: { not: null } }] },
    });
    const next = columns(body);
    if (started > 0) {
      const same = JSON.stringify(stripIds(row.questions)) === JSON.stringify(stripIds(body.questions ?? null));
      if (!same || next.passPct !== row.passPct) {
        throw badRequest('Students have already started this test, so its questions and pass mark stay as they are. Make a new test for new questions.');
      }
    }
    const updated = await prisma.assessment.update({ where: { id: row.id }, data: next });
    res.json({ assessment: updated });
  }),
);

/**
 * PUT /api/company/assessments/:id/practice - share a past test, questions and
 * answers, as practice in the company's preparation hub; or stop sharing it.
 * Students practise it without the company seeing who did.
 */
companyAssessmentRouter.put(
  '/:id/practice',
  can('application:advance'),
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);
    const row = await owned(companyId, req.params.id!);
    const { shared } = z.object({ shared: z.boolean() }).parse(req.body);
    if (shared) {
      const check = testAsCheck(row.questions);
      if (!check || !check.questions.some((q) => q.kind !== 'text')) {
        throw badRequest('Only a test taken on Apli.ai with marked questions can be shared as practice.');
      }
    }
    const updated = await prisma.assessment.update({
      where: { id: row.id },
      data: { practiceSharedAt: shared ? (row.practiceSharedAt ?? new Date()) : null },
    });
    res.json({ assessment: updated });
  }),
);

/** DELETE /api/company/assessments/:id - only a test nobody has been sent. */
companyAssessmentRouter.delete(
  '/:id',
  can('application:advance'),
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);
    const row = await owned(companyId, req.params.id!);
    if (await prisma.assessmentAssignment.count({ where: { assessmentId: row.id } })) {
      throw badRequest('Students have been sent this test, so it stays: their results belong to it.');
    }
    await prisma.assessment.delete({ where: { id: row.id } });
    res.json({ ok: true });
  }),
);

/** A value with its keys in one order and empty fields left out: the database keeps JSON keys in its own order. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .filter(([, x]) => x !== null && x !== '' && x !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, x]) => [k, canonical(x)]),
    );
  }
  return v;
}

/** The questions without their ids, to tell whether a test's questions changed. */
function stripIds(raw: unknown) {
  if (!Array.isArray(raw)) return null;
  return canonical(
    raw.map((q) => {
      const { id: _id, ...rest } = q as Record<string, unknown>;
      return rest;
    }),
  );
}

/**
 * POST /api/company/assessments/:id/assign
 *
 * Assigning is the permission. There is no request-and-approve step: a
 * company does not publish tests and wait for volunteers, and an approval
 * inbox between the two is latency nobody benefits from.
 */
companyAssessmentRouter.post(
  '/:id/assign',
  can('application:advance'),
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);
    await owned(companyId, req.params.id!);

    const { applicationIds, dueAt } = z
      .object({
        applicationIds: z.array(z.string()).min(1).max(500),
        dueAt: z.string().datetime().optional().or(z.literal('')),
      })
      .parse(req.body);

    /* Only applicants to this company's own roles, whatever was posted. */
    const apps = await prisma.application.findMany({
      where: { id: { in: applicationIds }, job: { companyId } },
      select: { id: true, candidateId: true },
    });
    if (apps.length === 0) throw badRequest('None of those applicants are yours.');

    const result = await assign({
      assessmentId: req.params.id!,
      candidateIds: apps.map((a) => a.candidateId),
      applicationByCandidate: new Map(apps.map((a) => [a.candidateId, a.id])),
      dueAt: dueAt ? new Date(dueAt) : null,
    });

    res.json(result);
  }),
);

/** GET /api/company/assessments/:id/assignments */
companyAssessmentRouter.get(
  '/:id/assignments',
  can('application:read'),
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);
    await owned(companyId, req.params.id!);
    await settleOverdue({ assessmentId: req.params.id! });

    const rows = await prisma.assessmentAssignment.findMany({
      where: { assessmentId: req.params.id! },
      orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
      include: {
        ...ASSIGNMENT_INCLUDE,
        candidate: { select: { id: true, user: { select: { fullName: true, email: true } } } },
      },
    });

    res.json({
      assignments: rows.map((r) => ({
        ...serialise(r),
        candidate: { id: r.candidate.id, name: r.candidate.user.fullName, email: r.candidate.user.email },
      })),
    });
  }),
);

/**
 * GET /api/company/assessments/assignments/:id/answers
 *
 * One student's handed-in test, question by question: what they answered,
 * the right answer, and whether they had it. Written answers are for the
 * company to read.
 */
companyAssessmentRouter.get(
  '/assignments/:id/answers',
  can('application:read'),
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);
    const row = await prisma.assessmentAssignment.findFirst({
      where: { id: req.params.id!, assessment: { companyId } },
      include: { assessment: { select: { questions: true } } },
    });
    if (!row) throw notFound('No such assignment.');
    const check = testAsCheck(row.assessment.questions);
    if (!check) throw badRequest('This test was taken outside Apli.ai.');
    if (!row.submittedAt) throw badRequest('Not handed in yet.');
    res.json({ questions: inWords(check, (row.answers ?? {}) as Answers) });
  }),
);

/**
 * PATCH /api/company/assessments/assignments/:id
 *
 * What came back. A score on its own is a number nobody can argue with, so
 * feedback rides alongside it and reaches the student with the result.
 */
companyAssessmentRouter.patch(
  '/assignments/:id',
  can('application:advance'),
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);
    const body = z
      .object({
        status: z.enum([A.PASSED, A.FAILED, A.SUBMITTED]),
        score: z.coerce.number().min(0).max(100000).optional(),
        maxScore: z.coerce.number().min(1).max(100000).optional(),
        feedback: z.string().trim().max(2000).optional().or(z.literal('')),
      })
      .parse(req.body);

    const row = await prisma.assessmentAssignment.findFirst({
      where: { id: req.params.id!, assessment: { companyId } },
    });
    if (!row) throw notFound('No such assignment.');

    const updated = await prisma.assessmentAssignment.update({
      where: { id: row.id },
      data: {
        status: body.status,
        score: body.score ?? null,
        maxScore: body.maxScore ?? null,
        feedback: body.feedback || null,
        reviewedById: req.session.userId!,
        reviewedAt: new Date(),
      },
      include: ASSIGNMENT_INCLUDE,
    });

    // A decision reaches the student, with the note that came with it.
    if (body.status !== A.SUBMITTED && row.status !== body.status) {
      const who = await prisma.candidate.findUniqueOrThrow({ where: { id: row.candidateId }, select: { userId: true } });
      const passed = body.status === A.PASSED;
      await prisma.notification.create({
        data: {
          userId: who.userId,
          type: 'assessment.result',
          title: passed ? 'You cleared a test' : 'Your test result',
          body: `${updated.assessment.company?.name ?? 'The company'}: ${updated.assessment.title}. ${passed ? 'You cleared it.' : 'You did not clear it this time.'}${body.feedback ? ` "${body.feedback}"` : ''}`,
          link: '/student/assessments',
          payload: { assignmentId: row.id },
        },
      });
    }

    res.json({ assignment: serialise(updated) });
  }),
);

/* -------------------------------------------------------------------------- */
/* The student's side: what they owe, and sending it back                      */
/* -------------------------------------------------------------------------- */

export const candidateAssessmentRouter = Router();
candidateAssessmentRouter.use(requireRole('CANDIDATE'));

/** GET /api/candidate/assessments */
candidateAssessmentRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const candidateId = requireCandidateId(req);
    await settleOverdue({ candidateId });

    const rows = await prisma.assessmentAssignment.findMany({
      where: { candidateId },
      orderBy: [{ dueAt: 'asc' }, { createdAt: 'desc' }],
      include: ASSIGNMENT_INCLUDE,
    });

    res.json({ assessments: rows.map(serialise) });
  }),
);

/**
 * POST /api/candidate/assessments/:id/submit
 *
 * The student says they have sat it, and gives whatever the platform gave
 * them back - a reference number, a link, a score slip. Free text, because
 * every external platform names its own differently.
 */
candidateAssessmentRouter.post(
  '/:id/submit',
  asyncHandler(async (req, res) => {
    const candidateId = requireCandidateId(req);
    const { ref } = z
      .object({ ref: z.string().trim().min(1).max(191) })
      .parse(req.body);

    const row = await prisma.assessmentAssignment.findFirst({
      where: { id: req.params.id!, candidateId },
    });
    if (!row) throw notFound('No such assessment.');
    if (row.status !== A.ASSIGNED) {
      throw badRequest('This one has already been sent back.');
    }
    const test = await prisma.assessment.findUniqueOrThrow({ where: { id: row.assessmentId }, select: { questions: true } });
    if (testAsCheck(test.questions)) throw badRequest('This test is taken on Apli.ai. Start it from your tests.');

    const updated = await prisma.assessmentAssignment.update({
      where: { id: row.id },
      data: { status: A.SUBMITTED, submittedRef: ref, submittedAt: new Date() },
      include: ASSIGNMENT_INCLUDE,
    });

    res.json({ assessment: serialise(updated) });
  }),
);

/**
 * POST /api/candidate/assessments/:id/retake
 *
 * The one place an approval genuinely belongs, settled by a rule on the
 * assessment rather than by an inbox somebody has to work through.
 */
candidateAssessmentRouter.post(
  '/:id/retake',
  asyncHandler(async (req, res) => {
    const candidateId = requireCandidateId(req);

    const row = await prisma.assessmentAssignment.findFirst({
      where: { id: req.params.id!, candidateId },
    });
    if (!row) throw notFound('No such assessment.');
    if (row.status === A.ASSIGNED) throw badRequest('You have not sat this one yet.');
    if (row.status === A.PASSED) throw forbidden('You have already cleared this one.');

    const attempt = await nextAttempt(row.id);

    const created = await prisma.assessmentAssignment.create({
      data: {
        assessmentId: row.assessmentId,
        candidateId,
        applicationId: row.applicationId,
        dueAt: row.dueAt,
        attempt,
      },
      include: ASSIGNMENT_INCLUDE,
    });

    res.status(201).json({ assessment: serialise(created) });
  }),
);

/* -------------------------------------------------------------------------- */
/* Taking a test on Apli.ai                                                    */
/* -------------------------------------------------------------------------- */

/** The student's own assignment of a test taken here, with what the clock needs. */
async function mine(candidateId: string, id: string) {
  const row = await prisma.assessmentAssignment.findFirst({
    where: { id, candidateId },
    include: ASSIGNMENT_INCLUDE,
  });
  if (!row) throw notFound('No such test.');
  const check = testAsCheck(row.assessment.questions);
  if (!check) throw badRequest('This test is taken outside Apli.ai.');
  return { row, check };
}

/** Whether the clock still allows answers, with its grace for the last ones in flight. */
const inTime = (row: Parameters<typeof endsAt>[0]) => {
  const end = endsAt(row);
  return end === null || Date.now() <= end.getTime() + GRACE_MS;
};

/**
 * POST /api/candidate/assessments/:id/start
 *
 * Starts the clock the first time, and hands back the questions - without
 * their answers - and anything already saved. Opening it again after a
 * dropped connection carries on where it was; the clock never restarts.
 */
candidateAssessmentRouter.post(
  '/:id/start',
  asyncHandler(async (req, res) => {
    const candidateId = requireCandidateId(req);
    await settleOverdue({ id: req.params.id!, candidateId });
    let { row, check } = await mine(candidateId, req.params.id!);
    if (row.submittedAt || row.status !== A.ASSIGNED) throw badRequest('You have already handed this test in.');
    if (effectiveStatus(row) === A.MISSED) throw badRequest('The date for this test has gone by.');
    if (!row.startedAt) {
      await prisma.assessmentAssignment.updateMany({ where: { id: row.id, startedAt: null }, data: { startedAt: new Date() } });
      ({ row, check } = await mine(candidateId, req.params.id!));
    }
    const [page] = forStudent([check]);
    res.json({
      assessment: serialise(row),
      questions: page && page.kind === 'check' ? page.questions : [],
      answers: (row.answers ?? {}) as Answers,
      now: new Date(),
    });
  }),
);

/** PUT /api/candidate/assessments/:id/answers - saved as they go, while the clock runs. */
candidateAssessmentRouter.put(
  '/:id/answers',
  asyncHandler(async (req, res) => {
    const candidateId = requireCandidateId(req);
    const answers = answersSchema.parse(req.body?.answers ?? {});
    const { row } = await mine(candidateId, req.params.id!);
    if (!row.startedAt) throw badRequest('Start the test first.');
    if (row.submittedAt) throw badRequest('You have already handed this test in.');
    if (!inTime(row)) throw badRequest('Time is up. Your saved answers were handed in.');
    await prisma.assessmentAssignment.updateMany({ where: { id: row.id, submittedAt: null }, data: { answers } });
    res.json({ saved: true });
  }),
);

/**
 * POST /api/candidate/assessments/:id/finish
 *
 * Hands it in and marks it. Answers arriving after the clock (and its grace)
 * are not taken: what was saved in time is handed in instead.
 */
candidateAssessmentRouter.post(
  '/:id/finish',
  asyncHandler(async (req, res) => {
    const candidateId = requireCandidateId(req);
    const answers = answersSchema.parse(req.body?.answers ?? {});
    const { row } = await mine(candidateId, req.params.id!);
    if (!row.startedAt) throw badRequest('Start the test first.');
    if (row.submittedAt) throw badRequest('You have already handed this test in.');
    const done = await finish(row.id, inTime(row) ? answers : ((row.answers ?? {}) as Answers));
    res.json({ assessment: serialise(done) });
  }),
);
