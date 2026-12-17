import { z } from 'zod';
import { InviteKind, RoleScope } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { conflict, notFound } from '../../lib/errors.js';
import { CONTENT_AUTHOR_ROLE } from '../auth/auth.service.js';
import { createInvite, inviteLinkFor } from '../invites/invite.service.js';
import { PLATFORM_PORTAL, sendInviteEmail } from '../invites/invite.mail.js';
import { SYSTEM_ROLES } from '../roles/permissions.js';

/**
 * Content authors: the people who write mock tests for the platform's
 * library without being on the platform team.
 *
 * The super admin invites them here. They set their own password from the
 * link, like every other account, and land on Tests - the only screen their
 * login opens. What they write reaches students when somebody who can
 * publish publishes it.
 */

/** The role, made from the catalogue if this database has not been synced yet. */
async function authorRole() {
  const existing = await prisma.platformRole.findUnique({ where: { key: CONTENT_AUTHOR_ROLE } });
  if (existing) return existing;
  const spec = SYSTEM_ROLES.find((r) => r.key === CONTENT_AUTHOR_ROLE)!;
  return prisma.platformRole.create({
    data: {
      key: spec.key,
      name: spec.name,
      description: spec.description,
      scope: RoleScope.ADMIN,
      permissions: spec.permissions,
      isSystem: true,
    },
  });
}

const authorMembership = { tenantId: null, role: { key: CONTENT_AUTHOR_ROLE } };

export async function listAuthors() {
  const [members, invites] = await Promise.all([
    prisma.adminMember.findMany({
      where: authorMembership,
      orderBy: { createdAt: 'asc' },
      include: {
        user: {
          select: {
            id: true,
            fullName: true,
            email: true,
            isActive: true,
            lastLoginAt: true,
            _count: { select: { baselineTestsWritten: true } },
          },
        },
      },
    }),
    prisma.invite.findMany({
      where: {
        kind: InviteKind.ADMIN_MEMBER,
        tenantId: null,
        role: { key: CONTENT_AUTHOR_ROLE },
        acceptedAt: null,
        revokedAt: null,
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, email: true, invitedName: true, expiresAt: true, createdAt: true },
    }),
  ]);

  return {
    authors: members.map((m) => ({
      userId: m.user.id,
      name: m.user.fullName,
      email: m.user.email,
      isActive: m.user.isActive,
      lastLoginAt: m.user.lastLoginAt,
      tests: m.user._count.baselineTestsWritten,
    })),
    invites: invites.map((i) => ({ ...i, expired: i.expiresAt < new Date() })),
  };
}

export const inviteAuthorSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Enter their name.').max(120),
    email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
    /*
     * Off unless asked: sending is an outward-facing act. Without it the
     * screen shows the link, to hand over however suits.
     */
    sendEmail: z.boolean().default(false),
  })
  .strict();

export async function inviteAuthor(input: z.infer<typeof inviteAuthorSchema>, sentById: string) {
  const role = await authorRole();
  const { invite, token } = await createInvite({
    kind: InviteKind.ADMIN_MEMBER,
    email: input.email,
    invitedName: input.fullName,
    // No institution: an author writes for the whole platform.
    tenantId: undefined,
    roleId: role.id,
    sentById,
  });
  const link = inviteLinkFor(token);

  let emailed: 'sent' | 'failed' | 'not asked' = 'not asked';
  let reason: string | undefined;
  if (input.sendEmail) {
    const sender = await prisma.user.findUnique({ where: { id: sentById }, select: { fullName: true } });
    const mail = await sendInviteEmail({
      to: invite.email,
      name: input.fullName,
      link,
      role: role.name,
      where: PLATFORM_PORTAL.portalName,
      expiresAt: invite.expiresAt,
      invitedBy: sender?.fullName ?? 'The platform team',
      ...PLATFORM_PORTAL,
    });
    emailed = mail.sent ? 'sent' : 'failed';
    if (!mail.sent) reason = mail.reason;
  }

  return { invite: { id: invite.id, email: invite.email, invitedName: invite.invitedName, expiresAt: invite.expiresAt }, link, emailed, reason };
}

export async function revokeAuthorInvite(inviteId: string) {
  const invite = await prisma.invite.findFirst({
    where: { id: inviteId, kind: InviteKind.ADMIN_MEMBER, tenantId: null, role: { key: CONTENT_AUTHOR_ROLE } },
  });
  if (!invite) throw notFound('That invitation does not exist.');
  if (invite.acceptedAt) throw conflict('That invitation has already been accepted.');
  await prisma.invite.update({ where: { id: inviteId }, data: { revokedAt: new Date() } });
}

/** Switch an author off, or back on. Their tests stay, with their name on them. */
export async function setAuthorActive(userId: string, isActive: boolean) {
  const member = await prisma.adminMember.findFirst({ where: { userId, ...authorMembership } });
  if (!member) throw notFound('No such content author.');
  await prisma.user.update({ where: { id: userId }, data: { isActive } });
  return listAuthors();
}

/** Whether a content author's account is still switched on - checked on every request. */
export async function authorIsActive(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { isActive: true } });
  return user?.isActive === true;
}
