import { Router } from 'express';
import { z } from 'zod';
import { InviteKind, Prisma, RoleScope } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireCompanyId, requireRole } from '../../middleware/auth.js';
import { createInvite, inviteLinkFor } from '../invites/invite.service.js';
import { COMPANY_PUBLIC_SELECT, companyProfileSchema, photosOf, toCompanyData } from './company.schemas.js';
import { saveTenantAsset } from '../tenants/assets.js';
import { imageUpload } from '../../lib/upload.js';
import { canPublish, statusExplanation } from './verification.js';
import { can, permissionsFor } from '../roles/can.js';
import { AREAS, accessOf, accessSchema, atLeast, hasOwnerTitle, isOwner, memberRole, OWNER_ROLE_KEY, type Access } from './memberAccess.js';
import { changeSchema, requestChange, withdrawChange } from './registrationChange.js';

export const companyRouter = Router();

companyRouter.use(requireRole('COMPANY'));

/**
 * Only an owner may change the company or its team. Recruiters and
 * interviewers can do the hiring work but not restructure the account.
 */
async function companyOf(userId: string): Promise<string> {
  const member = await prisma.companyMember.findUnique({ where: { userId } });
  if (!member) throw forbidden('This account is not linked to a company.');
  return member.companyId;
}

/**
 * The role being handed out has to be a company role, and still in use. Without
 * this a company could invite somebody into an operations role by posting its
 * id.
 */
async function usableCompanyRole(roleId: string) {
  const role = await prisma.platformRole.findUnique({ where: { id: roleId } });
  if (!role || role.scope !== RoleScope.COMPANY) throw notFound('No such company role.');
  if (!role.isActive) throw conflict(`${role.name} has been retired and cannot be given out.`);
  return role;
}

const GOVERNED_BY = { role: { select: { key: true, permissions: true, isActive: true } } } as const;

/**
 * How many other Owners are left.
 *
 * Counted from what they may do rather than from a role name: a company may
 * have had its Owner role renamed. What matters is that somebody is left who
 * holds everything, or the company is locked out of its own account for good.
 */
async function otherOwnersAt(companyId: string, exceptId: string): Promise<number> {
  const members = await prisma.companyMember.findMany({
    where: { companyId, id: { not: exceptId }, user: { isActive: true } },
    select: { access: true, ...GOVERNED_BY },
  });
  return members.filter(isOwner).length;
}

/** The person asking, and what they hold. */
async function actorOf(userId: string) {
  const me = await prisma.companyMember.findUnique({ where: { userId }, include: GOVERNED_BY });
  if (!me) throw forbidden('This account is not linked to a company.');
  return { ...me, owner: isOwner(me), holds: accessOf(me) };
}

const within = (theirs: Access, mine: Access) => AREAS.every((a) => atLeast(mine[a], theirs[a]));

/**
 * Nobody hands out more than they hold. Somebody trusted with the team but not
 * with offers cannot give offers away - to a colleague, or to themselves
 * through one.
 */
function assertMayGive(actor: { owner: boolean; holds: Access }, { access, title }: { access: Access | null; title: boolean }) {
  if (actor.owner) return;
  if (title || !access) throw forbidden('Only an Owner with full access can make somebody an Owner.');
  if (!within(access, actor.holds)) throw forbidden('You cannot give more access than you have yourself.');
}

/** Nor do they change or remove somebody who holds more than they do. */
function assertMayChange(
  actor: { id: string; owner: boolean; holds: Access },
  member: { id: string } & Parameters<typeof hasOwnerTitle>[0],
) {
  if (actor.owner) return;
  if (member.id === actor.id) throw forbidden('You cannot change your own access. Ask an Owner.');
  if (hasOwnerTitle(member)) throw forbidden('Only an Owner with full access can change or remove an Owner.');
  if (!within(accessOf(member), actor.holds)) {
    throw forbidden('They have access you do not have, so only an Owner can change it.');
  }
}

/**
 * The access picked for them, the Owner role, or both: an Owner limited to
 * what is ticked. An Owner with everything ticked is simply an Owner.
 */
const givenSchema = z
  .object({ roleId: z.string().trim().min(1).optional(), access: accessSchema.optional() })
  .refine((g) => Boolean(g.roleId || g.access), 'Choose what they can use.');

async function givenOf(body: unknown) {
  const given = givenSchema.parse(body);
  if (!given.roleId) return { roleId: (await memberRole()).id, access: given.access!, title: false };

  const role = await usableCompanyRole(given.roleId);
  const title = role.key === OWNER_ROLE_KEY;
  if (given.access && !title) throw badRequest('Only an Owner can have both a role and picked access.');
  const everything = given.access && AREAS.every((a) => given.access![a] === 'full');
  return { roleId: role.id, access: given.access && !everything ? given.access : null, title };
}

const inviteSchema = z.object({
  email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
  invitedName: z.string().trim().max(120).optional().or(z.literal('')),
});

