import { Router } from 'express';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireCandidateId, requireCompanyId, requireRole } from '../../middleware/auth.js';
import { attendance, beat, callState, discussionAttendance, discussionCallState, joinCall, joinDiscussionCall, type CallSide } from './call.service.js';

/**
 * Live video in interviews.
 *   /api/company/calls    - the interviewer: whether the call is open, come in, attendance
 *   /api/candidate/calls  - the student: whether the call is open, come in
 * Who on a company may come in is the Interviews area, checked by path.
 */

type Req = Parameters<typeof requireCompanyId>[0];
const company = (req: Req): CallSide => ({ kind: 'COMPANY', companyId: requireCompanyId(req), userId: req.session.userId! });
const student = (req: Req): CallSide => ({ kind: 'STUDENT', candidateId: requireCandidateId(req), userId: req.session.userId! });

function routes(side: (req: Req) => CallSide) {
  const r = Router();
  r.get(
    '/invites/:inviteId',
    asyncHandler(async (req, res) => {
      res.json(await callState(side(req), req.params.inviteId!));
    }),
  );
  r.post(
    '/invites/:inviteId/join',
    asyncHandler(async (req, res) => {
      res.json(await joinCall(side(req), req.params.inviteId!));
    }),
  );
  r.post(
    '/visits/:visitId',
    asyncHandler(async (req, res) => {
      res.json(await beat(req.session.userId!, req.params.visitId!, req.body?.left === true));
    }),
  );
  return r;
}

export const companyCallRouter = Router();
companyCallRouter.use(requireRole('COMPANY'));
companyCallRouter.get(
  '/invites/:inviteId/attendance',
  asyncHandler(async (req, res) => {
    res.json({ visits: await attendance(requireCompanyId(req), req.params.inviteId!) });
  }),
);
/** A group discussion sitting's call: one room for the panel and every student in it. */
const companyOnly = (req: Req) => company(req) as Extract<CallSide, { kind: 'COMPANY' }>;
companyCallRouter.get(
  '/discussions/:id',
  asyncHandler(async (req, res) => {
    res.json(await discussionCallState(companyOnly(req), req.params.id!));
  }),
);
companyCallRouter.post(
  '/discussions/:id/join',
  asyncHandler(async (req, res) => {
    res.json(await joinDiscussionCall(companyOnly(req), req.params.id!));
  }),
);
companyCallRouter.get(
  '/discussions/:id/attendance',
  asyncHandler(async (req, res) => {
    res.json(await discussionAttendance(requireCompanyId(req), req.params.id!));
  }),
);
companyCallRouter.use(routes(company));

export const studentCallRouter = Router();
studentCallRouter.use(requireRole('CANDIDATE'));
studentCallRouter.use(routes(student));
