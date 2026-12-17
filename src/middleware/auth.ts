import type { NextFunction, Request, Response } from 'express';
import type { Role } from '@prisma/client';
import { forbidden, unauthorized } from '../lib/errors.js';

/**
 * Session shape. Set at login, cleared at logout, and the only thing the
 * server trusts about who is calling.
 */
declare module 'express-session' {
  interface SessionData {
    userId?: string;
    role?: Role;
    /** Set for CAMPUS users - the college they administer. */
    collegeId?: string;
    /** Set for COMPANY users - the company they belong to. */
    companyId?: string;
    /** Set for CANDIDATE users. */
    candidateId?: string;
  }
}

/**
 * Routes that may be reached without a session. This is an allowlist, not a
 * denylist: `requireAuth` is mounted globally, so a new route is protected by
 * default and only becomes public by being named here on purpose.
 *
 * Entries are matched against the path the API router sees (no /api prefix).
 */
const PUBLIC_ROUTES: ReadonlyArray<RegExp> = [
  /^\/health$/,
  /^\/auth\/login$/,
  /^\/auth\/logout$/, // idempotent, and must work even with a dead session
  /^\/auth\/invite\/[^/]+$/, // preview an invitation before accepting it
  /^\/auth\/invite\/[^/]+\/accept$/,
  /^\/auth\/join\/[^/]+$/, // preview a batch join link
  /^\/auth\/join\/[^/]+\/accept$/,
  /^\/auth\/register\/options$/, // the signup form needs the industry list to render
  /^\/auth\/register\/company$/, // the one open front door; lands in a review queue
  /^\/files\/[^/]+$/, // institution logos and favicons, shown on the sign-in page
  /^\/internships\/review\/[^/]+$/, // a mentor's evaluation link - the token is the credential
  /^\/proof\/certificates\/[^/]+$/, // anyone may check a simulation certificate is real
  /^\/public\/tenants\/[^/]+$/, // an institution's branded sign-in page and Contact us

  // A student registering themselves, where their institution allows it.
  // The college code is what identifies the institution - both of these
  // answer "no such college taking registrations" to anything else, so
  // neither discloses which institutions exist.
  /^\/public\/register\/[^/]+$/,
  /^\/public\/register$/,

  // Open sign-up for any student: the college search, the course list, and
  // the sign-up itself. No code and no approval - internships are open to all.
  /^\/public\/colleges$/,
  /^\/public\/cities$/, // city suggestions at student sign-up
  /^\/public\/signup\/options$/,
  /^\/public\/signup\/student$/,
  // A university or college asking to partner. A request, not an account.
  /^\/public\/partner-requests$/,
  // What the home page shows: live simulations, their companies, reviews students chose to share.
  /^\/public\/landing$/,

  // Mail, open on purpose so it can be driven from Postman without a session.
  // This makes anything that can reach the API able to send mail through this
  // server, as any sender the relay will accept. It is here for testing on a
  // VM that is not on the public internet - put the role guard back before
  // this deployment is reachable from outside.
  /^\/mail\/status$/,
  /^\/mail\/send$/,
  /^\/mail\/templates\/[^/]+$/,
  /^\/mail\/templates\/[^/]+\/preview$/,
];

function isPublic(path: string): boolean {
  return PUBLIC_ROUTES.some((pattern) => pattern.test(path));
}

/**
 * Layer 1 - authenticated. Mounted once, in front of the whole API.
 */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  if (isPublic(req.path)) {
    next();
    return;
  }
  if (!req.session?.userId) {
    next(unauthorized());
    return;
  }
  next();
}

/**
 * Layer 2 - role. Applied per router, never re-checked inside a handler.
 *
 *   router.use(requireRole('CAMPUS'));
 */
export function requireRole(...allowed: Role[]) {
  return function roleGuard(req: Request, _res: Response, next: NextFunction): void {
    const role = req.session?.role;
    if (!role) {
      next(unauthorized());
      return;
    }
    if (!allowed.includes(role)) {
      next(forbidden(`This area is for ${allowed.join(' or ').toLowerCase()} accounts.`));
      return;
    }
    next();
  };
}

/**
 * Layer 3 - object scope. Not a middleware but a helper: every query that
 * reads org-owned rows must narrow by these, so a caller who guesses another
 * organisation's id gets an empty result rather than someone else's data.
 */
export function currentScope(req: Request) {
  const { userId, role, collegeId, companyId, candidateId } = req.session;
  if (!userId || !role) throw unauthorized();
  return { userId, role, collegeId, companyId, candidateId };
}

/** Narrowing helpers so handlers never repeat the null checks. */
export function requireCollegeId(req: Request): string {
  const id = req.session.collegeId;
  if (!id) throw forbidden('This account is not linked to a college.');
  return id;
}

export function requireCompanyId(req: Request): string {
  const id = req.session.companyId;
  if (!id) throw forbidden('This account is not linked to a company.');
  return id;
}

export function requireCandidateId(req: Request): string {
  const id = req.session.candidateId;
  if (!id) throw forbidden('This account is not a student account.');
  return id;
}
