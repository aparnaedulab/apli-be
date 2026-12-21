import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { Role } from '@prisma/client';
import { db } from './setup.js';
import { makeCollege, makeTenant, systemRole } from './factories.js';
import { actingUnitAdminRouter, actingUnitLeaveRouter } from '../src/modules/campus/actingUnit.js';
import { campusTeamRouter } from '../src/modules/campus/team.routes.js';
import { adminRouter } from '../src/modules/admin/admin.routes.js';
import { describeSession } from '../src/modules/tenants/tenant.session.js';
import { getActiveUser } from '../src/modules/auth/auth.service.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { UNIVERSITY_UNIT_TYPE } from '../src/lib/universityUnit.js';

/** The university admin stepping into its own departments' placement cells. */

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

/** One session object kept across requests, as a cookie would. */
function appFor(session: Partial<SessionData>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: Partial<SessionData> }).session = session;
    next();
  });
  app.use('/auth/acting', actingUnitLeaveRouter);
  app.use('/admin/departments', actingUnitAdminRouter);
  app.use('/campus/team', campusTeamRouter);
  app.use('/admin', adminRouter);
  app.get('/me', async (req, res, next) => {
    try {
      res.json(await describeSession(req, await getActiveUser(req.session.userId!)));
    } catch (err) {
      next(err);
    }
  });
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
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };
}

async function admin(tenantId: string, roleKey: string) {
  const u = await db.user.create({
    data: { email: `ua-${Math.random()}@demo-university.example`, fullName: 'Demo University Admin', passwordHash: 'x', role: Role.ADMIN },
  });
  await db.adminMember.create({ data: { userId: u.id, tenantId, roleId: (await systemRole(roleKey)).id } });
  const session: Partial<SessionData> = { userId: u.id, role: Role.ADMIN, tenantId };
  return { session, call: appFor(session) };
}

describe('university admin acting for its own departments', () => {
  it('enters a department as its placement officer, does the work, and steps back out', async () => {
    await Promise.all(['campus.officer', 'campus.viewer', 'admin.university', 'admin.auditor'].map(systemRole));
    const tenant = await makeTenant();
    const type = await db.collegeType.upsert({ where: { name: UNIVERSITY_UNIT_TYPE }, create: { name: UNIVERSITY_UNIT_TYPE }, update: {} });
    const unit = await makeCollege('Demo University Departments', tenant.id);
    await db.college.update({ where: { id: unit.id }, data: { collegeTypeId: type.id } });
    const affiliated = await makeCollege('Demo Affiliated College', tenant.id);
    const elsewhere = await makeCollege('Demo Other University Department', (await makeTenant()).id);
    await db.college.update({ where: { id: elsewhere.id }, data: { collegeTypeId: type.id } });

    const { session, call } = await admin(tenant.id, 'admin.university');

    // Only the university's own departments are offered.
    const list = await call('GET', '/admin/departments');
    expect(list.status).toBe(200);
    expect(list.body.access).toBe('full');
    expect(list.body.departments.map((d: { id: string }) => d.id)).toEqual([unit.id]);

    // An affiliated college runs its own cell; another university's department is not found.
    expect((await call('POST', `/admin/departments/${affiliated.id}/enter`)).status).toBe(403);
    expect((await call('POST', `/admin/departments/${elsewhere.id}/enter`)).status).toBe(404);
    expect(session.actingUnit).toBeUndefined();

    // Inside: a placement-cell session for the department, with the officer's powers.
    const enter = await call('POST', `/admin/departments/${unit.id}/enter`);
    expect(enter.status).toBe(200);
    expect(session).toMatchObject({ role: Role.CAMPUS, collegeId: unit.id, tenantId: tenant.id });
    const me = (await call('GET', '/me')).body.user;
    expect(me).toMatchObject({ role: 'CAMPUS', collegeId: unit.id, roleName: 'Placement officer', actingUnit: { collegeId: unit.id, access: 'full' } });
    expect(me.permissions).toContain('team:manage');

    // The department's own team page works without a placement-cell login of their own.
    const team = await call('GET', '/campus/team');
    expect(team.status).toBe(200);
    expect(team.body.myPermissions).toContain('team:manage');

    // The university's admin screens are closed until they step out.
    expect((await call('GET', '/admin/departments')).status).toBe(403);

    const leave = await call('POST', '/auth/acting/leave');
    expect(leave.status).toBe(200);
    expect(session.role).toBe(Role.ADMIN);
    expect(session.collegeId).toBeUndefined();
    expect(session.actingUnit).toBeUndefined();
    expect((await call('GET', '/me')).body.user).toMatchObject({ role: 'ADMIN' });
    expect((await call('GET', '/me')).body.user.actingUnit).toBeUndefined();
    expect((await call('GET', '/campus/team')).status).toBe(403);
    expect((await call('POST', '/auth/acting/leave')).status).toBe(400);
  });

  it('gives an admin who can only read colleges the read-only Viewer role inside', async () => {
    const tenant = await makeTenant();
    const type = await db.collegeType.upsert({ where: { name: UNIVERSITY_UNIT_TYPE }, create: { name: UNIVERSITY_UNIT_TYPE }, update: {} });
    const unit = await makeCollege('Demo University Sub-centre', tenant.id);
    await db.college.update({ where: { id: unit.id }, data: { collegeTypeId: type.id } });
    await Promise.all(['campus.officer', 'campus.viewer'].map(systemRole));

    const { call } = await admin(tenant.id, 'admin.auditor');
    expect((await call('GET', '/admin/departments')).body.access).toBe('read');
    expect((await call('POST', `/admin/departments/${unit.id}/enter`)).status).toBe(200);

    const me = (await call('GET', '/me')).body.user;
    expect(me).toMatchObject({ roleName: 'Viewer', actingUnit: { access: 'read' } });
    expect(me.permissions).not.toContain('team:manage');
    expect((await call('POST', '/campus/team/invites', { email: 'new@demo-university.example', roleId: 'x' })).status).toBe(403);
  });
});
