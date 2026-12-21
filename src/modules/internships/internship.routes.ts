import { Router, type Request, type Response } from 'express';
import { issueLetter, letterPdf } from './letter.js';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { currentScope, requireCandidateId, requireCollegeId, requireRole } from '../../middleware/auth.js';
import { prisma } from '../../lib/prisma.js';
import { requireModule } from '../tenants/tenant.context.js';
import { can } from '../roles/can.js';
import {
  addLog,
  collegeSummary,
  complete,
  decide,
  editLog,
  editProposal,
  getForCollege,
  importable,
  importFromApplication,
  listForCollege,
  listMine,
  markAbc,
  propose,
  reissueMentorLink,
  reviewLog,
  reviewPreview,
  setCredits,
  submitReview,
  withdraw,
} from './internship.service.js';
import {
  EVAL_AREAS,
  addEvaluation,
  addMilestone,
  assignFacultyMentor,
  assignFacultyMentorMany,
  collegeMentors,
  mentorReviewLog,
  mentorScope,
  removeMilestone,
  reviewMilestone,
  submitMilestone,
} from './mentoring.js';

/**
 * NEP internships.
 *
 * Three doors, fenced differently:
 *   /review/:token  - public: the mentor has no account, and the token is the
 *                     credential. Rate-limited, and each link works once.
 *   /mine           - the student, where their institution has the module.
 *   /college        - the placement cell, only ever its own college's rows.
 *   /mentor         - a faculty mentor, only ever the internships assigned to them.
 */
export const internshipRouter = Router();

/* --- the mentor's link (public) ---------------------------------------------- */

const reviewRouter = Router();

const reviewLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_ATTEMPTS', message: 'Too many attempts. Try again shortly.' } },
});

reviewRouter.use(reviewLimiter);

/** GET /api/internships/review/:token - what the mentor is being asked about. */
reviewRouter.get(
  '/:token',
  asyncHandler(async (req, res) => {
    res.json({ internship: await reviewPreview(req.params.token!) });
  }),
);

const evaluationSchema = z.object({
  score: z.number().int().min(1, 'Choose a score from 1 to 5.').max(5, 'Choose a score from 1 to 5.'),
  note: z.string().trim().min(10, 'A sentence or two, please - the college reads this.').max(2000),
});

/** POST /api/internships/review/:token - the one evaluation this link accepts. */
reviewRouter.post(
  '/:token',
  asyncHandler(async (req, res) => {
    await submitReview(req.params.token!, evaluationSchema.parse(req.body));
    res.status(201).json({ ok: true });
  }),
);

internshipRouter.use('/review', reviewRouter);

/* --- the student --------------------------------------------------------------- */

const mine = Router();
mine.use(requireRole('CANDIDATE'), requireModule('compliance.internships'));

const date = z.coerce.date({ invalid_type_error: 'Enter a date.' });
const blank = (max: number) => z.string().trim().max(max).optional().or(z.literal(''));

const proposalSchema = z.object({
  organisation: z.string().trim().min(2, 'Where is the internship?').max(200),
  role: z.string().trim().min(2, 'What is the role?').max(200),
  mode: blank(40),
  startDate: date,
  endDate: date,
  hoursPerWeek: z.number().int().min(1).max(60).optional(),
  mentorName: blank(120),
  mentorEmail: z.string().trim().toLowerCase().email('Enter the mentor’s work email.').optional().or(z.literal('')),
});

const logSchema = z.object({
  weekOf: date,
  hours: z.number().int().min(1, 'At least an hour.').max(80, 'More than 80 hours in a week is not a log, it is a typo.'),
  summary: z.string().trim().min(20, 'Say what you did - two or three sentences.').max(3000),
  daysPresent: z.number().int().min(0).max(7, 'A week has seven days.').optional(),
});

const milestoneSchema = z.object({
  title: z.string().trim().min(3, 'Name the milestone.').max(200),
  dueDate: z.coerce.date({ invalid_type_error: 'Enter a date.' }),
});
const note = (min: number, max: number, message: string) => z.string().trim().min(min, message).max(max);

async function studentScope(req: Request) {
  const candidateId = requireCandidateId(req);
  const c = await prisma.candidate.findUniqueOrThrow({ where: { id: candidateId }, select: { collegeId: true } });
  return { candidateId, collegeId: c.collegeId, tenantId: req.session.tenantId ?? null };
}

