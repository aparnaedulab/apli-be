import { engagementReport } from '../mis/engagement.service.js';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { forbidden } from '../../lib/errors.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireCollegeId, requireRole } from '../../middleware/auth.js';
import { can } from '../roles/can.js';
import {
  companiesFor,
  driveReadiness,
  drivesFor,
  readyForCompany,
  readinessReport,
  createSchedules,
  listSchedules,
  removeSchedule,
  scheduleDetail,
  scheduleSchema,
  schedulableTests,
  type ScheduleScope,
} from '../mis/mis.service.js';

/**
 * A college setting tests for its own batches: /api/campus/tests
 *
 * Any live test its students can see - the platform's, the university's or
 * the college's own - for any of its batches, with a window to take it in.
 * Results come back per batch: who took it in time, each section's average,
 * the questions most got wrong, and each student's score. The student is told
 * when the test is set that their placement cell sees their score on it.
 */
export const campusTestsRouter = Router();
campusTestsRouter.use(requireRole('CAMPUS'));

async function scopeOf(req: Request): Promise<ScheduleScope> {
  const collegeId = requireCollegeId(req);
  const c = await prisma.college.findUnique({ where: { id: collegeId }, select: { tenantId: true } });
  if (!c) throw forbidden('This account is not linked to a college.');
  return { tenantId: c.tenantId, collegeId };
}

/** GET /options - the tests it may set and its batches. */
campusTestsRouter.get(
  '/options',
  can('batch:read'),
  asyncHandler(async (req, res) => {
    const scope = await scopeOf(req);
    const [tests, batches] = await Promise.all([
      schedulableTests(scope),
      prisma.batch.findMany({
        where: { collegeId: scope.collegeId! },
        select: { id: true, name: true, course: true, graduationYear: true, _count: { select: { memberships: true } } },
        orderBy: [{ graduationYear: 'desc' }, { name: 'asc' }],
      }),
    ]);
    res.json({
      tests,
      batches: batches.map(({ _count, ...b }) => ({ ...b, students: _count.memberships })),
    });
  }),
);

campusTestsRouter.get(
  '/schedules',
  can('batch:read'),
  asyncHandler(async (req, res) => {
    res.json(await listSchedules(await scopeOf(req)));
  }),
);

/** POST /schedules { testId, batchIds, opensAt, closesAt, note } - tells each student. */
campusTestsRouter.post(
  '/schedules',
  can('mocktest:write'),
  asyncHandler(async (req, res) => {
    res.status(201).json(await createSchedules(await scopeOf(req), req.session.userId!, scheduleSchema.parse(req.body)));
  }),
);

campusTestsRouter.delete(
  '/schedules/:id',
  can('mocktest:write'),
  asyncHandler(async (req, res) => {
    await removeSchedule(await scopeOf(req), z.string().parse(req.params.id));
    res.status(204).end();
  }),
);

/** GET /schedules/:id - one batch's results: students, sections, hardest questions. */
campusTestsRouter.get(
  '/schedules/:id',
  can('student:read'),
  asyncHandler(async (req, res) => {
    res.json(await scheduleDetail(await scopeOf(req), z.string().parse(req.params.id)));
  }),
);

/**
 * Who is ready for a company or a drive: /api/campus/ready
 *
 * The college's own students, measured against the roles a company has open
 * to them. Named only where a student chose to share their readiness with
 * their college; everyone else is in the counts.
 */
export const campusReadyRouter = Router();
campusReadyRouter.use(requireRole('CAMPUS'));

campusReadyRouter.get(
  '/',
  can('student:read'),
  asyncHandler(async (req, res) => {
    const scope = await scopeOf(req);
    const [drives, companies] = await Promise.all([drivesFor(scope), companiesFor(scope)]);
    res.json({ drives, companies });
  }),
);

campusReadyRouter.get(
  '/drives/:id',
  can('student:read'),
  asyncHandler(async (req, res) => {
    res.json(await driveReadiness(await scopeOf(req), z.string().parse(req.params.id)));
  }),
);

campusReadyRouter.get(
  '/companies/:id',
  can('student:read'),
  asyncHandler(async (req, res) => {
    res.json(await readyForCompany(await scopeOf(req), z.string().parse(req.params.id)));
  }),
);

/** Engagement against performance: practice beside readiness, in groups. */
campusReadyRouter.get(
  '/engagement',
  can('student:read'),
  asyncHandler(async (req, res) => {
    const scope = await scopeOf(req);
    res.json(await engagementReport(scope.collegeId!));
  }),
);

/** Measured readiness for this college's students, by department and batch. Counts and averages only. */
campusReadyRouter.get(
  '/departments',
  can('student:read'),
  asyncHandler(async (req, res) => {
    const scope = await scopeOf(req);
    const r = await readinessReport(scope.tenantId, { collegeId: scope.collegeId! });
    res.json({ readyAt: r.readyAt, nearlyAt: r.nearlyAt, areaLabels: r.areaLabels, total: r.total, departments: r.departments, batches: r.batches });
  }),
);
