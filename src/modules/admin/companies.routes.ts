import { Router } from 'express';
import { z } from 'zod';
import { CompanyStatus, InviteKind, Prisma, RoleScope } from '@prisma/client';
import { usableRole } from '../roles/usableRole.js';
import { prisma } from '../../lib/prisma.js';
import { conflict, notFound } from '../../lib/errors.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireRole } from '../../middleware/auth.js';
import { platformWrites } from '../roles/platformWrites.js';
import { createInvite, inviteLinkFor } from '../invites/invite.service.js';
import {
  COMPANY_PUBLIC_SELECT,
  companyProfileSchema,
  toCompanyData,
} from '../company/company.schemas.js';
import { canPublish } from '../company/verification.js';
import { can } from '../roles/can.js';
import { decideChange } from '../company/registrationChange.js';
import { identityChecks } from '../company/identity.js';
import { answerList } from '../company/signupForm.js';
import { NEXT, withEntry, readLog } from '../company/reviewLog.js';
import { companyDecided, type DecisionStatus } from '../mail/emailEvents.js';
import { DEFAULT_RULES, ID_FORMATS, ID_FIELDS, getRules, resetRules, saveRules, effectiveFields } from '../company/registrationRules.js';

export const companiesRouter = Router();

companiesRouter.use(requireRole('ADMIN'));

// Companies are verified once and hire at every institution, so the record,
// the decision to let it publish, and who may act for it are the platform's.
companiesRouter.use(platformWrites);

/**
 * Operations entering a company it already trusts. Same fields a company fills
 * in for itself, but the result is verified on the spot - there is nobody to
 * review when the reviewer is the one typing.
 */
const createSchema = companyProfileSchema;

const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  invitedName: z.string().trim().max(120).optional().or(z.literal('')),
  /** Defaults to the owner: the first account a company gets. */
  roleId: z.string().trim().optional(),
});


/** A retired industry stays on the companies that have it, but cannot be chosen anew. */
async function assertIndustryUsable(id: string | undefined): Promise<void> {
  if (!id) return;
  const industry = await prisma.industry.findUnique({ where: { id } });
  if (!industry) throw notFound('That industry does not exist.');
  if (!industry.isActive) throw conflict(`${industry.name} has been retired and cannot be chosen.`);
}

/** What the company is told, in the words they should read it in. */
function decisionNotice(
  name: string,
  status: CompanyStatus,
  reason: string | undefined,
): { type: string; title: string; body: string } {
  switch (status) {
    case CompanyStatus.VERIFIED:
      return {
        type: 'company.verified',
        title: `${name} is verified`,
        body: 'You can publish roles now. Each one still goes to the colleges you choose for their approval.',
      };
    case CompanyStatus.REJECTED:
      return {
        type: 'company.rejected',
        title: 'Your registration was not approved',
        body: reason?.trim() || 'No reason was recorded.',
      };
    case CompanyStatus.SUSPENDED:
      return {
        type: 'company.suspended',
        title: `${name} has been suspended`,
        body: reason?.trim() || 'Published roles are hidden and no new ones can be posted.',
      };
    case CompanyStatus.ON_HOLD:
      return {
        type: 'company.on_hold',
        title: `${name} is on hold`,
        body: reason?.trim() || 'Apli.ai needs something from you before it can verify your company.',
      };
    case CompanyStatus.PENDING:
      return {
        type: 'company.pending',
        title: 'Your company is under review again',
        body: 'Publishing is paused until the review finishes.',
      };
  }
}

async function notifyAll(
  userIds: string[],
  notice: { type: string; title: string; body: string },
): Promise<void> {
  if (userIds.length === 0) return;
  await prisma.notification.createMany({
    data: userIds.map((userId) => ({
      userId,
      type: notice.type,
      title: notice.title,
      body: notice.body,
      link: '/company',
    })),
  });
}

/**
 * GET /api/admin/companies/registration-rules
 *
 * Which numbers each kind of business gives at sign-up and which checks run.
 * Declared before /:id so the path is not read as a company id.
 */
companiesRouter.get(
  '/registration-rules',
  can('company:read'),
  asyncHandler(async (_req, res) => {
    res.json({
      rules: await getRules(),
      defaults: DEFAULT_RULES,
      // What the code checks for each number, so the screen can say it.
      formats: Object.fromEntries(ID_FIELDS.map((f) => [f, { shape: ID_FORMATS[f].shape, hasPattern: Boolean(ID_FORMATS[f].pattern) }])),
    });
  }),
);

