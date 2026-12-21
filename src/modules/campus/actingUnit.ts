import { Router, type Request } from 'express';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { requireRole } from '../../middleware/auth.js';
import { actingGrant, can, permissionsFor } from '../roles/can.js';
import type { Permission } from '../roles/permissions.js';
import { isUniversityUnit, UNIT_SELECT, UNIVERSITY_UNIT_TYPE } from '../../lib/universityUnit.js';

/**
 * The university admin running its own departments' placement cells.
 *
 * A university department is a college of the type "University department"
 * (see lib/universityUnit.ts). Its placement work would otherwise need a
 * separate placement-cell login, though the people doing it are often the
 * university's own placement staff. Here the university admin steps into the
 * department's placement cell from their own login, does the work, and steps
 * back out.
 *
 * While inside, the session is a placement-cell session for that department:
 * the role is CAMPUS and the college is the department, so every placement
 * screen and every rule that narrows to "your own college" works unchanged.
 * The university's own admin screens are closed until they step out. What
 * they may do there comes from a college role, never from the admin role:
 *
 *   - an admin who can change colleges (college:write) acts as the
 *     department's placement officer;
 *   - an admin who can only read them (college:read - an auditor, say)
 *     enters with the read-only Viewer role.
 *
 * Only the university's own departments can be entered this way - never an
 * affiliated college, which runs its own placement cell. Everything done
 * inside goes on the audit trail under the admin's own name, with the
 * department as the college.
 */

export interface ActingUnit {
  collegeId: string;
  name: string;
  /** Which college role the admin holds while inside. */
  roleKey: 'campus.officer' | 'campus.viewer';
  /** The platform team's flag, set aside while inside and given back on leaving. */
  wasPlatform?: boolean;
}

declare module 'express-session' {
  interface SessionData {
    /** Set while a university admin is inside one of its own departments' placement cells. */
    actingUnit?: ActingUnit;
  }
}

export const ACTING_ROLE = { full: 'campus.officer', read: 'campus.viewer' } as const;

/** The college role an admin with these permissions gets inside a department; null for none. */
export function actingRoleFor(permissions: Permission[]): ActingUnit['roleKey'] | null {
  if (permissions.includes('college:write')) return ACTING_ROLE.full;
  if (permissions.includes('college:read')) return ACTING_ROLE.read;
  return null;
}

/** The university's own departments, for the admin's list. */
async function unitsOf(tenantId: string) {
  const colleges = await prisma.college.findMany({
    where: { tenantId, collegeType: { name: { equals: UNIVERSITY_UNIT_TYPE } } },
    orderBy: { name: 'asc' },
    select: {
      id: true,
      name: true,
      code: true,
      city: true,
      ...UNIT_SELECT,
      _count: { select: { candidates: true, members: true } },
    },
  });
  // The type name is matched without regard to case or stray spaces, as everywhere else.
  return colleges.filter(isUniversityUnit);
}

function tenantOf(req: Request): string {
  const id = req.session.tenantId;
  if (!id) throw badRequest('Pick an institution first.');
  return id;
}

/* --------------------------------- admin --------------------------------- */

export const actingUnitAdminRouter = Router();
actingUnitAdminRouter.use(requireRole('ADMIN'));

/**
 * GET /api/admin/departments
 * The university's own departments that can be entered, and how.
 */
actingUnitAdminRouter.get(
  '/',
  can('college:read'),
  asyncHandler(async (req, res) => {
    const units = await unitsOf(tenantOf(req));
    const roleKey = actingRoleFor(await permissionsFor(req));
    res.json({
      access: roleKey === ACTING_ROLE.full ? 'full' : 'read',
      departments: units.map((u) => ({
        id: u.id,
        name: u.name,
        code: u.code,
        city: u.city,
        students: u._count.candidates,
        placementTeam: u._count.members,
      })),
    });
  }),
);

/**
 * POST /api/admin/departments/:id/enter
 * Turns this session into the department's placement cell.
 */
actingUnitAdminRouter.post(
  '/:id/enter',
  can('college:read'),
  asyncHandler(async (req, res) => {
    const tenantId = tenantOf(req);
    const college = await prisma.college.findFirst({
      where: { id: req.params.id, tenantId },
      select: { id: true, name: true, ...UNIT_SELECT },
    });
    if (!college) throw notFound('No such department.');
    if (!isUniversityUnit(college)) {
      throw forbidden(
        `Only the university's own departments can be opened from here. ${college.name} runs its own placement cell.`,
      );
    }

    const roleKey = actingRoleFor(await permissionsFor(req));
    if (!roleKey) throw forbidden('Your role cannot open colleges.');

    const unit: ActingUnit = {
      collegeId: college.id,
      name: college.name,
      roleKey,
      ...(req.session.isPlatform ? { wasPlatform: true } : {}),
    };
    if (!(await actingGrant(roleKey))) {
      throw badRequest('The placement-cell roles are missing. Run `npm run sync:roles` on the server, then try again.');
    }

    req.session.actingUnit = unit;
    // Inside, this is a placement-cell session and nothing more: shared screens
    // that open wider for the platform team must not do so here.
    delete req.session.isPlatform;
    req.session.role = 'CAMPUS';
    req.session.collegeId = college.id;
    delete req.grant;
    res.json({ actingUnit: { collegeId: unit.collegeId, name: unit.name } });
  }),
);

/* -------------------------------- leaving -------------------------------- */

export const actingUnitLeaveRouter = Router();

/**
 * POST /api/auth/acting/leave
 * Back to the university admin. Under /auth because, while inside, the
 * session is a placement-cell one and the admin area is closed to it.
 */
actingUnitLeaveRouter.post(
  '/leave',
  asyncHandler(async (req, res) => {
    const unit = req.session.actingUnit;
    if (!unit) throw badRequest('You are not inside a department.');
    delete req.session.actingUnit;
    if (unit.wasPlatform) req.session.isPlatform = true;
    delete req.session.collegeId;
    req.session.role = 'ADMIN';
    delete req.grant;
    res.json({ ok: true });
  }),
);
