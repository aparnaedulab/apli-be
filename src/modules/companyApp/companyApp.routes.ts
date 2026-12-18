import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { badRequest } from '../../lib/errors.js';
import { prisma } from '../../lib/prisma.js';
import { accessOf, NO_ACCESS } from '../company/memberAccess.js';
import { imageUpload, postMediaUpload } from '../../lib/upload.js';
import { simulationMediaSchema, taskMediaSchema } from './media.js';
import { fileTypesSchema } from './fileTypes.js';
import { saveTenantAsset } from '../tenants/assets.js';
import { handInKindsSchema, pagesSchema } from './pages.js';
import { simulationAnalytics } from './analytics.js';
import { dashboard } from './dashboard.js';
import { workDesk } from './simulationDesk.js';
import { companyStudent, hiringToday, workByStudent } from './students.js';
import { companyOffers, extendOffers, offerSchema, sendOffer, withdrawOffer } from './offers.js';
import ExcelJS from 'exceljs';
import { requireCompanyId, requireRole } from '../../middleware/auth.js';
import { requirePlatform } from '../tenants/tenant.context.js';
import {
  checkSimulation,
  companyReview,
  createSimulation,
  deleteSimulation,
  getSimulation,
  listSimulations,
  overview,
  retireSimulation,
  sentTests,
  sharedWithCompany,
  simulationsToCheck,
  submitSimulation,
  updateSimulation,
  withdrawSimulation,
} from './companyApp.service.js';

/**
 * The company app's API: /api/company-app/...
 *
 * Built for the rebuilt company screens. Every route is the signed-in
 * company's own; a company sees and changes only its own simulations and
 * the work handed in on them.
 */
export const companyAppRouter = Router();

companyAppRouter.use(requireRole('COMPANY'));

const id = z.string().trim().min(1).max(40);

const simulationSchema = z.object({
  title: z.string().trim().min(5, 'Give it a title of a few words.').max(120),
  summary: z
    .string()
    .trim()
    .min(40, 'Say in two or three sentences what the student will do.')
    .max(1500, 'Keep it under 1,500 characters.'),
  about: z.string().trim().max(4000, 'Keep it under 4,000 characters.').optional().nullable(),
  // A picture uploaded here, or any https image.
  coverUrl: z
    .string()
    .trim()
    .max(500)
    .refine((v) => v === '' || /^(https:\/\/|\/)\S+$/i.test(v), 'Upload a cover picture.')
    .optional()
    .nullable(),
  videoUrl: z
    .string()
    .trim()
    .max(500)
    .refine(
      (v) => v === '' || /^https:\/\/(www\.)?(youtube\.com\/watch\?v=|youtu\.be\/|vimeo\.com\/)\S+$/i.test(v),
      'Paste a YouTube or Vimeo link.',
    )
    .optional()
    .nullable(),
  // More pictures and videos, after the cover and the intro video.
  media: simulationMediaSchema,
  field: z.string().trim().min(1, 'Pick the field it belongs to.').max(80),
  level: z.enum(['BEGINNER', 'INTERMEDIATE', 'ADVANCED']),
  hours: z.coerce.number().int().min(1, 'At least an hour.').max(20, 'At most 20 hours - keep it short.'),
  skills: z
    .array(z.string().trim().min(1).max(40))
    .max(6, 'Up to six skills.')
    .transform((l) => [...new Set(l)]),
  tasks: z
    .array(
      z.object({
        title: z.string().trim().min(3, 'Give the task a title.').max(120),
        brief: z.string().trim().min(20, 'Say what the student has to do.').max(4000),
        handIn: z.string().trim().max(300).optional().nullable(),
        learn: z
          .array(z.string().trim().min(1).max(160))
          .max(6, 'Up to six points.')
          .optional()
          .default([]),
        steps: z
          .array(z.string().trim().min(1).max(200))
          .max(8, 'Up to eight steps.')
          .optional()
          .default([]),
        pages: pagesSchema,
        handInKinds: handInKindsSchema,
        // Videos and pictures that explain this task, each with its explanation.
        media: taskMediaSchema,
        // Which files a hand-in may be, when files are allowed.
        fileTypes: fileTypesSchema,
        minutes: z.coerce.number().int().min(10, 'At least 10 minutes.').max(480, 'At most 8 hours a task.'),
      }),
    )
    .max(8, 'Up to eight tasks.'),
});