/** PUT /api/admin/companies/registration-rules - the super admin changes them. */
companiesRouter.put(
  '/registration-rules',
  can('settings:write'),
  asyncHandler(async (req, res) => {
    res.json({ rules: await saveRules(req.body, req.session.userId!) });
  }),
);

/** DELETE /api/admin/companies/registration-rules - back to the recommended rules. */
companiesRouter.delete(
  '/registration-rules',
  can('settings:write'),
  asyncHandler(async (_req, res) => {
    res.json({ rules: await resetRules() });
  }),
);

/**
 * GET /api/admin/companies?status=PENDING
 *
 * The queue and the directory are the same list read two ways, so a company
 * cannot be verified from one screen and still sit pending on another.
 * Companies that applied sort first: they are the ones waiting on a person.
 */
companiesRouter.get(
  '/',
  can('company:read'),
  asyncHandler(async (req, res) => {
    const status = z.nativeEnum(CompanyStatus).optional().parse(req.query.status || undefined);

    // A verified company asking to change what was verified is waiting on a
    // person just as much as a new sign-up, so it sits in the same queue.
    const asking = { registrationChange: { not: Prisma.DbNull } };
    const [companies, counts, changes] = await Promise.all([
      prisma.company.findMany({
        where: status === CompanyStatus.PENDING ? { OR: [{ status }, asking] } : status ? { status } : {},
        orderBy: [{ appliedAt: 'desc' }, { createdAt: 'desc' }],
        include: {
          _count: { select: { members: true, workSimulations: true } },
          industry: { select: { name: true } },
        },
      }),
      prisma.company.groupBy({ by: ['status'], _count: true }),
      prisma.company.count({ where: { ...asking, status: { not: CompanyStatus.PENDING } } }),
    ]);

    res.json({
      companies: companies.map((c) => ({
        id: c.id,
        name: c.name,
        website: c.website,
        status: c.status,
        isVerified: canPublish(c.status),
        industry: c.industry?.name ?? null,
        city: c.city,
        // A company asking to change what was verified waits on a person too.
        changeRequested: Boolean(c.registrationChange),
        // Sent back after being on hold: the reviewer reads what changed first.
        resent: readLog(c.reviewLog).at(-1)?.kind === 'resubmitted',
        lastMessage: c.rejectionReason,
        appliedAt: c.appliedAt,
        createdAt: c.createdAt,
        memberCount: c._count.members,
        simulationCount: c._count.workSimulations,
      })),
      // Drives the tab badges. Absent statuses read as zero.
      counts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
      // Verified (or other) companies asking to change their registration details.
      changes,
    });
  }),
);

/** POST /api/admin/companies */
companiesRouter.post(
  '/',
  can('company:write'),
  asyncHandler(async (req, res) => {
    const data = createSchema.parse(req.body);

    const clash = await prisma.company.findUnique({ where: { name: data.name } });
    if (clash) throw conflict('That company is already on the platform.');

    const company = await prisma.company.create({
      data: {
        ...toCompanyData(data),
        name: data.name,
        // Entered by the reviewer, so it is already reviewed. appliedAt stays
        // null: this company never applied, which is worth being able to tell
        // apart later.
        status: CompanyStatus.VERIFIED,
        reviewedAt: new Date(),
        reviewedById: req.session.userId!,
      },
      select: COMPANY_PUBLIC_SELECT,
    });

    res.status(201).json({ company });
  }),
);

