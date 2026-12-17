import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../../lib/prisma.js';

/**
 * The audit trail's recorder: middleware on the whole API.
 *
 * It writes one row, after the response has gone, for every request that:
 *   - changes something (POST, PUT, PATCH, DELETE) - whether it worked or not;
 *   - signs in, fails to sign in, or signs out;
 *   - downloads a file (a spreadsheet, CSV, PDF or any attachment);
 *   - is refused (403), whatever the method.
 *
 * What it keeps: who (and a copy of their name and email), their institution,
 * college or company, the route and the ids it touched, the names of the
 * fields sent, the outcome, the IP and how long it took. What it never keeps:
 * the values sent. No password, mark or message is copied into the trail.
 *
 * The write never holds up the response and a failure to write never breaks
 * one: the request has already been answered.
 */

const CHANGES = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const FILE_TYPES = /spreadsheet|ms-excel|text\/csv|application\/pdf|application\/zip|octet-stream/i;
/** The ways a session starts: signing in, or accepting an invitation or a batch code. */
const SIGN_IN = /^\/api\/auth\/(login|invite\/[^/]+\/accept|join\/[^/]+\/accept)$/;
const SIGN_OUT = /^\/api\/auth\/logout\b/;

export type AuditKind = 'CHANGE' | 'SIGN_IN' | 'SIGN_IN_FAILED' | 'SIGN_OUT' | 'EXPORT' | 'DENIED';

export function kindOf(method: string, path: string, status: number, isFile: boolean): AuditKind | null {
  if (SIGN_IN.test(path) && method === 'POST') return status < 400 ? 'SIGN_IN' : 'SIGN_IN_FAILED';
  if (SIGN_OUT.test(path)) return 'SIGN_OUT';
  if (status === 403) return 'DENIED';
  if (CHANGES.has(method)) return 'CHANGE';
  if (method === 'GET' && status < 400 && isFile) return 'EXPORT';
  return null;
}

export function auditTrail(req: Request, res: Response, next: NextFunction) {
  const started = Date.now();
  // Signing out ends the session before the response finishes: remember who it was.
  const before = {
    userId: req.session?.userId,
    role: req.session?.role,
    tenantId: req.session?.tenantId,
    collegeId: req.session?.collegeId,
    companyId: req.session?.companyId,
  };

  res.on('finish', () => {
    const path = req.originalUrl.split('?')[0]!.slice(0, 500);
    const type = String(res.getHeader('content-type') ?? '');
    const isFile = FILE_TYPES.test(type) || /attachment/i.test(String(res.getHeader('content-disposition') ?? ''));
    const kind = kindOf(req.method, path, res.statusCode, isFile);
    if (!kind) return;
    // A stranger's refused request is noise, not activity - unless it is a sign-in attempt.
    const s = req.session;
    const userId = s?.userId ?? before.userId;
    if (!userId && kind !== 'SIGN_IN_FAILED' && kind !== 'SIGN_IN') return;

    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? (req.body as Record<string, unknown>) : {};
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase().slice(0, 200) : null;

    void write({
      kind,
      actorId: userId ?? null,
      actorRole: (s?.role ?? before.role ?? null) as string | null,
      tenantId: s?.tenantId ?? before.tenantId ?? null,
      collegeId: s?.collegeId ?? before.collegeId ?? null,
      companyId: s?.companyId ?? before.companyId ?? null,
      method: req.method,
      route: routeOf(req).slice(0, 300),
      path,
      params: { ...req.params },
      fields: Object.keys(body).slice(0, 40),
      subject: kind === 'SIGN_IN' || kind === 'SIGN_IN_FAILED' ? email : null,
      status: res.statusCode,
      ip: (req.ip ?? '').slice(0, 64) || null,
      userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300) || null,
      durationMs: Date.now() - started,
    });
  });
  next();
}

/** The route as declared - /api/grievances/college/:id/:action - when Express matched one; else the path. */
function routeOf(req: Request): string {
  const declared = req.route?.path;
  if (typeof declared === 'string') return `${req.baseUrl}${declared === '/' ? '' : declared}`;
  return req.originalUrl.split('?')[0]!;
}

type Entry = Omit<Parameters<typeof prisma.auditLog.create>[0]['data'], 'actorName' | 'actorEmail'>;

async function write(entry: Entry) {
  try {
    const who = entry.actorId
      ? await prisma.user.findUnique({ where: { id: entry.actorId as string }, select: { fullName: true, email: true } })
      : null;
    // A failed sign-in has no session to say whose institution it is: the
    // account the email belongs to does, so that institution's admins see
    // attempts on their people's accounts.
    if (entry.kind === 'SIGN_IN_FAILED' && !entry.tenantId && entry.subject) {
      entry.tenantId = await tenantOfEmail(entry.subject as string);
    }
    await prisma.auditLog.create({ data: { ...entry, actorName: who?.fullName ?? null, actorEmail: who?.email ?? null } });
  } catch (err) {
    if (process.env.NODE_ENV !== 'test') console.error('[audit] could not record', entry.method, entry.path, err);
  }
}

async function tenantOfEmail(email: string): Promise<string | null> {
  const u = await prisma.user.findUnique({
    where: { email },
    select: {
      campusMember: { select: { college: { select: { tenantId: true } } } },
      candidate: { select: { college: { select: { tenantId: true } } } },
      adminMember: { select: { tenantId: true } },
    },
  });
  return u?.campusMember?.college.tenantId ?? u?.candidate?.college?.tenantId ?? u?.adminMember?.tenantId ?? null;
}