/** GET /api/internships/mine - my internships, and offers I could add as one. */
mine.get(
  '/',
  asyncHandler(async (req, res) => {
    const candidateId = requireCandidateId(req);
    const [internships, offers] = await Promise.all([listMine(candidateId), importable(candidateId)]);
    res.json({ internships, importable: offers });
  }),
);

/** GET /api/internships/mine/:id/letter.pdf - my completion letter, once the college has issued it. */
mine.get(
  '/:id/letter.pdf',
  asyncHandler(async (req, res) => {
    sendPdf(res, await letterPdf(req.params.id!, { candidateId: requireCandidateId(req) }));
  }),
);

function sendPdf(res: Response, pdf: { file: Buffer; name: string }) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${pdf.name}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(pdf.file);
}

/** POST /api/internships/mine - propose one. */
mine.post(
  '/',
  asyncHandler(async (req, res) => {
    const scope = await studentScope(req);
    const i = await propose(scope.candidateId, scope, proposalSchema.parse(req.body));
    res.status(201).json({ internship: i.id });
  }),
);

/** POST /api/internships/mine/import/:applicationId - an accepted internship offer, in one click. */
mine.post(
  '/import/:applicationId',
  asyncHandler(async (req, res) => {
    const scope = await studentScope(req);
    const i = await importFromApplication(scope.candidateId, scope, req.params.applicationId!);
    res.status(201).json({ internship: i.id });
  }),
);

/** PUT /api/internships/mine/:id - change a proposal the college has not decided on. */
mine.put(
  '/:id',
  asyncHandler(async (req, res) => {
    await editProposal(requireCandidateId(req), req.params.id!, proposalSchema.parse(req.body));
    res.json({ internships: await listMine(requireCandidateId(req)) });
  }),
);

/** POST /api/internships/mine/:id/withdraw */
mine.post(
  '/:id/withdraw',
  asyncHandler(async (req, res) => {
    await withdraw(requireCandidateId(req), req.params.id!);
    res.json({ internships: await listMine(requireCandidateId(req)) });
  }),
);

/** POST /api/internships/mine/:id/logs - one week's work. */
mine.post(
  '/:id/logs',
  asyncHandler(async (req, res) => {
    await addLog(requireCandidateId(req), req.params.id!, logSchema.parse(req.body));
    res.status(201).json({ internships: await listMine(requireCandidateId(req)) });
  }),
);

/** PUT /api/internships/mine/:id/logs/:logId - correct a week the college has not read yet. */
mine.put(
  '/:id/logs/:logId',
  asyncHandler(async (req, res) => {
    await editLog(requireCandidateId(req), req.params.id!, req.params.logId!, logSchema.omit({ weekOf: true }).parse(req.body));
    res.json({ internships: await listMine(requireCandidateId(req)) });
  }),
);

/** POST /api/internships/mine/:id/milestones/:milestoneId/submit - hand a milestone in. */
mine.post(
  '/:id/milestones/:milestoneId/submit',
  asyncHandler(async (req, res) => {
    const input = z.object({ note: note(10, 3000, 'Say what you handed in - a line or two, and a link if there is one.') }).parse(req.body);
    await submitMilestone(requireCandidateId(req), req.params.id!, req.params.milestoneId!, input.note);
    res.json({ internships: await listMine(requireCandidateId(req)) });
  }),
);

internshipRouter.use('/mine', mine);

/* --- the college ------------------------------------------------------------------ */

const college = Router();
college.use(requireRole('CAMPUS'), requireModule('compliance.internships'));

const queueSchema = z.enum(['to_approve', 'ongoing', 'to_evaluate', 'completed', 'closed', 'all']).default('all');
const credits = z.number().min(0.5, 'At least half a credit.').max(40).multipleOf(0.5, 'Use whole or half credits.');

/** GET /api/internships/college?queue= - the queue, and the numbers above it. */
college.get(
  '/',
  can('student:read'),
  asyncHandler(async (req, res) => {
    const collegeId = requireCollegeId(req);
    const queue = queueSchema.parse(req.query.queue || undefined);
    const [internships, summary] = await Promise.all([listForCollege(collegeId, queue), collegeSummary(collegeId)]);
    res.json({ internships, summary });
  }),
);

/** GET /api/internships/college/mentors - the college's team, who can be made faculty mentors. */
college.get(
  '/mentors',
  can('student:read'),
  asyncHandler(async (req, res) => {
    res.json({ mentors: await collegeMentors(requireCollegeId(req)) });
  }),
);