/** GET /api/admin/companies/:id */
companiesRouter.get(
  '/:id',
  can('company:read'),
  asyncHandler(async (req, res) => {
    const company = await prisma.company.findUnique({
      where: { id: req.params.id },
      include: {
        members: {
          include: {
            user: { select: { id: true, fullName: true, email: true, isActive: true } },
            role: { select: { key: true, name: true } },
          },
          orderBy: { createdAt: 'asc' },
        },
        invites: {
          where: { acceptedAt: null, revokedAt: null },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            email: true,
            invitedName: true,
            expiresAt: true,
            role: { select: { id: true, name: true } },
          },
        },
        _count: { select: { workSimulations: true } },
        industry: { select: { id: true, name: true } },
      },
    });

    if (!company) throw notFound('No such company.');

    // Another company holding the same number is the clearest sign of a
    // copy; say which, so the reviewer can compare the two.
    const rules = await getRules();
    const type = rules.businessTypes.find((t) => t.key === company.businessType) ?? null;
    const ids = Object.fromEntries(ID_FIELDS.map((f) => [f, company[f]])) as Record<(typeof ID_FIELDS)[number], string | null>;
    const duplicates: { field: (typeof ID_FIELDS)[number] | 'pan-in-gstin'; name: string }[] = [];
    for (const f of ID_FIELDS) {
      if (!ids[f]) continue;
      const same = await prisma.company.findMany({ where: { [f]: ids[f], id: { not: company.id } }, select: { name: true } });
      duplicates.push(...same.map((c) => ({ field: f, name: c.name })));
    }
    const pan = ids.gstin?.slice(2, 12);
    if (pan) {
      const same = await prisma.company.findMany({
        where: { gstin: { contains: pan, not: ids.gstin! }, id: { not: company.id } },
        select: { name: true, gstin: true },
      });
      duplicates.push(...same.filter((c) => c.gstin?.slice(2, 12) === pan).map((c) => ({ field: 'pan-in-gstin' as const, name: c.name })));
    }
    const owner = company.members.find((m) => m.role.key === 'company.owner') ?? company.members[0];
    const checks = identityChecks({
      website: company.website,
      businessType: company.businessType,
      businessTypeName: type?.name ?? null,
      ids,
      required: type ? ID_FIELDS.filter((f) => effectiveFields(rules, type.fields)[f] === 'required') : [],
      foundedYear: company.foundedYear,
      ownerEmail: owner?.user.email ?? null,
      duplicates,
    });

    res.json({
      company: {
        ...company,
        checks,
        businessTypeName: type?.name ?? null,
        // Answers to questions the super admin added to the sign-up form.
        answers: answerList(rules.form, company.signupAnswers),
        // Every decision and resubmission, oldest first, and what may come next.
        reviewLog: readLog(company.reviewLog),
        nextStatuses: NEXT[company.status],
        // Flattened: the role is a row now, and a screen only needs its name
        // (to show) and its key (to find the owner).
        members: company.members.map(({ role, ...m }) => ({ ...m, roleName: role.name, roleKey: role.key })),
        isVerified: canPublish(company.status),
      },
    });
  }),
);

/**
 * PATCH /api/admin/companies/:id
 * Editing the profile. Deciding whether a company may publish is a separate
 * endpoint on purpose - a verification should never be something that happens
 * as a side effect of fixing a typo in an address.
 */
companiesRouter.patch(
  '/:id',
  can('company:write'),
  asyncHandler(async (req, res) => {
    const data = companyProfileSchema.partial().parse(req.body);

    const company = await prisma.company.findUnique({ where: { id: req.params.id } });
    if (!company) throw notFound('No such company.');

    if (data.name && data.name !== company.name) {
      const clash = await prisma.company.findUnique({ where: { name: data.name } });
      if (clash) throw conflict('Another company already has that name.');
    }
    if (data.industryId) await assertIndustryUsable(data.industryId);

    const updated = await prisma.company.update({
      where: { id: company.id },
      // One question, one answer: see the note on the company's own profile.
      data: {
        ...toCompanyData(data),
        ...(data.industryId ? { industryOther: null } : {}),
        ...(data.industryOther ? { industryId: null } : {}),
      },
      select: COMPANY_PUBLIC_SELECT,
    });

    res.json({ company: updated });
  }),
);

/**
 * POST /api/admin/companies/:id/decision
 *
 * The review itself. One endpoint for all four outcomes so that every change
 * of status records who decided and when, and so a rejection cannot be entered
 * without a reason - the company is going to be shown it.
 */
const decisionSchema = z
  .object({
    status: z.nativeEnum(CompanyStatus),
    /** The message the company is sent with this decision. */
    reason: z.string().trim().max(2000).optional().or(z.literal('')),
  })
  .refine((d) => !(d.status === CompanyStatus.REJECTED || d.status === CompanyStatus.ON_HOLD) || Boolean(d.reason?.trim()), {
    path: ['reason'],
    message: 'Write a message. The company is sent it, so say what they need to do or why.',
  });

