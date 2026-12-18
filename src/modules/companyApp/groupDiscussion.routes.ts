import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireCompanyId, requireRole } from '../../middleware/auth.js';
import {
  CRITERIA,
  MAX_SEATS,
  MIN_SEATS,
  cancelDiscussion,
  changeDiscussion,
  decideDiscussion,
  getDiscussion,
  listDiscussions,
  planDiscussion,
  readyForDiscussion,
  saveMarks,
} from './groupDiscussion.service.js';

/**
 * Company-side group discussions: /api/company/group-discussions
 *
 * Who may open these is the Interviews area, checked by path like the rest
 * of the interview routes.
 */
export const groupDiscussionRouter = Router();
groupDiscussionRouter.use(requireRole('COMPANY'));

const sitting = z
  .object({
    topic: z.string().trim().min(5, 'Write the topic.').max(2000),
    startsAt: z.coerce.date({ errorMap: () => ({ message: 'Pick a date and time.' }) }),
    durationMin: z.coerce.number().int().min(5).max(180).default(20),
    isOnline: z.boolean(),
    place: z.string().trim().max(1000).optional(),
    note: z.string().trim().max(400).optional(),
  })
  .refine((s) => !s.isOnline || !s.place || /^https?:\/\//i.test(s.place), { path: ['place'], message: 'A meeting link starts with https://' })
  .refine((s) => s.isOnline || (s.place?.length ?? 0) >= 5, { path: ['place'], message: 'Give the address.' });

/** GET / - every sitting, and who is ready for one, round by round. */
groupDiscussionRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);
    const [discussions, rounds] = await Promise.all([listDiscussions(companyId), readyForDiscussion(companyId)]);
    res.json({ discussions, rounds, criteria: CRITERIA, minSeats: MIN_SEATS, maxSeats: MAX_SEATS });
  }),
);

groupDiscussionRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);
    const body = z
      .object({ processId: z.string().min(1), roundOrder: z.coerce.number().int().min(1), inviteIds: z.array(z.string().min(1)).max(50) })
      .and(sitting)
      .parse(req.body);
    res.status(201).json({ discussion: await planDiscussion(companyId, req.session.userId!, body) });
  }),
);

groupDiscussionRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json({ discussion: await getDiscussion(requireCompanyId(req), req.params.id!) });
  }),
);

groupDiscussionRouter.put(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json({ discussion: await changeDiscussion(requireCompanyId(req), req.params.id!, sitting.parse(req.body)) });
  }),
);

const mark = z.coerce.number().int().min(1).max(5);
groupDiscussionRouter.put(
  '/:id/marks',
  asyncHandler(async (req, res) => {
    const { marks } = z
      .object({
        marks: z
          .array(
            z.object({
              inviteId: z.string().min(1),
              scores: z.object(Object.fromEntries(CRITERIA.map((c) => [c.key, mark.optional()])) as Record<string, z.ZodOptional<typeof mark>>),
              notes: z.string().trim().max(2000).optional(),
            }),
          )
          .max(MAX_SEATS),
      })
      .parse(req.body);
    res.json({ discussion: await saveMarks(requireCompanyId(req), req.params.id!, marks) });
  }),
);

groupDiscussionRouter.post(
  '/:id/results',
  asyncHandler(async (req, res) => {
    const { results } = z
      .object({ results: z.array(z.object({ inviteId: z.string().min(1), outcome: z.enum(['PASSED', 'FAILED']) })).max(MAX_SEATS) })
      .parse(req.body);
    res.json(await decideDiscussion(requireCompanyId(req), req.params.id!, results));
  }),
);

groupDiscussionRouter.delete(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await cancelDiscussion(requireCompanyId(req), req.params.id!));
  }),
);
