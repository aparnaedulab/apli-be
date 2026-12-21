import { Router, type Response } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireRole } from '../../middleware/auth.js';
import { prisma } from '../../lib/prisma.js';
import { isUniversityUnit, UNIT_SELECT } from '../../lib/universityUnit.js';
import { can } from '../roles/can.js';
import { requireTenantId } from '../tenants/tenant.context.js';
import {
  createSchedules,
  driveReadiness,
  drivesFor,
  listSchedules,
  readinessFilter,
  readinessReport,
  removeSchedule,
  scheduleDetail,
  scheduleSchema,
  schedulableTests,
} from './mis.service.js';
import { compareColleges, compareQuery } from './compare.service.js';
import { resetTargets, saveTargets, targetReport, targetsSchema } from './targets.service.js';
import { driveWorkbook, readinessWorkbook, schedulesWorkbook } from './mis.workbook.js';

/**
 * The MIS console: /api/mis, for an institution's admins.
 *
 * Reading needs report:read; the drive list, which names students, also
 * student:read; setting a test for a batch needs mocktest:write; every
 * download needs report:export.
 */
export const misRouter = Router();
misRouter.use(requireRole('ADMIN'));

const sendXlsx = (res: Response, name: string, buf: ArrayBuffer | Buffer) =>
  res
    .set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${name}-${new Date().toISOString().slice(0, 10)}.xlsx"`,
    })
    .send(Buffer.from(buf as ArrayBuffer));

/** GET /api/mis/options - what the filters and the scheduling form offer. */
misRouter.get(
  '/options',
  can('report:read'),
  asyncHandler(async (req, res) => {
    const tenantId = requireTenantId(req);
    const [colleges, batches, tests, drives] = await Promise.all([
      prisma.college.findMany({ where: { tenantId }, select: { id: true, name: true, ...UNIT_SELECT }, orderBy: { name: 'asc' } }),
      prisma.batch.findMany({
        where: { tenantId },
        select: { id: true, name: true, collegeId: true, graduationYear: true, _count: { select: { memberships: true } } },
        orderBy: { name: 'asc' },
      }),
      schedulableTests(tenantId),
      drivesFor(tenantId),
    ]);
    res.json({
      // The university's own departments marked, so screens can list them apart.
      colleges: colleges.map((c) => ({ id: c.id, name: c.name, unit: isUniversityUnit(c) })).sort((a, b) => Number(b.unit) - Number(a.unit)),
      batches: batches.map((b) => ({ id: b.id, name: b.name, collegeId: b.collegeId, graduationYear: b.graduationYear, students: b._count.memberships })),
      tests,
      drives,
    });
  }),
);

/** GET /api/mis/readiness?collegeId=&batchId= */
misRouter.get(
  '/readiness',
  can('report:read'),
  asyncHandler(async (req, res) => {
    res.json(await readinessReport(requireTenantId(req), readinessFilter.parse(req.query)));
  }),
);

/** Outcome targets and where the university stands against them. */
misRouter.get(
  '/targets',
  can('report:read'),
  asyncHandler(async (req, res) => {
    res.json(await targetReport(requireTenantId(req)));
  }),
);

/** The university sets its own targets; the RFP's numbers until it does. */
misRouter.put(
  '/targets',
  can('college:write'),
  asyncHandler(async (req, res) => {
    const tenantId = requireTenantId(req);
    await saveTargets(tenantId, targetsSchema.parse(req.body), req.session.userId!);
    res.json(await targetReport(tenantId));
  }),
);

misRouter.delete(
  '/targets',
  can('college:write'),
  asyncHandler(async (req, res) => {
    const tenantId = requireTenantId(req);
    await resetTargets(tenantId);
    res.json(await targetReport(tenantId));
  }),
);

/** Up to four colleges side by side, against the university as a whole. */
misRouter.get(
  '/compare',
  can('report:read'),
  asyncHandler(async (req, res) => {
    res.json(await compareColleges(requireTenantId(req), compareQuery.parse(req.query)));
  }),
);

misRouter.get(
  '/readiness.xlsx',
  can('report:export'),
  asyncHandler(async (req, res) => {
    sendXlsx(res, 'readiness', await readinessWorkbook(await readinessReport(requireTenantId(req), readinessFilter.parse(req.query))));
  }),
);

/** GET /api/mis/schedules - every test set for a batch, with who took it. */
misRouter.get(
  '/schedules',
  can('report:read'),
  asyncHandler(async (req, res) => {
    res.json(await listSchedules(requireTenantId(req)));
  }),
);

misRouter.get(
  '/schedules.xlsx',
  can('report:export'),
  asyncHandler(async (req, res) => {
    sendXlsx(res, 'scheduled-tests', await schedulesWorkbook(await listSchedules(requireTenantId(req))));
  }),
);

/** POST /api/mis/schedules { testId, batchIds, opensAt, closesAt, note } - tells each student. */
misRouter.post(
  '/schedules',
  can('mocktest:write'),
  asyncHandler(async (req, res) => {
    res.status(201).json(await createSchedules(requireTenantId(req), req.session.userId!, scheduleSchema.parse(req.body)));
  }),
);

misRouter.delete(
  '/schedules/:id',
  can('mocktest:write'),
  asyncHandler(async (req, res) => {
    await removeSchedule(requireTenantId(req), z.string().parse(req.params.id));
    res.status(204).end();
  }),
);

/** GET /api/mis/schedules/:id - one batch's results: students, sections, hardest questions. */
misRouter.get(
  '/schedules/:id',
  can('report:read'),
  can('student:read'),
  asyncHandler(async (req, res) => {
    res.json(await scheduleDetail({ tenantId: requireTenantId(req) }, z.string().parse(req.params.id)));
  }),
);

/** GET /api/mis/drives/:id - who is eligible for a drive, and how ready. */
misRouter.get(
  '/drives/:id',
  can('report:read'),
  can('student:read'),
  asyncHandler(async (req, res) => {
    res.json(await driveReadiness(requireTenantId(req), z.string().parse(req.params.id)));
  }),
);

misRouter.get(
  '/drives/:id/export',
  can('report:export'),
  can('student:read'),
  asyncHandler(async (req, res) => {
    sendXlsx(res, 'drive-readiness', await driveWorkbook(await driveReadiness(requireTenantId(req), z.string().parse(req.params.id))));
  }),
);