companiesRouter.post(
  '/:id/decision',
  can('company:verify'),
  asyncHandler(async (req, res) => {
    const { status, reason } = decisionSchema.parse(req.body);
    const message = reason?.trim() || null;

    const company = await prisma.company.findUnique({
      where: { id: req.params.id },
      select: { id: true, name: true, status: true, reviewLog: true },
    });
    if (!company) throw notFound('No such company.');
    if (company.status === status) {
      throw conflict(`That company is already ${status.toLowerCase().replace('_', ' ')}.`);
    }
    if (!NEXT[company.status].includes(status)) {
      throw conflict(`A company that is ${company.status.toLowerCase().replace('_', ' ')} cannot be moved to ${status.toLowerCase().replace('_', ' ')}.`);
    }
    if (status === CompanyStatus.PENDING) throw conflict('Put the company on hold instead, with a message.');

    const reviewer = await prisma.user.findUnique({ where: { id: req.session.userId! }, select: { fullName: true } });

    const updated = await prisma.company.update({
      where: { id: company.id },
      data: {
        status,
        reviewedAt: new Date(),
        reviewedById: req.session.userId!,
        // The message that goes with the company's current status: why it was
        // rejected, suspended or held. Verifying clears it, so an old refusal
        // never sits on a verified record.
        rejectionReason: status === CompanyStatus.VERIFIED ? null : message,
        reviewLog: withEntry(company.reviewLog, {
          kind: 'decision',
          byName: reviewer?.fullName ?? 'Apli.ai',
          status,
          message,
        }),
      },
      select: COMPANY_PUBLIC_SELECT,
    });

    // Everyone at the company hears about it, not just whoever signed up.
    const members = await prisma.companyMember.findMany({
      where: { companyId: company.id, user: { isActive: true } },
      select: { userId: true, user: { select: { email: true } } },
    });
    await notifyAll(
      members.map((m) => m.userId),
      decisionNotice(company.name, status, message ?? undefined),
    );
    // And by email, as set under Admin -> Email. Not awaited.
    void companyDecided({
      companyId: company.id,
      companyName: company.name,
      status: status as DecisionStatus,
      reinstated: status === CompanyStatus.VERIFIED && company.status === CompanyStatus.SUSPENDED,
      message,
      to: members.map((m) => m.user.email),
    }).catch((err) => console.error('[email-event] company.decision', err));

    res.json({ company: updated });
  }),
);

/**
 * POST /api/admin/companies/:id/registration-change { approve, note? }
 *
 * The company asked to change what was verified; the team accepts it (the new
 * details replace the old) or declines it with a reason.
 */
companiesRouter.post(
  '/:id/registration-change',
  can('company:verify'),
  asyncHandler(async (req, res) => {
    const { approve, note } = z.object({ approve: z.boolean(), note: z.string().trim().max(1000).optional() }).parse(req.body);
    res.json(await decideChange(req.params.id!, approve, note));
  }),
);

/** POST /api/admin/companies/:id/invites — invite the first recruiter */
companiesRouter.post(
  '/:id/invites',
  can('login:manage'),
  asyncHandler(async (req, res) => {
    const companyId = req.params.id!;
    const data = inviteSchema.parse(req.body);
    const role = await usableRole(data.roleId, RoleScope.COMPANY);

    const company = await prisma.company.findUnique({ where: { id: companyId } });
    if (!company) throw notFound('No such company.');

    const { invite, token } = await createInvite({
      kind: InviteKind.COMPANY_MEMBER,
      email: data.email,
      invitedName: data.invitedName ? data.invitedName : undefined,
      companyId,
      roleId: role.id,
      sentById: req.session.userId!,
    });

    res.status(201).json({
      invite: {
        id: invite.id,
        email: invite.email,
        invitedName: invite.invitedName,
        role: { id: role.id, name: role.name },
        expiresAt: invite.expiresAt,
      },
      link: inviteLinkFor(token),
    });
  }),
);

/** DELETE /api/admin/companies/:id/invites/:inviteId */
companiesRouter.delete(
  '/:id/invites/:inviteId',
  can('login:manage'),
  asyncHandler(async (req, res) => {
    const { id: companyId, inviteId } = req.params;

    const result = await prisma.invite.updateMany({
      where: { id: inviteId, companyId, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });

    if (result.count === 0) throw notFound('No pending invitation to cancel.');
    res.status(204).end();
  }),
);
