import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { notFound } from '../../lib/errors.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireCompanyId, requireRole } from '../../middleware/auth.js';
import { can } from '../roles/can.js';
import { companyRegistrationSchema } from './company.schemas.js';
import { getRules, ID_FIELDS, publicRules } from './registrationRules.js';
import { readLog } from './reviewLog.js';
import { resubmitSignup } from './registration.service.js';
import { companyResubmitted } from '../mail/emailEvents.js';

/**
 * A company's own sign-up, as Apli.ai reviews it.
 *
 * GET shows where the review stands: the status, the message Apli.ai sent,
 * the whole back-and-forth, and the details as they were sent - with the
 * same form rules sign-up uses, so the page can show the same fields.
 *
 * PUT is only for a company on hold: it sends the fixed details back to the
 * review queue.
 */
export const signupReviewRouter = Router();

signupReviewRouter.use(requireRole('COMPANY'));

signupReviewRouter.get(
  '/',
  // The people who may fix the sign-up are the ones who may edit the company.
  can('company:profile'),
  asyncHandler(async (req, res) => {
    const company = await prisma.company.findUnique({ where: { id: requireCompanyId(req) } });
    if (!company) throw notFound('Your company could not be found.');
    const [rules, industries] = await Promise.all([
      getRules(),
      prisma.industry.findMany({ where: { isActive: true }, orderBy: { name: 'asc' }, select: { id: true, name: true } }),
    ]);
    res.json({
      status: company.status,
      message: company.rejectionReason,
      log: readLog(company.reviewLog),
      values: {
        name: company.name,
        legalName: company.legalName,
        industryId: company.industryId,
        industryOther: company.industryOther,
        sizeBand: company.sizeBand,
        foundedYear: company.foundedYear,
        businessType: company.businessType,
        website: company.website,
        city: company.city,
        address: company.address,
        ...Object.fromEntries(ID_FIELDS.map((f) => [f, company[f]])),
      },
      answers: company.signupAnswers ?? {},
      registration: publicRules(rules),
      industries,
    });
  }),
);

/** Blank values arrive as null from the page that read them; they mean "not given". */
const dropNulls = (v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null)) : v;

const resubmitSchema = z.object({
  company: z.preprocess(dropNulls, companyRegistrationSchema),
  answers: z.record(z.union([z.string().max(5000), z.number(), z.boolean(), z.null()])).optional(),
  note: z.string().trim().max(1000).optional(),
});

signupReviewRouter.put(
  '/',
  can('company:profile'),
  asyncHandler(async (req, res) => {
    const body = resubmitSchema.parse(req.body);
    const out = await resubmitSignup(requireCompanyId(req), req.session.userId!, body);
    // The super admins hear it is back; the company gets a receipt. Not awaited.
    void companyResubmitted({
      companyId: out.company.id,
      companyName: out.company.name,
      personName: out.person?.fullName ?? 'Someone at the company',
      personEmail: out.person?.email ?? '',
      note: out.note,
      changed: out.changed,
    }).catch((err) => console.error('[email-event] company.resubmitted', err));
    res.json({ status: out.company.status, changed: out.changed });
  }),
);