/** What the person asking may use, read fresh. */
async function accessFor(userId: string) {
  const member = await prisma.companyMember.findUnique({
    where: { userId },
    select: { access: true, role: { select: { permissions: true, isActive: true } } },
  });
  return member ? accessOf(member) : NO_ACCESS;
}

/** GET /api/company-app/overview */
companyAppRouter.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);
    const access = await accessFor(req.session.userId!);
    const o = await overview(companyId);
    // Numbers and names only from the areas this person can open.
    const zero = <T extends object>(x: T) => Object.fromEntries(Object.keys(x).map((k) => [k, 0])) as T;
    res.json({
      ...o,
      simulations: access.simulations === 'none' ? zero(o.simulations) : o.simulations,
      students: access.work === 'none' ? zero(o.students) : o.students,
      waiting: access.work === 'none' ? [] : o.waiting,
      access,
    });
  }),
);

/** GET /api/company-app/dashboard - the overview's charts: weeks of activity, where applicants stand, the week ahead. */
companyAppRouter.get(
  '/dashboard',
  asyncHandler(async (req, res) => {
    res.json(await dashboard(requireCompanyId(req), await accessFor(req.session.userId!)));
  }),
);

/** GET /api/company-app/today - what is waiting for the company, from the areas this person can open. */
companyAppRouter.get(
  '/today',
  asyncHandler(async (req, res) => {
    res.json(await hiringToday(requireCompanyId(req), await accessFor(req.session.userId!)));
  }),
);

/** GET /api/company-app/students - the work each student has shown the company, in a line each. */
companyAppRouter.get(
  '/students',
  asyncHandler(async (req, res) => {
    res.json({ work: await workByStudent(requireCompanyId(req)) });
  }),
);

/** GET /api/company-app/students/:id - one student: applications, work, interviews and offers. */
companyAppRouter.get(
  '/students/:id',
  asyncHandler(async (req, res) => {
    res.json(await companyStudent(requireCompanyId(req), id.parse(req.params.id), await accessFor(req.session.userId!)));
  }),
);

/** GET /api/company-app/simulations */
companyAppRouter.get(
  '/simulations',
  asyncHandler(async (req, res) => {
    res.json({ simulations: await listSimulations(requireCompanyId(req)) });
  }),
);

/** POST /api/company-app/simulations */
companyAppRouter.post(
  '/simulations',
  asyncHandler(async (req, res) => {
    const body = simulationSchema.parse(req.body);
    res.status(201).json(await createSimulation(requireCompanyId(req), req.session.userId!, body));
  }),
);

/** POST /api/company-app/uploads/cover - a simulation's cover picture; returns its address. */
companyAppRouter.post(
  '/uploads/cover',
  imageUpload.single('file'),
  asyncHandler(async (req, res) => {
    requireCompanyId(req);
    if (!req.file) throw badRequest('Choose a picture to upload.');
    res.status(201).json({ url: await saveTenantAsset('cover', req.file.buffer) });
  }),
);

/**
 * POST /api/company-app/uploads/media?kind=image|video - a picture or a video
 * for a simulation or one of its tasks; returns its address. Nothing changes
 * on the simulation until it is saved with that address.
 */