/** GET /api/company/overview */
companyRouter.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);

    const [company, jobs, published, applications, pendingInvites] = await Promise.all([
      prisma.company.findUnique({
        where: { id: companyId },
        select: COMPANY_PUBLIC_SELECT,
      }),
      prisma.job.count({ where: { companyId } }),
      prisma.job.count({ where: { companyId, status: 'PUBLISHED' } }),
      prisma.application.count({ where: { job: { companyId } } }),
      prisma.invite.count({ where: { companyId, acceptedAt: null, revokedAt: null } }),
    ]);

    const [me, funnel] = await Promise.all([
      prisma.companyMember.findUnique({
        where: { userId: req.session.userId! },
        select: { role: true },
      }),
      prisma.application.groupBy({
        by: ['status'],
        where: { job: { companyId } },
        _count: { _all: true },
      }),
    ]);

    res.json({
      company: company && {
        ...company,
        photos: photosOf(company.photos),
        isVerified: canPublish(company.status),
        // Said plainly, in the place they will look for it.
        statusNote: statusExplanation(company.status),
      },
      myRole: me?.role ?? null,
      stats: { jobs, published, drafts: jobs - published, applications, pendingInvites },
      funnel: Object.fromEntries(funnel.map((f) => [f.status, f._count._all])),
    });
  }),
);

/**
 * PATCH /api/company/profile - owners only
 *
 * Everything except what Apli.ai verified: the name, the registered name, the
 * GSTIN and the CIN. Letting a company change those after approval would make
 * the whole review meaningless; it asks for them through
 * /registration-change instead.
 */
companyRouter.patch(
  '/profile',
  can('company:profile'),
  asyncHandler(async (req, res) => {
    const companyId = await companyOf(req.session.userId!);
    const data = companyProfileSchema.omit({ name: true, legalName: true, gstin: true, cin: true }).partial().parse(req.body);

    if (data.industryId) {
      const industry = await prisma.industry.findUnique({ where: { id: data.industryId } });
      if (!industry?.isActive) throw badRequest('Choose an industry from the list.');
    }

    const company = await prisma.company.update({
      where: { id: companyId },
      // An industry off the list and one typed in are two answers to one
      // question, so the newer one replaces the other rather than sitting
      // beside it.
      data: {
        ...toCompanyData(data),
        ...(data.industryId ? { industryOther: null } : {}),
        ...(data.industryOther ? { industryId: null } : {}),
      },
      select: COMPANY_PUBLIC_SELECT,
    });

    res.json({
      company: { ...company, photos: photosOf(company.photos), isVerified: canPublish(company.status) },
    });
  }),
);

/**
 * POST /api/company/registration-change { name?, legalName?, gstin?, cin?, reason }
 *
 * Asks Apli.ai to change what it verified. Nothing changes until the team
 * accepts it; one request waits at a time.
 */
companyRouter.post(
  '/registration-change',
  can('company:profile'),
  asyncHandler(async (req, res) => {
    const companyId = await companyOf(req.session.userId!);
    res.status(201).json({ change: await requestChange(companyId, req.session.userId!, changeSchema.parse(req.body)) });
  }),
);

/** DELETE /api/company/registration-change - takes the request back. */
companyRouter.delete(
  '/registration-change',
  can('company:profile'),
  asyncHandler(async (req, res) => {
    await withdrawChange(await companyOf(req.session.userId!));
    res.status(204).end();
  }),
);

/**
 * POST /api/company/uploads/:kind - a logo, a cover or a photograph.
 *
 * The file is stored and its address returned; nothing is written to the
 * company until the profile is saved with that address, so an abandoned
 * upload changes nothing about how the company appears.
 */
companyRouter.post(
  '/uploads/:kind',
  can('company:profile'),
  imageUpload.single('file'),
  asyncHandler(async (req, res) => {
    const kind = req.params.kind;
    if (kind !== 'logo' && kind !== 'cover' && kind !== 'photo') {
      throw badRequest('Upload a logo, a cover or a photograph.');
    }
    if (!req.file) throw badRequest('Choose an image to upload.');
    res.status(201).json({ url: await saveTenantAsset(kind, req.file.buffer) });
  }),
);

