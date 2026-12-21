import type { NextFunction, Request, Response } from 'express';
import { RoleScope } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { forbidden } from '../../lib/errors.js';
import type { Permission } from '../roles/permissions.js';

/**
 * What each person on a company's team may use.
 *
 * The Owner decides it person by person on the Team page: for every area of
 * the company app, nothing, look only, or everything. It is stored on the
 * membership. A membership with none stored is governed by its role, which is
 * how an Owner holds everything.
 *
 * Two things read it. `can()` asks for permissions, so access is turned into
 * the same permissions a role would carry. And `companyAccessGate` stands in
 * front of every company address, so the areas that never had a permission of
 * their own (simulations, students' work, interviews) are covered too.
 */

export const AREAS = ['jobs', 'simulations', 'work', 'interviews', 'offers', 'page', 'team'] as const;
export type Area = (typeof AREAS)[number];
export type Level = 'none' | 'view' | 'full';
export type Access = Record<Area, Level>;

const RANK: Record<Level, number> = { none: 0, view: 1, full: 2 };
export const atLeast = (have: Level, need: Level) => RANK[have] >= RANK[need];

const all = (level: Level) => Object.fromEntries(AREAS.map((a) => [a, level])) as Access;
export const FULL_ACCESS: Access = all('full');
export const NO_ACCESS: Access = all('none');

const level = z.enum(['none', 'view', 'full']);

/** What the Team page sends. Every area is named, so nothing is given by omission. */
export const accessSchema = z
  .object({ jobs: level, simulations: level, work: level, interviews: level, offers: level, page: level, team: level })
  .strict()
  .refine((a) => AREAS.some((k) => a[k] !== 'none'), 'Choose at least one thing they can use.');

/** Reads a stored value. An area that is missing or unreadable is no access. */
export function readAccess(value: unknown): Access | null {
  if (value === null || value === undefined) return null;
  const v = (typeof value === 'object' ? value : {}) as Record<string, unknown>;
  return Object.fromEntries(
    AREAS.map((a) => [a, v[a] === 'view' || v[a] === 'full' ? v[a] : 'none']),
  ) as Access;
}

/** Access as the permissions the rest of the server asks for. */
export function permissionsFromAccess(a: Access): Permission[] {
  const out: Permission[] = [];
  if (a.jobs !== 'none') out.push('job:read', 'application:read', 'report:read');
  if (a.jobs === 'full') out.push('job:write', 'job:publish', 'posting:target', 'application:advance', 'report:export');
  if (a.offers === 'full') out.push('offer:make');
  if (a.page === 'full') out.push('company:profile');
  if (a.team === 'full') out.push('team:manage');
  return out;
}

/**
 * For a membership governed by its role. The role that runs the account has
 * everything; any other gets the areas its permissions speak to, and `can()`
 * still holds it to the exact ones.
 */
function accessFromPermissions(p: Permission[]): Access {
  const has = (x: Permission) => p.includes(x);
  if (has('team:manage') && has('company:profile')) return FULL_ACCESS;
  const reads = has('job:read') || has('application:read');
  const works = has('application:advance');
  const side: Level = works ? 'full' : reads ? 'view' : 'none';
  return {
    jobs: works || has('job:write') ? 'full' : reads ? 'view' : 'none',
    simulations: has('job:write') ? 'full' : reads ? 'view' : 'none',
    work: side,
    interviews: side,
    offers: has('offer:make') ? 'full' : reads ? 'view' : 'none',
    page: has('company:profile') ? 'full' : reads ? 'view' : 'none',
    team: has('team:manage') ? 'full' : reads ? 'view' : 'none',
  };
}

interface MemberRow {
  access: unknown;
  role: { permissions: unknown; isActive: boolean } | null;
}

const rolePermissions = (role: MemberRow['role']): Permission[] =>
  role?.isActive && Array.isArray(role.permissions) ? (role.permissions as Permission[]) : [];

