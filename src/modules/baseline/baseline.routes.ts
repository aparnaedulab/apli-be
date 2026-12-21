import { myProgress, myTestProgress } from './baseline.progress.js';
import { testReport } from './baseline.report.js';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireCandidateId, requireCollegeId, requireRole } from '../../middleware/auth.js';
import { prisma } from '../../lib/prisma.js';
import { forbidden, unauthorized } from '../../lib/errors.js';
import { can, hasPermission } from '../roles/can.js';
import { requirePlatform, requireTenantId } from '../tenants/tenant.context.js';
import {
  authorIsActive,
  inviteAuthor,
  inviteAuthorSchema,
  listAuthors,
  revokeAuthorInvite,
  setAuthorActive,
} from './baseline.authors.js';
import {
  type Author,
  activateTest,
  addFromBank,
  addQuestion,
  createSchema,
  createTest,
  deactivateTest,
  deleteQuestion,
  deleteTest,
  fromBankSchema,
  listMocks,
  listTests,
  mockAttempt,
  mockDetail,
  questionSchema,
  skipTest,
  startMock,
  startTest,
  streamOptions,
  studentStatus,
  submitMock,
  submitSchema,
  submitForPublishing,
  submitTest,
  testDetail,
  updateQuestion,
  updateSchema,
  updateTest,
  withdrawSubmission,
} from './baseline.service.js';

const id = z.string().trim().min(1).max(40);

/**
 * The student's starting test: /api/student-app/baseline/...
 */
export const studentBaselineRouter = Router();

studentBaselineRouter.use(requireRole('CANDIDATE'));

/** GET /api/student-app/baseline - is there a test, and does this student still owe it an answer? */
studentBaselineRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await studentStatus(requireCandidateId(req)));
  }),
);

/** POST /api/student-app/baseline/start - the questions, without their answers. */
studentBaselineRouter.post(
  '/start',
  asyncHandler(async (req, res) => {
    res.json(await startTest(requireCandidateId(req)));
  }),
);

/** POST /api/student-app/baseline/submit { answers: { [questionId]: index } } */
studentBaselineRouter.post(
  '/submit',
  asyncHandler(async (req, res) => {
    const { answers, trace } = submitSchema.parse(req.body);
    res.json(await submitTest(requireCandidateId(req), answers, trace));
  }),
);

/** POST /api/student-app/baseline/skip */
studentBaselineRouter.post(
  '/skip',
  asyncHandler(async (req, res) => {
    res.json(await skipTest(requireCandidateId(req)));
  }),
);

/**
 * Mock tests, for practice: /api/student-app/mock-tests/...
 *
 * Taken as often as a student likes. Nothing is reviewed and no certificate
 * is issued - the score and the answers are the whole of it.
 */
export const studentMockRouter = Router();

studentMockRouter.use(requireRole('CANDIDATE'));

/** GET /api/student-app/mock-tests */
studentMockRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await listMocks(requireCandidateId(req)));
  }),
);

/** GET /api/student-app/mock-tests/:id */
/** GET /api/student-app/mock-tests/progress - how they are doing, every go together. Before /:id. */
studentMockRouter.get(
  '/progress',
  asyncHandler(async (req, res) => {
    res.json(await myProgress(requireCandidateId(req)));
  }),
);

studentMockRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await mockDetail(requireCandidateId(req), id.parse(req.params.id)));
  }),
);

/** POST /api/student-app/mock-tests/:id/start - a new go, or the one under way. */
/** GET /api/student-app/mock-tests/:id/progress - this student's analysis of one test, every go. */
studentMockRouter.get(
  '/:id/progress',
  asyncHandler(async (req, res) => {
    res.json(await myTestProgress(requireCandidateId(req), id.parse(req.params.id)));
  }),
);

studentMockRouter.post(
  '/:id/start',
  asyncHandler(async (req, res) => {
    res.json(await startMock(requireCandidateId(req), id.parse(req.params.id)));
  }),
);