/** GET /api/company/team */
companyRouter.get(
  '/team',
  asyncHandler(async (req, res) => {
    const companyId = requireCompanyId(req);

    const [members, invites, roles] = await Promise.all([
      prisma.companyMember.findMany({
        where: { companyId },
        orderBy: { createdAt: 'asc' },
        include: {
        user: { select: { id: true, fullName: true, email: true, isActive: true } },
        // Permissions travel with the role so the screen can say which of
        // these people can manage the team, rather than the reader having to
        // know what each role name happens to carry.
        role: { select: { id: true, key: true, name: true, permissions: true, isActive: true } },
      },
      }),
      prisma.invite.findMany({
        where: { companyId, acceptedAt: null, revokedAt: null },
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          email: true,
          invitedName: true,
          expiresAt: true,
          role: { select: { id: true, key: true, name: true, permissions: true, isActive: true } },
          companyAccess: true,
        },
      }),
      // What can be handed out, each with what it lets a person do.
      prisma.platformRole.findMany({
        where: { scope: RoleScope.COMPANY, isActive: true },
        select: { id: true, key: true, name: true, description: true, permissions: true },
      }),
    ]);
    const ORDER = ['company.owner', 'company.hiringmanager', 'company.recruiter', 'company.interviewer', 'company.viewer'];
    roles.sort((a, b) => (ORDER.indexOf(a.key ?? '') + 1 || 99) - (ORDER.indexOf(b.key ?? '') + 1 || 99));

    const me = members.find((m) => m.userId === req.session.userId);

    res.json({
      roles,
      members: members.map((m) => ({
        id: m.id,
        role: m.role,
        access: accessOf(m),
        isOwner: hasOwnerTitle(m),
        isMe: m.userId === req.session.userId,
        user: m.user,
      })),
      // What this person may do, so the screen can hide what they cannot.
      myPermissions: await permissionsFor(req),
      myAccess: me ? accessOf(me) : null,
      iAmOwner: Boolean(me && isOwner(me)),
      invites: invites.map(({ companyAccess, role, ...i }) => {
        const as = { access: companyAccess, role };
        return { ...i, role: role && { id: role.id, name: role.name }, access: accessOf(as), isOwner: hasOwnerTitle(as) };
      }),
    });
  }),
);

/** POST /api/company/team/invites — owners only */
companyRouter.post(
  '/team/invites',
  can('team:manage'),
  asyncHandler(async (req, res) => {
    const actor = await actorOf(req.session.userId!);
    const companyId = actor.companyId;
    const data = inviteSchema.parse(req.body);
    const given = await givenOf(req.body);
    assertMayGive(actor, given);

    const { invite, token } = await createInvite({
      kind: InviteKind.COMPANY_MEMBER,
      email: data.email,
      invitedName: data.invitedName ? data.invitedName : undefined,
      companyId,
      roleId: given.roleId,
      companyAccess: given.access ?? undefined,
      sentById: req.session.userId!,
    });

    res.status(201).json({
      invite: {
        id: invite.id,
        email: invite.email,
        invitedName: invite.invitedName,
        expiresAt: invite.expiresAt,
      },
      link: inviteLinkFor(token),
    });
  }),
);

/** DELETE /api/company/team/invites/:id — owners only */
companyRouter.delete(
  '/team/invites/:id',
  can('team:manage'),
  asyncHandler(async (req, res) => {
    const companyId = await companyOf(req.session.userId!);

    const result = await prisma.invite.updateMany({
      where: { id: req.params.id, companyId, acceptedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (result.count === 0) throw notFound('No pending invitation to cancel.');

    res.status(204).end();
  }),
);

/**
 * PATCH /api/company/team/:memberId - change what a colleague may do.
 *
 * The company side could only ever set a role at the moment of inviting, so
 * promoting somebody already on the team meant removing them and sending a
 * fresh invitation. Which role they hold is the whole of what they may do,
 * including whether they can manage the team themselves.
 */
companyRouter.patch(
  '/team/:memberId',
  can('team:manage'),
  asyncHandler(async (req, res) => {
    const actor = await actorOf(req.session.userId!);
    const companyId = actor.companyId;

    const member = await prisma.companyMember.findFirst({
      where: { id: req.params.memberId, companyId },
      include: GOVERNED_BY,
    });
    if (!member) throw notFound('No such team member.');

    const given = await givenOf(req.body);
    assertMayChange(actor, member);
    assertMayGive(actor, given);

    const role = await prisma.platformRole.findUniqueOrThrow({ where: { id: given.roleId } });
    if (
      isOwner(member) &&
      !isOwner({ access: given.access, role }) &&
      (await otherOwnersAt(companyId, member.id)) === 0
    ) {
      throw conflict('This is the only person who can manage the team as Owner with full access. Give somebody else that first.');
    }

    const updated = await prisma.companyMember.update({
      where: { id: member.id },
      data: { roleId: given.roleId, access: given.access ?? Prisma.DbNull },
      include: { role: { select: { id: true, key: true, name: true, permissions: true, isActive: true } } },
    });

    res.json({
      member: { id: updated.id, role: updated.role, access: accessOf(updated), isOwner: hasOwnerTitle(updated) },
    });
  }),
);

/** DELETE /api/company/team/:memberId — never yourself, never the last admin */
companyRouter.delete(
  '/team/:memberId',
  can('team:manage'),
  asyncHandler(async (req, res) => {
    const actor = await actorOf(req.session.userId!);
    const companyId = actor.companyId;

    const member = await prisma.companyMember.findFirst({
      where: { id: req.params.memberId, companyId },
      include: GOVERNED_BY,
    });
    if (!member) throw notFound('No such team member.');
    if (member.userId === req.session.userId) {
      throw forbidden('You cannot remove yourself from the team.');
    }
    assertMayChange(actor, member);
    if (isOwner(member) && (await otherOwnersAt(companyId, member.id)) === 0) {
      throw conflict('This is the only person who can manage the team as Owner.');
    }

    await prisma.companyMember.delete({ where: { id: member.id } });
    res.status(204).end();
  }),
);
