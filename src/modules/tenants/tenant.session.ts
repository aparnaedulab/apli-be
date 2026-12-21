import { isUniversityUnit, UNIT_SELECT } from '../../lib/universityUnit.js';
import type { Request } from 'express';
import { TenantStatus, type Tenant } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { forbidden } from '../../lib/errors.js';
import { scopeOf, toPublicUser, type PublicUser } from '../auth/auth.service.js';
import { CORE_KEYS, OPEN_STUDENT_MODULES } from './catalogue.js';
import { actingGrant } from '../roles/can.js';

type ScopedUser = Parameters<typeof scopeOf>[0];

/** What a screen needs to paint itself as a tenant's portal. */
export interface TenantSummary {
  id: string;
  name: string;
  shortName: string | null;
  slug: string;
  kind: Tenant['kind'];
  status: TenantStatus;
  brandColor: string;
  logoUrl: string | null;
  faviconUrl: string | null;
}

export interface SessionView {
  user: PublicUser;
  /** The institution the session is acting inside. Null for companies. */
  tenant: TenantSummary | null;
  /**
   * Module keys switched on for that tenant. A courtesy for menus, exactly
   * like permissions: the server checks again wherever it matters.
   */
  modules: string[];
}

const SUMMARY_SELECT = {
  id: true,
  name: true,
  shortName: true,
  slug: true,
  kind: true,
  status: true,
  brandColor: true,
  logoUrl: true,
  faviconUrl: true,
} as const;

/**
 * The tenant the platform team lands in after signing in.
 *
 * The most recently launched live one: on a single-institution install that is
 * the only one there is, so the existing admin screens work the moment they
 * sign in. With none live, they land in no tenant and the console asks them
 * to pick or create one.
 */
async function defaultActingTenant(): Promise<string | undefined> {
  const tenant = await prisma.tenant.findFirst({
    where: { status: TenantStatus.ACTIVE },
    orderBy: [{ launchedAt: 'desc' }, { createdAt: 'desc' }],
    select: { id: true },
  });
  return tenant?.id;
}

/**
 * Writes everything the server trusts about a caller onto their session.
 *
 * The one place a session is filled in, for every way of arriving - sign-in,
 * accepting an invitation, joining a batch, registering a company - so no path
 * can forget the tenant and leave a caller unfenced.
 *
 * A tenant that is suspended refuses its own people here, at the door, rather
 * than on every screen after.
 */
export async function openSession(req: Request, user: ScopedUser): Promise<void> {
  const scope = scopeOf(user);

  if (scope.tenantId) {
    const tenant = await prisma.tenant.findUnique({
      where: { id: scope.tenantId },
      select: { status: true },
    });
    if (tenant?.status === TenantStatus.SUSPENDED) {
      throw forbidden('This institution’s portal is suspended. Contact the platform team.');
    }
  }

  req.session.userId = user.id;
  req.session.role = user.role;
  if (scope.collegeId) req.session.collegeId = scope.collegeId;
  if (scope.companyId) req.session.companyId = scope.companyId;
  if (scope.candidateId) req.session.candidateId = scope.candidateId;

  if (scope.isContentAuthor) {
    // No institution to stand in, and not the platform team.
    req.session.isContentAuthor = true;
  } else if (scope.isPlatform) {
    req.session.isPlatform = true;
    const acting = await defaultActingTenant();
    if (acting) req.session.tenantId = acting;
  } else if (scope.tenantId) {
    req.session.tenantId = scope.tenantId;
  }
}

/** Reads a tenant's switched-on modules, core included whatever the rows say. */
export async function enabledModules(tenantId: string): Promise<string[]> {
  const rows = await prisma.tenantModule.findMany({
    where: { tenantId, enabled: true },
    select: { moduleKey: true },
  });
  return [...new Set([...CORE_KEYS, ...rows.map((r) => r.moduleKey)])];
}

/**
 * What the browser is told about its session.
 *
 * The tenant comes from the session rather than the account, because for the
 * platform team they differ: the account belongs to no tenant, and the
 * session is standing in one.
 */
export async function describeSession(req: Request, user: ScopedUser): Promise<SessionView> {
  const base = toPublicUser(user);
  const tenantId = req.session.tenantId;

  const tenant = tenantId
    ? await prisma.tenant.findUnique({ where: { id: tenantId }, select: SUMMARY_SELECT })
    : null;

  // A student of one of the university's own departments reads "your department", not "your college".
  const inUniversityUnit =
    user.role === 'CANDIDATE'
      ? isUniversityUnit((await prisma.candidate.findUnique({ where: { userId: user.id }, select: { college: { select: UNIT_SELECT } } }))?.college)
      : undefined;

  // A university admin inside one of its own departments sees the placement cell, with that role.
  const acting = req.session.actingUnit;
  const actingRole = acting ? await actingGrant(acting.roleKey) : null;
  const actingView = acting
    ? {
        role: 'CAMPUS' as const,
        collegeId: acting.collegeId,
        permissions: actingRole?.permissions ?? [],
        roleName: actingRole?.roleName ?? null,
        actingUnit: { collegeId: acting.collegeId, name: acting.name, access: acting.roleKey === 'campus.officer' ? ('full' as const) : ('read' as const) },
      }
    : {};

  return {
    user: {
      ...base,
      ...actingView,
      ...(inUniversityUnit !== undefined ? { inUniversityUnit } : {}),
      tenantId: tenant?.id,
      isPlatform: req.session.isPlatform === true,
      isContentAuthor: req.session.isContentAuthor === true,
    },
    tenant,
    // A student with no institution gets the open set rather than nothing.
    modules: tenant
      ? await enabledModules(tenant.id)
      : user.role === 'CANDIDATE'
        ? [...CORE_KEYS, ...OPEN_STUDENT_MODULES]
        : [],
  };
}