/** POST /api/student-app/mock-tests/:id/submit { answers } */
studentMockRouter.post(
  '/:id/submit',
  asyncHandler(async (req, res) => {
    const { answers, trace } = submitSchema.parse(req.body);
    res.json(await submitMock(requireCandidateId(req), id.parse(req.params.id), answers, trace));
  }),
);

/** GET /api/student-app/mock-tests/:id/attempts/:number - a past go, with its answers. */
studentMockRouter.get(
  '/:id/attempts/:number',
  asyncHandler(async (req, res) => {
    const number = z.coerce.number().int().min(1).max(10_000).parse(req.params.number);
    res.json(await mockAttempt(requireCandidateId(req), id.parse(req.params.id), number));
  }),
);

/**
 * The routes for writing tests, the same for every library. `whoOf` says
 * whose library a request works in and whether the caller may publish; every
 * lookup in the service is narrowed to that library.
 */
function libraryRoutes(router: Router, whoOf: (req: Request) => Promise<Author>) {
  const testId = (req: Request) => id.parse(req.params.id);
  const write = can('mocktest:write');

  /** GET ?kind=MOCK */
  router.get(
    '/',
    write,
    asyncHandler(async (req, res) => {
      const { kind } = z.object({ kind: z.enum(['STARTING', 'MOCK']).optional() }).parse(req.query);
      res.json(await listTests(await whoOf(req), kind));
    }),
  );

  /** GET /:id/report - how the test is going: per go, per question, per college. */
  router.get(
    '/:id/report',
    write,
    asyncHandler(async (req, res) => {
      res.json(await testReport(await whoOf(req), id.parse(req.params.id)));
    }),
  );

  /** GET /options - the streams and levels a test can have, and what this caller may do. */
  router.get(
    '/options',
    write,
    asyncHandler(async (req, res) => {
      const who = await whoOf(req);
      res.json({ ...(await streamOptions()), canPublish: who.canPublish, library: who.tenantId ? 'INSTITUTION' : 'PLATFORM' });
    }),
  );

  router.post(
    '/',
    write,
    asyncHandler(async (req, res) => {
      res.status(201).json(await createTest(await whoOf(req), createSchema.parse(req.body)));
    }),
  );

  router.get(
    '/:id',
    write,
    asyncHandler(async (req, res) => {
      res.json(await testDetail(await whoOf(req), testId(req)));
    }),
  );

  router.put(
    '/:id',
    write,
    asyncHandler(async (req, res) => {
      res.json(await updateTest(await whoOf(req), testId(req), updateSchema.parse(req.body)));
    }),
  );

  router.delete(
    '/:id',
    write,
    asyncHandler(async (req, res) => {
      await deleteTest(await whoOf(req), testId(req));
      res.status(204).end();
    }),
  );

  /** An author who cannot publish says it is ready. */
  router.post(
    '/:id/submit',
    write,
    asyncHandler(async (req, res) => {
      res.json(await submitForPublishing(await whoOf(req), testId(req)));
    }),
  );

  router.post(
    '/:id/withdraw',
    write,
    asyncHandler(async (req, res) => {
      res.json(await withdrawSubmission(await whoOf(req), testId(req)));
    }),
  );

  router.post(
    '/:id/activate',
    can('mocktest:publish'),
    asyncHandler(async (req, res) => {
      res.json(await activateTest(await whoOf(req), testId(req)));
    }),
  );

  router.post(
    '/:id/deactivate',
    can('mocktest:publish'),
    asyncHandler(async (req, res) => {
      res.json(await deactivateTest(await whoOf(req), testId(req)));
    }),
  );

  router.post(
    '/:id/questions',
    write,
    asyncHandler(async (req, res) => {
      res.status(201).json(await addQuestion(await whoOf(req), testId(req), questionSchema.parse(req.body)));
    }),
  );

  router.post(
    '/:id/questions/from-bank',
    write,
    asyncHandler(async (req, res) => {
      const { perSection, sections } = fromBankSchema.parse(req.body);
      res.status(201).json(await addFromBank(await whoOf(req), testId(req), perSection, sections));
    }),
  );

  router.put(
    '/:id/questions/:questionId',
    write,
    asyncHandler(async (req, res) => {
      res.json(
        await updateQuestion(await whoOf(req), testId(req), id.parse(req.params.questionId), questionSchema.parse(req.body)),
      );
    }),
  );

  router.delete(
    '/:id/questions/:questionId',
    write,
    asyncHandler(async (req, res) => {
      res.json(await deleteQuestion(await whoOf(req), testId(req), id.parse(req.params.questionId)));
    }),
  );
}

