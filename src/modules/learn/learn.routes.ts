import { Router, type Request } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireCandidateId, requireRole } from '../../middleware/auth.js';
import { requireTenantId } from '../tenants/tenant.context.js';
import { can, hasPermission } from '../roles/can.js';
import { platformOrAuthor } from '../baseline/baseline.routes.js';
import type { Author } from '../baseline/baseline.service.js';
import {
  addLesson,
  addQuestion,
  authorCourse,
  checkSchema,
  completeLesson,
  courseForStudent,
  courseOptions,
  courseSchema,
  createCourse,
  deleteCourse,
  deleteLesson,
  deleteQuestion,
  lessonForStudent,
  lessonSchema,
  listAuthorCourses,
  listCourses,
  moveLesson,
  practiceOptions,
  publishCourse,
  questionSchema,
  submitCourse,
  unpublishCourse,
  updateCourse,
  updateLesson,
  updateQuestion,
  withdrawCourse,
} from './learn.service.js';

const id = z.string().trim().min(1).max(40);

/**
 * Learn, for a student: /api/student-app/learn/...
 */
export const studentLearnRouter = Router();

studentLearnRouter.use(requireRole('CANDIDATE'));

studentLearnRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await listCourses(requireCandidateId(req)));
  }),
);

studentLearnRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await courseForStudent(requireCandidateId(req), id.parse(req.params.id)));
  }),
);

studentLearnRouter.get(
  '/:id/lessons/:lessonId',
  asyncHandler(async (req, res) => {
    res.json(await lessonForStudent(requireCandidateId(req), id.parse(req.params.id), id.parse(req.params.lessonId)));
  }),
);

/** POST { answers } - finish the lesson, and mark its check if it has one. */
studentLearnRouter.post(
  '/:id/lessons/:lessonId/complete',
  asyncHandler(async (req, res) => {
    const { answers, trace } = checkSchema.parse(req.body ?? {});
    res.json({
      check: await completeLesson(requireCandidateId(req), id.parse(req.params.id), id.parse(req.params.lessonId), answers, trace),
    });
  }),
);

/**
 * Writing courses, the same for every library. Courses use the same
 * permissions as mock tests: they are one body of practice material, written
 * and published by the same people.
 */
function courseRoutes(router: Router, whoOf: (req: Request) => Promise<Author>) {
  const write = can('mocktest:write');
  const publish = can('mocktest:publish');
  const cid = (req: Request) => id.parse(req.params.id);
  const lid = (req: Request) => id.parse(req.params.lessonId);

  router.get('/', write, asyncHandler(async (req, res) => res.json(await listAuthorCourses(await whoOf(req)))));
  router.get(
    '/options',
    write,
    asyncHandler(async (req, res) => {
      const who = await whoOf(req);
      res.json({
        ...(await courseOptions()),
        canPublish: who.canPublish,
        library: who.tenantId ? 'INSTITUTION' : 'PLATFORM',
        practiceTests: await practiceOptions(who),
      });
    }),
  );
  router.post('/', write, asyncHandler(async (req, res) => res.status(201).json(await createCourse(await whoOf(req), courseSchema.parse(req.body)))));
  router.get('/:id', write, asyncHandler(async (req, res) => res.json(await authorCourse(await whoOf(req), cid(req)))));
  router.put('/:id', write, asyncHandler(async (req, res) => res.json(await updateCourse(await whoOf(req), cid(req), courseSchema.parse(req.body)))));
  router.delete(
    '/:id',
    write,
    asyncHandler(async (req, res) => {
      await deleteCourse(await whoOf(req), cid(req));
      res.status(204).end();
    }),
  );
  router.post('/:id/submit', write, asyncHandler(async (req, res) => res.json(await submitCourse(await whoOf(req), cid(req)))));
  router.post('/:id/withdraw', write, asyncHandler(async (req, res) => res.json(await withdrawCourse(await whoOf(req), cid(req)))));
  router.post('/:id/activate', publish, asyncHandler(async (req, res) => res.json(await publishCourse(await whoOf(req), cid(req)))));
  router.post('/:id/deactivate', publish, asyncHandler(async (req, res) => res.json(await unpublishCourse(await whoOf(req), cid(req)))));

  router.post('/:id/lessons', write, asyncHandler(async (req, res) => res.status(201).json(await addLesson(await whoOf(req), cid(req), lessonSchema.parse(req.body)))));
  router.put(
    '/:id/lessons/:lessonId',
    write,
    asyncHandler(async (req, res) => res.json(await updateLesson(await whoOf(req), cid(req), lid(req), lessonSchema.parse(req.body)))),
  );
  router.post(
    '/:id/lessons/:lessonId/move',
    write,
    asyncHandler(async (req, res) => {
      const { by } = z.object({ by: z.union([z.literal(-1), z.literal(1)]) }).parse(req.body);
      res.json(await moveLesson(await whoOf(req), cid(req), lid(req), by));
    }),
  );
  router.delete('/:id/lessons/:lessonId', write, asyncHandler(async (req, res) => res.json(await deleteLesson(await whoOf(req), cid(req), lid(req)))));

  router.post(
    '/:id/lessons/:lessonId/questions',
    write,
    asyncHandler(async (req, res) => res.status(201).json(await addQuestion(await whoOf(req), cid(req), lid(req), questionSchema.parse(req.body)))),
  );
  router.put(
    '/:id/lessons/:lessonId/questions/:questionId',
    write,
    asyncHandler(async (req, res) =>
      res.json(await updateQuestion(await whoOf(req), cid(req), lid(req), id.parse(req.params.questionId), questionSchema.parse(req.body))),
    ),
  );
  router.delete(
    '/:id/lessons/:lessonId/questions/:questionId',
    write,
    asyncHandler(async (req, res) => res.json(await deleteQuestion(await whoOf(req), cid(req), lid(req), id.parse(req.params.questionId)))),
  );
}

const canPublish = (req: Request) => hasPermission(req, 'mocktest:publish');

/** The platform's courses: /api/platform/learn/... Platform team and content authors. */
export const platformLearnRouter = Router();
platformLearnRouter.use(requireRole('ADMIN'), platformOrAuthor);
courseRoutes(platformLearnRouter, async (req) => ({ userId: req.session.userId!, tenantId: null, canPublish: await canPublish(req) }));

/** An institution's own courses: /api/admin/learn/... Seen by its students only. */
export const institutionLearnRouter = Router();
institutionLearnRouter.use(requireRole('ADMIN'));
courseRoutes(institutionLearnRouter, async (req) => ({
  userId: req.session.userId!,
  tenantId: requireTenantId(req),
  canPublish: await canPublish(req),
}));