companyAppRouter.post(
  '/uploads/media',
  postMediaUpload.single('file'),
  asyncHandler(async (req, res) => {
    requireCompanyId(req);
    const kind = req.query.kind === 'video' ? 'video' : req.query.kind === 'image' ? 'photo' : null;
    if (!kind) throw badRequest('Upload a picture or a video.');
    if (!req.file) throw badRequest(kind === 'video' ? 'Choose a video to upload.' : 'Choose a picture to upload.');
    res.status(201).json({ url: await saveTenantAsset(kind, req.file.buffer) });
  }),
);

/** GET /api/company-app/simulations/:id */
companyAppRouter.get(
  '/simulations/:id',
  asyncHandler(async (req, res) => {
    res.json(await getSimulation(requireCompanyId(req), id.parse(req.params.id)));
  }),
);

/** GET /api/company-app/simulations/:id/analytics - who takes it, how far they get, how they do. */
companyAppRouter.get(
  '/simulations/:id/analytics',
  asyncHandler(async (req, res) => {
    res.json(await simulationAnalytics(requireCompanyId(req), id.parse(req.params.id)));
  }),
);

/** PUT /api/company-app/simulations/:id */
companyAppRouter.put(
  '/simulations/:id',
  asyncHandler(async (req, res) => {
    const body = simulationSchema.parse(req.body);
    res.json(await updateSimulation(requireCompanyId(req), id.parse(req.params.id), body));
  }),
);

/** DELETE /api/company-app/simulations/:id - a draft only. */
companyAppRouter.delete(
  '/simulations/:id',
  asyncHandler(async (req, res) => {
    await deleteSimulation(requireCompanyId(req), id.parse(req.params.id));
    res.json({ ok: true });
  }),
);

/** POST /api/company-app/simulations/:id/submit | withdraw | retire */
for (const [action, fn] of [
  ['submit', submitSimulation],
  ['withdraw', withdrawSimulation],
  ['retire', retireSimulation],
] as const) {
  companyAppRouter.post(
    `/simulations/:id/${action}`,
    asyncHandler(async (req, res) => {
      res.json(await fn(requireCompanyId(req), id.parse(req.params.id)));
    }),
  );
}

const decisionSchema = z.object({
  decision: z.enum(['approve', 'changes']),
  note: z.string().trim().max(2000).optional(),
});

/** GET /api/company-app/reviews - work handed in on this company's simulations. */
companyAppRouter.get(
  '/reviews',
  asyncHandler(async (req, res) => {
    res.json({ reviews: await workDesk(requireCompanyId(req)) });
  }),
);

/** POST /api/company-app/reviews/:runId  { decision, note? } */
companyAppRouter.post(
  '/reviews/:runId',
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);
    await companyReview(companyId, req.session.userId!, id.parse(req.params.runId), decisionSchema.parse(req.body));
    res.json({ reviews: await workDesk(companyId) });
  }),
);

/** GET /api/company-app/shared - verified work students chose to show this company. */
companyAppRouter.get(
  '/shared',
  asyncHandler(async (req, res) => {
    res.json({ shared: await sharedWithCompany(requireCompanyId(req)) });
  }),
);

/** GET /api/company-app/offers - every internship offer the company has made. */
companyAppRouter.get(
  '/offers',
  asyncHandler(async (req, res) => {
    res.json({ offers: await companyOffers(requireCompanyId(req)) });
  }),
);

/** POST /api/company-app/offers - offer a student who has shown the company their work an internship. */
companyAppRouter.post(
  '/offers',
  asyncHandler(async (req, res) => {
    const body = offerSchema.parse(req.body);
    res.status(201).json({ offers: await sendOffer(requireCompanyId(req), req.session.userId!, body) });
  }),
);

/** POST /api/company-app/offers/extend - more time to answer, for several offers at once. */
companyAppRouter.post(
  '/offers/extend',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        ids: z.array(id).min(1, 'Choose at least one offer.').max(500),
        respondBy: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date.').transform((d) => new Date(d)),
      })
      .parse(req.body);
    res.json(await extendOffers(requireCompanyId(req), body.ids, body.respondBy));
  }),
);

