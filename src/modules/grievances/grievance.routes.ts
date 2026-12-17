import { Router, type Request } from 'express';
import { z } from 'zod';
import { GrievanceCategory, GrievanceLevel } from '@prisma/client';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { currentScope, requireCandidateId, requireCollegeId, requireCompanyId, requireRole } from '../../middleware/auth.js';
import { forbidden } from '../../lib/errors.js';
import { can } from '../roles/can.js';
import { prisma } from '../../lib/prisma.js';
import { requireModule, requirePlatform, requireTenantId } from '../tenants/tenant.context.js';
import {
  MODULE,
  act,
  collegeScope,
  getOne,
  listForCollege,
  listForUniversity,
  listMine,
  mineScope,
  raise,
  collegesFor,
  studentsFor,
  listForPlatform,
  platformScope,
  ABOUT,
  universityScope,
  type Raiser,
  DEFAULT_RULES,
  rulesFor,
  rulesSchema,
  setRules,
} from './grievance.service.js';

/**
 * Grievances, through three doors:
 *   /mine        - whoever raised it: a student, a company or a college.
 *   /college     - the placement cell, for the college's own grievances.
 *   /university  - the university's grievance desk, for what was escalated.
 *   /platform    - the Apli.ai team, for grievances about Apli.ai itself.
 */
export const grievanceRouter = Router();

const filterSchema = z.object({
  state: z.enum(['open', 'late', 'resolved', 'closed', 'all']).optional(),
  level: z.nativeEnum(GrievanceLevel).optional(),
});
const textSchema = z.object({ text: z.string().trim().max(5000).optional() });
const actions = ['reply', 'acknowledge', 'resolve', 'escalate', 'accept', 'withdraw'] as const;
const actionSchema = z.enum(actions);

/**
 * GET /api/grievances/rules?collegeId= - the turnaround a grievance will run on:
 * that college's institution's, else the signed-in account's, else the defaults.
 * Only day counts, so anyone signed in may read them.
 */
grievanceRouter.get(
  '/rules',
  asyncHandler(async (req, res) => {
    const collegeId = typeof req.query.collegeId === 'string' ? req.query.collegeId : req.session.collegeId;
    const college = collegeId ? await prisma.college.findUnique({ where: { id: collegeId }, select: { tenantId: true } }) : null;
    const tenantId = college?.tenantId ?? req.session.tenantId;
    res.json({ rules: tenantId ? await rulesFor(tenantId) : DEFAULT_RULES });
  }),
);

/* --- whoever raised it ------------------------------------------------------- */

const mine = Router();
mine.use(requireRole('CANDIDATE', 'COMPANY', 'CAMPUS'));

function raiserOf(req: Request): Raiser {
  const { userId, role } = currentScope(req);
  if (role === 'CANDIDATE') return { side: 'STUDENT', userId, candidateId: requireCandidateId(req) };
  if (role === 'COMPANY') return { side: 'COMPANY', userId, companyId: requireCompanyId(req) };
  if (role === 'CAMPUS') return { side: 'COLLEGE', userId, collegeId: requireCollegeId(req) };
  throw forbidden('Only students, companies and colleges raise grievances here.');
}

const raiseSchema = z.object({
  category: z.nativeEnum(GrievanceCategory, { errorMap: () => ({ message: 'Choose what it is about.' }) }),
  subject: z.string().trim().min(5, 'Give it a short title.').max(200),
  description: z.string().trim().min(30, 'Describe what happened - at least a few sentences.').max(5000),
  reference: z.string().trim().max(200).optional().or(z.literal('')),
  direct: z.boolean().optional(),
  collegeId: z.string().min(1).optional(),
  about: z.enum(ABOUT).optional(),
  candidateId: z.string().min(1).optional(),
});

/** GET /api/grievances/mine */
mine.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ grievances: await listMine(currentScope(req).userId, filterSchema.parse(req.query)) });
  }),
);

/** GET /api/grievances/mine/colleges - every college a company can choose, the ones it deals with first. */
mine.get(
  '/colleges',
  requireRole('COMPANY'),
  asyncHandler(async (req, res) => {
    res.json({ colleges: await collegesFor(requireCompanyId(req)) });
  }),
);

/** GET /api/grievances/mine/students - the students a company may raise one about: its applicants and those who showed it work. */
mine.get(
  '/students',
  requireRole('COMPANY'),
  asyncHandler(async (req, res) => {
    res.json({ students: (await studentsFor(requireCompanyId(req))).map(({ collegeId: _c, tenantId: _t, ...s }) => s) });
  }),
);