/** What a membership comes to, whichever way it is governed. */
export function accessOf(m: MemberRow): Access {
  return readAccess(m.access) ?? accessFromPermissions(rolePermissions(m.role));
}

/**
 * An Owner with full access: nothing narrows them and their role runs the
 * account. Only they make, change or remove an Owner, and there is always one.
 */
export function isOwner(m: MemberRow): boolean {
  return readAccess(m.access) === null && rolePermissions(m.role).includes('team:manage');
}

export const OWNER_ROLE_KEY = 'company.owner';

/**
 * Called an Owner, whatever they may use. One whose access was narrowed keeps
 * the title, and the protection that only a full Owner can change them, but
 * can do no more than what was ticked.
 */
export function hasOwnerTitle(m: { access: unknown; role: { key?: string | null; permissions: unknown; isActive: boolean } | null }): boolean {
  return isOwner(m) || m.role?.key === OWNER_ROLE_KEY;
}

/* -------------------------------------------------------------------------- */
/* The role behind a person whose access was picked by hand                    */
/* -------------------------------------------------------------------------- */

const MEMBER_ROLE_KEY = 'company.member';

/**
 * Every membership needs a role. This one is retired and empty on purpose: it
 * can never be handed out from a list, and if somebody's access were ever lost
 * they would be left with nothing rather than with everything.
 */
export async function memberRole() {
  return prisma.platformRole.upsert({
    where: { key: MEMBER_ROLE_KEY },
    update: {},
    create: {
      key: MEMBER_ROLE_KEY,
      name: 'Team member',
      description: "Someone on a company's team. What they can use is chosen on the company's own Team page.",
      scope: RoleScope.COMPANY,
      permissions: [],
      isSystem: true,
      isActive: false,
    },
  });
}

/** The people at a company to tell about something in one of these areas. */
export async function membersWith(companyId: string, areas: Area[]): Promise<string[]> {
  const rows = await prisma.companyMember.findMany({
    where: { companyId },
    select: { userId: true, access: true, role: { select: { permissions: true, isActive: true } } },
  });
  return rows.filter((m) => areas.some((a) => atLeast(accessOf(m)[a], 'view'))).map((m) => m.userId);
}

/* -------------------------------------------------------------------------- */
/* The gate                                                                    */
/* -------------------------------------------------------------------------- */

const AREA_NAME: Record<Area, string> = {
  jobs: 'Jobs and applicants',
  simulations: 'Simulations',
  work: "Students' work",
  interviews: 'Interviews',
  offers: 'Offers',
  page: 'Company page',
  team: 'Team',
};

/** Any one of `read` opens it to look; any one of `write` (or `read`) at full to change it. */
interface Rule {
  path: RegExp;
  read: Area[] | 'anyone';
  write?: Area[];
}