/** GET /api/company-app/offers/export.xlsx?ids=a,b - the chosen offers (or all) as a spreadsheet. The audit trail records it. */
companyAppRouter.get(
  '/offers/export.xlsx',
  asyncHandler(async (req, res) => {
    const q = z.object({ ids: z.string().max(20000).optional() }).parse(req.query);
    const ids = q.ids ? new Set(q.ids.split(',').filter(Boolean)) : null;
    const offers = (await companyOffers(requireCompanyId(req))).filter((o) => !ids || ids.has(o.id));

    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Offers', { views: [{ state: 'frozen', ySplit: 1 }] });
    sheet.columns = [
      { header: 'Student', key: 'name', width: 26 },
      { header: 'Email', key: 'email', width: 30 },
      { header: 'College or department', key: 'college', width: 34 },
      { header: 'Course', key: 'course', width: 22 },
      { header: 'Role', key: 'role', width: 26 },
      { header: 'Job or internship', key: 'kind', width: 14 },
      { header: 'Status', key: 'status', width: 22 },
      { header: 'Reply by', key: 'respondBy', width: 12 },
      { header: 'Joining', key: 'startsOn', width: 12 },
      { header: 'CTC a year', key: 'ctc', width: 12 },
      { header: 'Pay a month', key: 'stipend', width: 12 },
      { header: 'Sent by', key: 'sentBy', width: 20 },
      { header: 'Sent on', key: 'createdAt', width: 12 },
    ];
    sheet.getRow(1).font = { bold: true };
    const STATUS: Record<string, string> = { SENT: 'Waiting for an answer', ACCEPTED: 'Accepted', DECLINED: 'Declined', WITHDRAWN: 'Withdrawn', LAPSED: 'Reply date passed' };
    for (const o of offers) {
      sheet.addRow({
        name: o.student.name,
        email: o.student.email,
        college: o.student.college ?? '',
        course: o.student.course ?? '',
        role: o.role,
        kind: o.kind === 'JOB' ? 'Job' : 'Internship',
        status: STATUS[o.status] ?? o.status,
        respondBy: o.respondBy,
        startsOn: o.startsOn ?? '',
        ctc: o.ctc ?? '',
        stipend: o.stipend ?? '',
        sentBy: o.sentBy,
        createdAt: o.createdAt,
      });
    }
    for (const k of ['respondBy', 'startsOn', 'createdAt']) sheet.getColumn(k).numFmt = 'dd mmm yyyy';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Offers.xlsx"');
    res.send(Buffer.from(await wb.xlsx.writeBuffer()));
  }),
);

/** POST /api/company-app/offers/:id/withdraw */
companyAppRouter.post(
  '/offers/:id/withdraw',
  asyncHandler(async (req, res) => {
    res.json({ offers: await withdrawOffer(requireCompanyId(req), id.parse(req.params.id), req.session.userId!) });
  }),
);

/** GET /api/company-app/tests - test results students sent to this company. */
companyAppRouter.get(
  '/tests',
  asyncHandler(async (req, res) => {
    res.json({ tests: await sentTests(requireCompanyId(req)) });
  }),
);

/**
 * Apli.ai's check of a company's simulation before students see it:
 * /api/platform/simulations.
 */
export const simulationCheckRouter = Router();

simulationCheckRouter.use(requireRole('ADMIN'), requirePlatform);

/** GET /api/platform/simulations */
simulationCheckRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json({ simulations: await simulationsToCheck() });
  }),
);

/** POST /api/platform/simulations/:id  { decision, note? } */
simulationCheckRouter.post(
  '/:id',
  asyncHandler(async (req, res) => {
    await checkSimulation(id.parse(req.params.id), decisionSchema.parse(req.body));
    res.json({ simulations: await simulationsToCheck() });
  }),
);