/** POST /api/grievances/mine - raise one. The institution's module is checked against the college it concerns. */
mine.post(
  '/',
  asyncHandler(async (req, res) => {
    const id = await raise(raiserOf(req), raiseSchema.parse(req.body));
    res.status(201).json({ grievance: await getOne(mineScope(currentScope(req).userId), 'raiser', id) });
  }),
);

/** GET /api/grievances/mine/:id */
mine.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json({ grievance: await getOne(mineScope(currentScope(req).userId), 'raiser', req.params.id!) });
  }),
);

/** POST /api/grievances/mine/:id/:action - reply, escalate, accept, withdraw. */
mine.post(
  '/:id/:action',
  asyncHandler(async (req, res) => {
    const action = actionSchema.parse(req.params.action);
    const { text } = textSchema.parse(req.body);
    const { userId } = currentScope(req);
    res.json({ grievance: await act(mineScope(userId), 'raiser', userId, req.params.id!, action, text) });
  }),
);

grievanceRouter.use('/mine', mine);

/* --- the college ------------------------------------------------------------- */

const college = Router();
college.use(requireRole('CAMPUS'), requireModule(MODULE), can('grievance:handle'));

/** GET /api/grievances/college?state=&level= */
college.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await listForCollege(requireCollegeId(req), filterSchema.parse(req.query)));
  }),
);

college.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json({ grievance: await getOne(collegeScope(requireCollegeId(req)), 'college', req.params.id!) });
  }),
);

/** POST /api/grievances/college/:id/:action - reply, acknowledge, resolve, escalate. Only while it is with the college. */
college.post(
  '/:id/:action',
  asyncHandler(async (req, res) => {
    const action = actionSchema.parse(req.params.action);
    const { text } = textSchema.parse(req.body);
    const scope = collegeScope(requireCollegeId(req));
    res.json({ grievance: await act(scope, 'college', currentScope(req).userId, req.params.id!, action, text) });
  }),
);

grievanceRouter.use('/college', college);

/* --- the university ------------------------------------------------------------ */

const university = Router();
university.use(requireRole('ADMIN'), requireModule(MODULE), can('grievance:handle'));

/** GET /api/grievances/university/rules - the institution's turnaround, in days. */
university.get(
  '/rules',
  asyncHandler(async (req, res) => {
    res.json({ rules: await rulesFor(requireTenantId(req)), defaults: DEFAULT_RULES });
  }),
);

/**
 * PUT /api/grievances/university/rules - set it; applies to grievances raised
 * or escalated from now on. The institution's own grievance desk decides.
 */
university.put(
  '/rules',
  asyncHandler(async (req, res) => {
    res.json({ rules: await setRules(requireTenantId(req), rulesSchema.parse(req.body)), defaults: DEFAULT_RULES });
  }),
);

/** GET /api/grievances/university?state= */
university.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await listForUniversity(requireTenantId(req), filterSchema.parse(req.query)));
  }),
);

university.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json({ grievance: await getOne(universityScope(requireTenantId(req)), 'university', req.params.id!) });
  }),
);

/** POST /api/grievances/university/:id/:action - reply, acknowledge, resolve (final). */
university.post(
  '/:id/:action',
  asyncHandler(async (req, res) => {
    const action = actionSchema.parse(req.params.action);
    const { text } = textSchema.parse(req.body);
    const scope = universityScope(requireTenantId(req));
    res.json({ grievance: await act(scope, 'university', currentScope(req).userId, req.params.id!, action, text) });
  }),
);

grievanceRouter.use('/university', university);

/* --- Apli.ai ------------------------------------------------------------------- */

const platform = Router();
platform.use(requireRole('ADMIN'), requirePlatform);

/** GET /api/grievances/platform?state= - grievances about Apli.ai itself. */
platform.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json(await listForPlatform(filterSchema.parse(req.query)));
  }),
);

platform.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json({ grievance: await getOne(platformScope, 'platform', req.params.id!) });
  }),
);

/** POST /api/grievances/platform/:id/:action - reply, acknowledge, resolve (final). */
platform.post(
  '/:id/:action',
  asyncHandler(async (req, res) => {
    const action = actionSchema.parse(req.params.action);
    const { text } = textSchema.parse(req.body);
    res.json({ grievance: await act(platformScope, 'platform', currentScope(req).userId, req.params.id!, action, text) });
  }),
);

grievanceRouter.use('/platform', platform);
