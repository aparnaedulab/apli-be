import { Router, type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { forbidden } from '../../lib/errors.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireCandidateId, requireCollegeId, requireCompanyId, requireRole } from '../../middleware/auth.js';
import { can } from '../roles/can.js';
import { requireTenantId } from '../tenants/tenant.context.js';
import { beat } from '../companyApp/call.service.js';
import {
  cancelSession,
  createSession,
  giveUpSeat,
  hostCallState,
  hostJoin,
  listForHost,
  listForStudent,
  studentCallState,
  studentJoin,
  takeSeat,
  type Host,
} from './liveSession.service.js';

/**
 * Live sessions.
 *   /api/candidate/live-sessions        the student: see, save a seat, come in
 *   /api/campus/live-sessions           a college's placement cell, for its students
 *   /api/company/live-sessions          a company, for every student or its applicants
 *   /api/admin/live-sessions            the university, for all its students
 */

const sessionSchema = z.object({
  title: z.string().trim().min(5, 'Give it a title.').max(160),
  about: z.string().trim().min(10, 'Say what it is about.').max(4000),
  speaker: z.string().trim().max(160).optional().nullable(),
  startsAt: z.coerce.date({ errorMap: () => ({ message: 'Pick a date and time.' }) }),
  durationMin: z.coerce.number().int().min(15, 'At least 15 minutes.').max(240, 'At most 4 hours.'),
  seats: z.coerce.number().int().min(1).max(5000).optional().nullable(),
  onlyApplicants: z.boolean().optional(),
  link: z
    .string()
    .trim()
    .max(500)
    .refine((v) => !v || /^https:\/\//i.test(v), 'A meeting link starts with https://')
    .optional()
    .nullable(),
});

const beatRoute = asyncHandler(async (req, res) => {
  res.json(await beat(req.session.userId!, req.params.visitId!, req.body?.left === true));
});

/* ── the student ── */

export const studentLiveRouter = Router();
studentLiveRouter.use(requireRole('CANDIDATE'));

studentLiveRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ sessions: await listForStudent(requireCandidateId(req)) });
  }),
);
studentLiveRouter.put(
  '/:id/seat',
  asyncHandler(async (req, res) => {
    const candidateId = requireCandidateId(req);
    await takeSeat(candidateId, req.params.id!);
    res.json({ sessions: await listForStudent(candidateId) });
  }),
);
studentLiveRouter.delete(
  '/:id/seat',
  asyncHandler(async (req, res) => {
    const candidateId = requireCandidateId(req);
    await giveUpSeat(candidateId, req.params.id!);
    res.json({ sessions: await listForStudent(candidateId) });
  }),
);
studentLiveRouter.get(
  '/:id/call',
  asyncHandler(async (req, res) => {
    res.json(await studentCallState(requireCandidateId(req), req.params.id!));
  }),
);
studentLiveRouter.post(
  '/:id/join',
  asyncHandler(async (req, res) => {
    res.json(await studentJoin(requireCandidateId(req), req.session.userId!, req.params.id!));
  }),
);
studentLiveRouter.post('/visits/:visitId', beatRoute);

/* ── the hosts: one set of routes, three ways to say who is hosting ── */

function hostRouter(resolve: (req: Request) => Promise<Host>, guard: { role: Parameters<typeof requireRole>[0]; read: RequestHandler; write: RequestHandler }) {
  const r = Router();
  r.use(requireRole(guard.role));
  r.get(
    '/',
    guard.read,
    asyncHandler(async (req, res) => {
      res.json({ sessions: await listForHost(await resolve(req)) });
    }),
  );
  r.post(
    '/',
    guard.write,
    asyncHandler(async (req, res) => {
      const host = await resolve(req);
      await createSession(host, req.session.userId!, sessionSchema.parse(req.body));
      res.status(201).json({ sessions: await listForHost(host) });
    }),
  );
  r.post(
    '/:id/cancel',
    guard.write,
    asyncHandler(async (req, res) => {
      const host = await resolve(req);
      await cancelSession(host, req.params.id!);
      res.json({ sessions: await listForHost(host) });
    }),
  );
  r.get(
    '/:id/call',
    guard.read,
    asyncHandler(async (req, res) => {
      res.json(await hostCallState(await resolve(req), req.params.id!));
    }),
  );
  r.post(
    '/:id/join',
    guard.write,
    asyncHandler(async (req, res) => {
      res.json(await hostJoin(await resolve(req), req.session.userId!, req.params.id!));
    }),
  );
  r.post('/visits/:visitId', beatRoute);
  return r;
}

export const campusLiveRouter = hostRouter(
  async (req) => {
    const collegeId = requireCollegeId(req);
    const c = await prisma.college.findUnique({ where: { id: collegeId }, select: { tenantId: true } });
    return { kind: 'COLLEGE', collegeId, tenantId: c?.tenantId ?? null };
  },
  { role: 'CAMPUS', read: can('drive:read'), write: can('drive:write') },
);

// Who in a company may run these is checked by path in memberAccess.
const open: RequestHandler = (_req, _res, next) => next();
export const companyLiveRouter = hostRouter(async (req) => ({ kind: 'COMPANY', companyId: requireCompanyId(req) }), {
  role: 'COMPANY',
  read: open,
  write: open,
});

export const adminLiveRouter = hostRouter(
  async (req) => {
    if (req.session.collegeId) throw forbidden('A college hosts from its own placement desk.');
    return { kind: 'UNIVERSITY', tenantId: requireTenantId(req) };
  },
  { role: 'ADMIN', read: can('student:read'), write: can('student:write') },
);