/** GET /api/internships/college/:id */
college.get(
  '/:id',
  can('student:read'),
  asyncHandler(async (req, res) => {
    res.json({ internship: await getForCollege(requireCollegeId(req), req.params.id!) });
  }),
);

/** POST /api/internships/college/:id/decision - approve (with credits) or reject (with a reason). */
college.post(
  '/:id/decision',
  can('student:verify'),
  asyncHandler(async (req, res) => {
    const input = z
      .object({ approve: z.boolean(), note: z.string().trim().max(1000).optional(), credits: credits.optional() })
      .parse(req.body);
    res.json(await decide(requireCollegeId(req), req.params.id!, input));
  }),
);

/** POST /api/internships/college/:id/mentor-link - a fresh evaluation link; the old one stops working. */
college.post(
  '/:id/mentor-link',
  can('student:verify'),
  asyncHandler(async (req, res) => {
    res.json({ mentor: await reissueMentorLink(requireCollegeId(req), req.params.id!) });
  }),
);

/** POST /api/internships/college/:id/logs/:logId/review */
college.post(
  '/:id/logs/:logId/review',
  can('student:verify'),
  asyncHandler(async (req, res) => {
    const { note } = z.object({ note: z.string().trim().max(1000).optional() }).parse(req.body);
    res.json({ internship: await reviewLog(requireCollegeId(req), req.params.id!, req.params.logId!, note) });
  }),
);

/** PUT /api/internships/college/:id/credits */
college.put(
  '/:id/credits',
  can('student:verify'),
  asyncHandler(async (req, res) => {
    const input = z.object({ credits }).parse(req.body);
    res.json({ internship: await setCredits(requireCollegeId(req), req.params.id!, input.credits) });
  }),
);

/** POST /api/internships/college/:id/complete */
college.post(
  '/:id/complete',
  can('student:verify'),
  asyncHandler(async (req, res) => {
    const input = z
      .object({
        certificateUrl: z
          .string()
          .trim()
          .max(500)
          .regex(/^https:\/\/\S+$/i, 'Paste a link starting with https://')
          .optional()
          .or(z.literal('')),
      })
      .parse(req.body);
    res.json({ internship: await complete(requireCollegeId(req), req.params.id!, input) });
  }),
);

/** POST /api/internships/college/:id/letter - issue the completion letter (once; again returns the same). */
college.post(
  '/:id/letter',
  can('student:verify'),
  asyncHandler(async (req, res) => {
    const letter = await issueLetter(requireCollegeId(req), req.params.id!, req.session.userId!);
    res.json({ letter, internship: await getForCollege(requireCollegeId(req), req.params.id!) });
  }),
);

/** GET /api/internships/college/:id/letter.pdf */
college.get(
  '/:id/letter.pdf',
  can('student:read'),
  asyncHandler(async (req, res) => {
    sendPdf(res, await letterPdf(req.params.id!, { collegeId: requireCollegeId(req) }));
  }),
);

/** POST /api/internships/college/:id/abc - the college confirming it sent the credits to ABC. */
college.post(
  '/:id/abc',
  can('student:verify'),
  asyncHandler(async (req, res) => {
    const input = z.object({ at: z.coerce.date().optional() }).parse(req.body);
    res.json({ internship: await markAbc(requireCollegeId(req), req.params.id!, input.at ?? new Date()) });
  }),
);

/** PUT /api/internships/college/faculty-mentor { internshipIds, userId } - one mentor for many at once. */
college.put(
  '/faculty-mentor',
  can('student:verify'),
  asyncHandler(async (req, res) => {
    const input = z.object({ internshipIds: z.array(z.string().min(1)).min(1).max(500), userId: z.string().min(1).nullable() }).parse(req.body);
    const changed = await assignFacultyMentorMany(requireCollegeId(req), input.internshipIds, input.userId);
    res.json({ changed });
  }),
);

/** PUT /api/internships/college/:id/faculty-mentor - assign (or clear) the faculty mentor. */
college.put(
  '/:id/faculty-mentor',
  can('student:verify'),
  asyncHandler(async (req, res) => {
    const input = z.object({ userId: z.string().min(1).nullable() }).parse(req.body);
    const collegeId = requireCollegeId(req);
    await assignFacultyMentor(collegeId, req.params.id!, input.userId);
    res.json({ internship: await getForCollege(collegeId, req.params.id!) });
  }),
);

/** POST /api/internships/college/:id/milestones */
college.post(
  '/:id/milestones',
  can('student:verify'),
  asyncHandler(async (req, res) => {
    const collegeId = requireCollegeId(req);
    await addMilestone({ collegeId }, req.params.id!, milestoneSchema.parse(req.body));
    res.status(201).json({ internship: await getForCollege(collegeId, req.params.id!) });
  }),
);

