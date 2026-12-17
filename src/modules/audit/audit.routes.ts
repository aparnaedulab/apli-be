import { Router, type Request } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireRole } from '../../middleware/auth.js';
import { prisma } from '../../lib/prisma.js';
import { can } from '../roles/can.js';
import { isPlatform, requireTenantId } from '../tenants/tenant.context.js';

/**
 * Reading the audit trail: /api/audit.
 *
 * An institution's admins see their institution's activity. The platform team
 * sees one institution at a time, or - with ?scope=platform - everything,
 * including people who belong to no institution yet.
 *
 * Read-only: there is no route that changes or removes a row.
 */
export const auditRouter = Router();
auditRouter.use(requireRole('ADMIN'), can('audit:read'));

const KINDS = ['CHANGE', 'SIGN_IN', 'SIGN_IN_FAILED', 'SIGN_OUT', 'EXPORT', 'DENIED'] as const;

const query = z.object({
  kind: z.enum(KINDS).optional(),
  /** A name, an email or part of a path. */
  q: z.string().trim().max(200).optional(),
  outcome: z.enum(['ok', 'failed']).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  scope: z.enum(['institution', 'platform']).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(10).max(200).default(50),
});

function whereOf(req: Request, p: z.infer<typeof query>): Prisma.AuditLogWhereInput {
  const and: Prisma.AuditLogWhereInput[] = [];
  // The whole platform is the platform team's to read, and nobody else's.
  if (!(p.scope === 'platform' && isPlatform(req))) and.push({ tenantId: requireTenantId(req) });
  if (p.kind) and.push({ kind: p.kind });
  if (p.outcome === 'ok') and.push({ status: { lt: 400 } });
  if (p.outcome === 'failed') and.push({ status: { gte: 400 } });
  if (p.from) and.push({ at: { gte: p.from } });
  // "To" a date means to the end of that day.
  if (p.to) and.push({ at: { lt: new Date(p.to.getTime() + 24 * 60 * 60 * 1000) } });
  if (p.q) {
    and.push({
      OR: [
        { actorName: { contains: p.q } },
        { actorEmail: { contains: p.q } },
        { subject: { contains: p.q } },
        { path: { contains: p.q } },
        { ip: { startsWith: p.q } },
      ],
    });
  }
  return { AND: and };
}

/** What happened, in words an administrator reads: "Changed - grievances › college › resolve". */
export function describe(row: { method: string; route: string; params: unknown; kind: string }): string {
  if (row.kind === 'SIGN_IN') return 'Signed in';
  if (row.kind === 'SIGN_IN_FAILED') return 'Failed to sign in';
  if (row.kind === 'SIGN_OUT') return 'Signed out';
  const params = (row.params ?? {}) as Record<string, string>;
  const parts = row.route
    .replace(/^\/api\//, '')
    .split('/')
    .filter(Boolean)
    .map((seg) => (seg.startsWith(':') ? (seg === ':action' && params.action ? params.action : null) : seg))
    .filter((seg): seg is string => Boolean(seg))
    .map((seg) => seg.replace(/-/g, ' '));
  const verb =
    row.kind === 'EXPORT'
      ? 'Downloaded'
      : row.kind === 'DENIED'
        ? 'Refused'
        : ({ POST: 'Did', PUT: 'Changed', PATCH: 'Changed', DELETE: 'Deleted' } as Record<string, string>)[row.method] ?? row.method;
  return `${verb} - ${parts.join(' › ')}`;
}

const present = (r: Prisma.AuditLogGetPayload<object>) => ({
  id: r.id,
  at: r.at,
  kind: r.kind,
  what: describe(r),
  actor: r.actorName ?? r.subject ?? null,
  actorEmail: r.actorEmail ?? r.subject,
  actorRole: r.actorRole,
  method: r.method,
  path: r.path,
  route: r.route,
  params: r.params,
  fields: r.fields,
  status: r.status,
  ok: r.status < 400,
  ip: r.ip,
  userAgent: r.userAgent,
  durationMs: r.durationMs,
});

/** GET /api/audit */
auditRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const p = query.parse(req.query);
    const where = whereOf(req, p);
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const [rows, total, today] = await Promise.all([
      prisma.auditLog.findMany({ where, orderBy: { at: 'desc' }, skip: (p.page - 1) * p.pageSize, take: p.pageSize }),
      prisma.auditLog.count({ where }),
      prisma.auditLog.groupBy({ by: ['kind'], where: { AND: [where, { at: { gte: since } }] }, _count: { _all: true } }),
    ]);
    res.json({
      entries: rows.map(present),
      total,
      page: p.page,
      pageSize: p.pageSize,
      lastDay: Object.fromEntries(today.map((t) => [t.kind, t._count._all])),
    });
  }),
);

const csv = (v: unknown) => {
  const s = v === null || v === undefined ? '' : typeof v === 'string' ? v : JSON.stringify(v);
  // A leading = + - @ would run as a formula in a spreadsheet.
  const safe = /^[=+\-@]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
};

/** GET /api/audit/export - the same filters, as CSV (up to 50,000 rows). Downloading it is itself recorded. */
auditRouter.get(
  '/export',
  asyncHandler(async (req, res) => {
    const p = query.parse(req.query);
    const rows = await prisma.auditLog.findMany({ where: whereOf(req, p), orderBy: { at: 'desc' }, take: 50_000 });
    const head = ['When (UTC)', 'What', 'Kind', 'Who', 'Email', 'Role', 'Method', 'Path', 'Ids', 'Fields sent', 'Status', 'IP', 'Browser'];
    const lines = rows.map((r) => {
      const v = present(r);
      return [v.at.toISOString(), v.what, v.kind, v.actor, v.actorEmail, v.actorRole, v.method, v.path, v.params, v.fields, v.status, v.ip, v.userAgent]
        .map(csv)
        .join(',');
    });
    res
      .set({
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="audit-trail-${new Date().toISOString().slice(0, 10)}.csv"`,
      })
      .send(`﻿${head.map(csv).join(',')}\n${lines.join('\n')}\n`);
  }),
);