const canPublish = (req: Request) => hasPermission(req, 'mocktest:publish');

/**
 * The platform's library: /api/platform/baseline-tests/...
 *
 * Open to the platform team and to content authors. Content authors are kept
 * out of everything else on the platform: they are not `isPlatform`, so every
 * other platform screen goes on refusing them without knowing they exist.
 */
export const platformBaselineRouter = Router();

export async function platformOrAuthor(req: Request, _res: Response, next: NextFunction) {
  try {
    if (!req.session.userId) return next(unauthorized());
    if (req.session.isPlatform) return next();
    if (req.session.isContentAuthor) {
      // Switching an author off takes effect at once, not at their next sign-in.
      return next((await authorIsActive(req.session.userId)) ? undefined : forbidden('This account is switched off.'));
    }
    next(forbidden('This area is for the platform team.'));
  } catch (e) {
    next(e);
  }
}

platformBaselineRouter.use(requireRole('ADMIN'), platformOrAuthor);

/*
 * Who writes for the library. The super admin's business alone: making a
 * login is how somebody would grant others access, so it takes the same
 * permission as making any operations login.
 */
const authorsAdmin = [requirePlatform, can('account:suspend')] as const;

platformBaselineRouter.get(
  '/authors',
  ...authorsAdmin,
  asyncHandler(async (_req, res) => {
    res.json(await listAuthors());
  }),
);

platformBaselineRouter.post(
  '/authors',
  ...authorsAdmin,
  asyncHandler(async (req, res) => {
    res.status(201).json(await inviteAuthor(inviteAuthorSchema.parse(req.body), req.session.userId!));
  }),
);

platformBaselineRouter.delete(
  '/authors/invites/:inviteId',
  ...authorsAdmin,
  asyncHandler(async (req, res) => {
    await revokeAuthorInvite(id.parse(req.params.inviteId));
    res.status(204).end();
  }),
);

platformBaselineRouter.patch(
  '/authors/:userId',
  ...authorsAdmin,
  asyncHandler(async (req, res) => {
    if (req.params.userId === req.session.userId) throw forbidden('You cannot switch off your own account.');
    const { isActive } = z.object({ isActive: z.boolean() }).parse(req.body);
    res.json(await setAuthorActive(id.parse(req.params.userId), isActive));
  }),
);

libraryRoutes(platformBaselineRouter, async (req) => ({
  userId: req.session.userId!,
  tenantId: null,
  canPublish: await canPublish(req),
}));

/**
 * An institution's own library: /api/admin/mock-tests/...
 *
 * For the institution's admin - and the platform team standing in that
 * institution. Seen by that institution's students and nobody else's.
 * Content authors have no institution, so they never reach it.
 */
export const institutionMockRouter = Router();

institutionMockRouter.use(requireRole('ADMIN'));
libraryRoutes(institutionMockRouter, async (req) => ({
  userId: req.session.userId!,
  tenantId: requireTenantId(req),
  canPublish: await canPublish(req),
}));

/**
 * A college's own library: /api/campus/tests/library/...
 *
 * For its placement cell. Seen by that college's students and nobody else's,
 * not even the rest of its university.
 */
export const campusMockRouter = Router();

campusMockRouter.use(requireRole('CAMPUS'));
libraryRoutes(campusMockRouter, async (req) => {
  const collegeId = requireCollegeId(req);
  const college = await prisma.college.findUnique({ where: { id: collegeId }, select: { tenantId: true } });
  if (!college) throw forbidden('This account is not linked to a college.');
  return { userId: req.session.userId!, tenantId: college.tenantId, collegeId, canPublish: await canPublish(req) };
});
