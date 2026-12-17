import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { Role } from '@prisma/client';
import { db } from './setup.js';
import { makeTenant, systemRole } from './factories.js';
import { auditTrail, kindOf } from '../src/modules/audit/auditTrail.js';
import { auditRouter, describe as describeRow } from '../src/modules/audit/audit.routes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { forbidden } from '../src/lib/errors.js';

/**
 * The audit trail: what is recorded, what is never recorded, and who can read it.
 */

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

type Session = Partial<SessionData>;

/** A tiny API with the recorder in front, as app.ts mounts it. */
function appFor(session: Session) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: Session }).session = { ...session };
    next();
  });
  const api = express.Router();
  api.use(auditTrail);
  const things = express.Router();
  things.put('/:id', (_req, res) => void res.json({ ok: true }));
  things.get('/:id', (_req, res) => void res.json({ ok: true }));
  things.get('/:id/sheet', (_req, res) => void res.type('text/csv').send('a,b\n'));
  things.delete('/:id', (_req, _res, next) => next(forbidden('Not yours.')));
  api.use('/things', things);
  api.use('/audit', auditRouter);
  app.use('/api', api);
  app.use(errorHandler);
  const server = app.listen(0);
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = text;
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: json as any };
  };
}

/** The recorder writes after the response; give it a moment. */
async function settle(count: number) {
  for (let i = 0; i < 40; i++) {
    if ((await db.auditLog.count()) >= count) return;
    await new Promise((r) => setTimeout(r, 25));
  }
}

describe('what is recorded', () => {
  it('sorts requests into kinds, and ignores plain reading', () => {
    expect(kindOf('POST', '/api/auth/login', 200, false)).toBe('SIGN_IN');
    expect(kindOf('POST', '/api/auth/login', 401, false)).toBe('SIGN_IN_FAILED');
    expect(kindOf('POST', '/api/auth/invite/abc/accept', 200, false)).toBe('SIGN_IN');
    expect(kindOf('POST', '/api/auth/logout', 200, false)).toBe('SIGN_OUT');
    expect(kindOf('PUT', '/api/things/1', 200, false)).toBe('CHANGE');
    expect(kindOf('PUT', '/api/things/1', 400, false)).toBe('CHANGE');
    expect(kindOf('GET', '/api/things/1', 403, false)).toBe('DENIED');
    expect(kindOf('GET', '/api/things/1/sheet', 200, true)).toBe('EXPORT');
    expect(kindOf('GET', '/api/things/1', 200, false)).toBeNull();
  });

  it('says what happened in words', () => {
    expect(describeRow({ kind: 'CHANGE', method: 'POST', route: '/api/grievances/college/:id/:action', params: { id: 'x', action: 'resolve' } })).toBe(
      'Did - grievances › college › resolve',
    );
    expect(describeRow({ kind: 'EXPORT', method: 'GET', route: '/api/reports/college/export', params: {} })).toBe('Downloaded - reports › college › export');
  });

  it('keeps who, what and the field names - never the values - and lets the institution read and download it', async () => {
    const tenant = await makeTenant();
    const other = await makeTenant();
    const user = await db.user.create({
      data: { email: `staff-${Math.random()}@demo-college.example`, fullName: 'Demo Staff', passwordHash: 'x', role: Role.CAMPUS },
    });
    const staff = appFor({ userId: user.id, role: Role.CAMPUS, tenantId: tenant.id });

    await staff('PUT', '/api/things/abc', { name: 'A secret value', marks: 99 });
    await staff('GET', '/api/things/abc'); // a plain read: not recorded
    await staff('GET', '/api/things/abc/sheet');
    expect((await staff('DELETE', '/api/things/abc')).status).toBe(403);
    // Someone signed in at another institution: not this institution's trail.
    const outsider = await db.user.create({
      data: { email: `o-${Math.random()}@demo-college.example`, fullName: 'Other', passwordHash: 'x', role: Role.CAMPUS },
    });
    await appFor({ userId: outsider.id, role: Role.CAMPUS, tenantId: other.id })('PUT', '/api/things/zzz', { a: 1 });
    await settle(4);

    const rows = await db.auditLog.findMany({ where: { tenantId: tenant.id }, orderBy: { at: 'asc' } });
    expect(rows.map((r) => r.kind)).toEqual(['CHANGE', 'EXPORT', 'DENIED']);
    expect(rows[0]).toMatchObject({ actorName: 'Demo Staff', route: '/api/things/:id', params: { id: 'abc' }, fields: ['name', 'marks'], status: 200 });
    expect(JSON.stringify(rows)).not.toContain('A secret value');

    // Reading it: the institution's auditor sees its own trail only.
    const auditor = await db.user.create({
      data: { email: `aud-${Math.random()}@demo-university.example`, fullName: 'Demo Auditor', passwordHash: 'x', role: Role.ADMIN },
    });
    await db.adminMember.create({ data: { userId: auditor.id, roleId: (await systemRole('admin.auditor')).id, tenantId: tenant.id } });
    const reader = appFor({ userId: auditor.id, role: Role.ADMIN, tenantId: tenant.id });
    const read = await reader('GET', '/api/audit?pageSize=50');
    expect(read.status).toBe(200);
    expect(read.body.entries.map((e: { path: string }) => e.path)).not.toContain('/api/things/zzz');
    expect((await reader('GET', '/api/audit?kind=DENIED')).body.total).toBe(1);
    expect((await reader('GET', '/api/audit?q=Demo%20Staff')).body.total).toBe(3);

    const file = await reader('GET', '/api/audit/export?kind=CHANGE');
    expect(file.status).toBe(200);
    expect(String(file.body)).toContain('Changed - things');
    // Only the platform team may ask for the whole platform.
    expect((await reader('GET', '/api/audit?scope=platform')).body.entries.map((e: { path: string }) => e.path)).not.toContain('/api/things/zzz');

    // Someone without audit:read cannot read it - and that refusal is itself recorded.
    expect((await staff('GET', '/api/audit')).status).toBe(403);
  });
});
