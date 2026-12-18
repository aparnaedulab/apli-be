import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireCandidateId, requireCompanyId, requireRole } from '../../middleware/auth.js';
import {
  LANGUAGES,
  MAX_CODE,
  addQuestion,
  closePad,
  listQuestions,
  openPad,
  openPadsForStudent,
  padsOfInvite,
  readPad,
  removeQuestion,
  setQuestion,
  writeCode,
  type Side,
} from './codePad.service.js';

/**
 * Coding pads in live interviews.
 *   /api/company/code-pads    - the interviewer: open, set the question, end; the question bank
 *   /api/candidate/code-pads  - the student: read and write their own
 * Who on a company may open these is the Interviews area, checked by path.
 */

const since = z.object({ since: z.coerce.number().int().min(0).optional() });
const write = z.object({
  code: z.string().max(MAX_CODE, 'That is more code than a pad holds.'),
  baseVersion: z.coerce.number().int().min(0),
  language: z.enum(LANGUAGES).optional(),
});

export const companyCodePadRouter = Router();
companyCodePadRouter.use(requireRole('COMPANY'));
const company = (req: Parameters<typeof requireCompanyId>[0]): Side => ({ kind: 'company', companyId: requireCompanyId(req), userId: req.session.userId! });

companyCodePadRouter.get(
  '/questions',
  asyncHandler(async (req, res) => {
    res.json({ questions: await listQuestions(requireCompanyId(req)), languages: LANGUAGES });
  }),
);

companyCodePadRouter.post(
  '/questions',
  asyncHandler(async (req, res) => {
    const body = z
      .object({
        title: z.string().trim().min(3, 'Give the question a short title.').max(160),
        prompt: z.string().trim().min(10, 'Write the question.').max(5000),
        starter: z.string().max(20_000).optional(),
        language: z.enum(LANGUAGES).optional(),
      })
      .parse(req.body);
    res.status(201).json({ question: await addQuestion(requireCompanyId(req), req.session.userId!, body) });
  }),
);

companyCodePadRouter.delete(
  '/questions/:id',
  asyncHandler(async (req, res) => {
    res.json(await removeQuestion(requireCompanyId(req), req.params.id!));
  }),
);

/** The pads on one interview. */
companyCodePadRouter.get(
  '/invites/:inviteId',
  asyncHandler(async (req, res) => {
    res.json({ pads: await padsOfInvite(requireCompanyId(req), req.params.inviteId!) });
  }),
);

/** Open the pad for the round the student is in (or get the one already open). */
companyCodePadRouter.post(
  '/invites/:inviteId',
  asyncHandler(async (req, res) => {
    res.status(201).json({ id: await openPad(requireCompanyId(req), req.params.inviteId!) });
  }),
);

companyCodePadRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await readPad(company(req), req.params.id!, since.parse(req.query).since));
  }),
);

companyCodePadRouter.put(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await writeCode(company(req), req.params.id!, write.parse(req.body)));
  }),
);

companyCodePadRouter.put(
  '/:id/question',
  asyncHandler(async (req, res) => {
    const body = z
      .object({ question: z.string().trim().max(5000), starter: z.string().max(20_000).optional(), language: z.enum(LANGUAGES).optional() })
      .parse(req.body);
    res.json(await setQuestion(requireCompanyId(req), req.session.userId!, req.params.id!, body));
  }),
);

companyCodePadRouter.post(
  '/:id/close',
  asyncHandler(async (req, res) => {
    res.json(await closePad(requireCompanyId(req), req.session.userId!, req.params.id!));
  }),
);

export const studentCodePadRouter = Router();
studentCodePadRouter.use(requireRole('CANDIDATE'));
const student = (req: Parameters<typeof requireCandidateId>[0]): Side => ({ kind: 'student', candidateId: requireCandidateId(req), userId: req.session.userId! });

/** Pads open for the student now. */
studentCodePadRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    res.json({ pads: await openPadsForStudent(requireCandidateId(req)) });
  }),
);

studentCodePadRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await readPad(student(req), req.params.id!, since.parse(req.query).since));
  }),
);

studentCodePadRouter.put(
  '/:id',
  asyncHandler(async (req, res) => {
    // The language is the interviewer's to set.
    const { code, baseVersion } = write.parse(req.body);
    res.json(await writeCode(student(req), req.params.id!, { code, baseVersion }));
  }),
);