/** First match wins. Paths are as the API router sees them, with no /api. */
const RULES: Rule[] = [
  // Everyone signed in lands here; the overview leaves out what they cannot open.
  { path: /^\/company-app\/(overview|today|dashboard)$/, read: 'anyone' },
  { path: /^\/company\/overview$/, read: 'anyone' },
  { path: /^\/company-app\/signup-review(\/|$)/, read: 'anyone', write: ['page'] },

  { path: /^\/company-app\/(simulations|uploads)(\/|$)/, read: ['simulations'] },
  { path: /^\/company-app\/(reviews|shared|tests|students)$/, read: ['work'] },
  { path: /^\/company-app\/(reviews|shared|tests)\//, read: ['work'] },
  // One student: each part is left out for somebody who cannot open its area.
  { path: /^\/company-app\/students\//, read: ['jobs', 'work', 'interviews', 'offers'] },
  { path: /^\/company-app\/offers(\/|$)/, read: ['offers'] },

  // Offering and hiring from a job's applicants is making an offer.
  { path: /^\/company\/applications\/[^/]+\/(offer|hire)$/, read: ['offers'] },
  { path: /^\/company\/(jobs|applications|drives|assessments)(\/|$)/, read: ['jobs'] },
  // A job's rounds can start from a process, and applicants are invited from the job.
  { path: /^\/company\/interview-processes(\/|$)/, read: ['interviews', 'jobs', 'work'], write: ['interviews'] },
  { path: /^\/company\/interview-invites$/, read: ['interviews', 'jobs'] },
  { path: /^\/company\/interview-invites\//, read: ['interviews'] },
  { path: /^\/company\/group-discussions(\/|$)/, read: ['interviews'] },
  { path: /^\/company\/code-pads(\/|$)/, read: ['interviews'] },
  { path: /^\/company\/calls(\/|$)/, read: ['interviews'] },
  // Talks and Q&A for students speak for the company, like its page.
  { path: /^\/company\/live-sessions(\/|$)/, read: ['page', 'jobs'], write: ['page'] },
  { path: /^\/company\/team(\/|$)/, read: ['team'] },
  { path: /^\/company\/(profile|uploads|registration-change|posts)(\/|$)/, read: ['page'] },
  { path: /^\/showcase\/mine(\/|$)/, read: ['page'] },

  { path: /^\/after-offer\/company(\/|$)/, read: ['offers', 'jobs'], write: ['offers'] },
  { path: /^\/proof\/company\/simulations(\/|$)/, read: ['simulations'] },
  { path: /^\/proof\/company\/enrolments(\/|$)/, read: ['work'] },
  { path: /^\/proof\/company(\/|$)/, read: ['work', 'jobs'] },
  { path: /^\/(tracker|opportunities|network|company-access)\/company(\/|$)/, read: ['jobs'] },
  { path: /^\/community\/talent(\/|$)/, read: ['jobs'] },
];

/** The addresses that are a company's own. One of these with no rule is refused. */
const COMPANY_PATH = /^\/(company|company-app|showcase\/mine|community\/talent)(\/|$)|^\/[^/]+\/company(\/|$)/;

/** Null when it is allowed, otherwise what to tell them. Pure, so it can be tested path by path. */
export function refusal(access: Access, method: string, path: string): string | null {
  const clean = path.replace(/\/+$/, '').toLowerCase() || '/';
  const rule = RULES.find((r) => r.path.test(clean));
  if (!rule) return COMPANY_PATH.test(clean) ? 'You do not have access to this.' : null;

  const looking = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
  if (looking && rule.read === 'anyone') return null;
  const areas = looking ? (rule.read as Area[]) : (rule.write ?? (rule.read as Area[]));
  if (areas.some((a) => atLeast(access[a], looking ? 'view' : 'full'))) return null;

  const name = AREA_NAME[areas[0]!];
  return !looking && areas.some((a) => access[a] === 'view')
    ? `You can look at ${name}, but not change anything. Ask your company's Owner for full access.`
    : `You do not have access to ${name}. Ask your company's Owner for it.`;
}

/**
 * In front of the whole API. Says nothing about anybody who is not a company
 * account. Read fresh on every request, so a change on the Team page - or
 * being removed from the team - takes hold at once.
 */
export async function companyAccessGate(req: Request, _res: Response, next: NextFunction): Promise<void> {
  try {
    if (req.session?.role !== 'COMPANY') return next();
    const path = req.path.toLowerCase();
    if (!COMPANY_PATH.test(path)) return next();

    const member = await prisma.companyMember.findUnique({
      where: { userId: req.session.userId! },
      select: { companyId: true, access: true, role: { select: { permissions: true, isActive: true } } },
    });
    if (!member || member.companyId !== req.session.companyId) {
      return next(forbidden("You are no longer on this company's team."));
    }
    const no = refusal(accessOf(member), req.method, path);
    next(no ? forbidden(no) : undefined);
  } catch (err) {
    next(err);
  }
}