/** DELETE /api/internships/college/:id/milestones/:milestoneId */
college.delete(
  '/:id/milestones/:milestoneId',
  can('student:verify'),
  asyncHandler(async (req, res) => {
    const collegeId = requireCollegeId(req);
    await removeMilestone({ collegeId }, req.params.id!, req.params.milestoneId!);
    res.json({ internship: await getForCollege(collegeId, req.params.id!) });
  }),
);

internshipRouter.use('/college', college);

/* --- the faculty mentor ------------------------------------------------------------ */

const mentor = Router();
mentor.use(requireRole('CAMPUS'), requireModule('compliance.internships'), can('internship:mentor'));

/** Who is asking, and the internships they may see: only those assigned to them, at their college. */
function asMentor(req: Request) {
  const { userId } = currentScope(req);
  const collegeId = requireCollegeId(req);
  return { userId, collegeId, scope: mentorScope(userId, collegeId) };
}

const scoresSchema = z.object(
  Object.fromEntries(EVAL_AREAS.map((a) => [a, z.number().int().min(1, 'Rate each area 1 to 5.').max(5, 'Rate each area 1 to 5.')])) as Record<
    (typeof EVAL_AREAS)[number],
    z.ZodNumber
  >,
);

/** GET /api/internships/mentor - my mentees. */
mentor.get(
  '/',
  asyncHandler(async (req, res) => {
    const { collegeId, scope } = asMentor(req);
    res.json({ internships: await listForCollege(collegeId, 'all', scope) });
  }),
);

/** GET /api/internships/mentor/:id */
mentor.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const { collegeId, scope } = asMentor(req);
    res.json({ internship: await getForCollege(collegeId, req.params.id!, scope) });
  }),
);

/** POST /api/internships/mentor/:id/logs/:logId/review - mark a week read, with a note. */
mentor.post(
  '/:id/logs/:logId/review',
  asyncHandler(async (req, res) => {
    const { userId, collegeId, scope } = asMentor(req);
    const { note: text } = z.object({ note: z.string().trim().max(1000).optional() }).parse(req.body);
    await mentorReviewLog(userId, collegeId, req.params.id!, req.params.logId!, text);
    res.json({ internship: await getForCollege(collegeId, req.params.id!, scope) });
  }),
);

/** POST /api/internships/mentor/:id/milestones - set a milestone. */
mentor.post(
  '/:id/milestones',
  asyncHandler(async (req, res) => {
    const { collegeId, scope } = asMentor(req);
    await addMilestone(scope, req.params.id!, milestoneSchema.parse(req.body));
    res.status(201).json({ internship: await getForCollege(collegeId, req.params.id!, scope) });
  }),
);

/** DELETE /api/internships/mentor/:id/milestones/:milestoneId */
mentor.delete(
  '/:id/milestones/:milestoneId',
  asyncHandler(async (req, res) => {
    const { collegeId, scope } = asMentor(req);
    await removeMilestone(scope, req.params.id!, req.params.milestoneId!);
    res.json({ internship: await getForCollege(collegeId, req.params.id!, scope) });
  }),
);

/** POST /api/internships/mentor/:id/milestones/:milestoneId/review - accept it, or send it back with what to change. */
mentor.post(
  '/:id/milestones/:milestoneId/review',
  asyncHandler(async (req, res) => {
    const { userId, collegeId, scope } = asMentor(req);
    const input = z.object({ accept: z.boolean(), feedback: z.string().trim().max(2000).optional() }).parse(req.body);
    await reviewMilestone(userId, collegeId, req.params.id!, req.params.milestoneId!, input);
    res.json({ internship: await getForCollege(collegeId, req.params.id!, scope) });
  }),
);

/** POST /api/internships/mentor/:id/evaluations - a periodic evaluation. */
mentor.post(
  '/:id/evaluations',
  asyncHandler(async (req, res) => {
    const { userId, collegeId, scope } = asMentor(req);
    const input = z
      .object({ scores: scoresSchema, note: note(20, 3000, 'Write a few sentences - the student and the college read this.') })
      .parse(req.body);
    await addEvaluation(userId, collegeId, req.params.id!, input);
    res.status(201).json({ internship: await getForCollege(collegeId, req.params.id!, scope) });
  }),
);

internshipRouter.use('/mentor', mentor);

