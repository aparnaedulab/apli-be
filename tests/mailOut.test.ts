import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { Role } from '@prisma/client';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeCompany, makeRecruiter, makeStudent, makeTenant, systemRole } from './factories.js';

/** Email to a chosen list of people. Nothing is really sent - the mailer is a stand-in. */

const sendMail = vi.fn(async () => ({ sent: true as const }));
vi.mock('../src/lib/mailer.js', () => ({ sendMail: (...args: unknown[]) => sendMail(...(args as [])), mailIsConfigured: () => true }));
const { mailOutRouter } = await import('../src/modules/mail/campaign.js');
const { errorHandler } = await import('../src/middleware/errorHandler.js');

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});
beforeEach(() => sendMail.mockClear());

function appFor(session: Partial<SessionData>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: Partial<SessionData> }).session = { ...session };
    next();
  });
  app.use('/m', mailOutRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };
}

async function admin(tenantId: string | null, roleKey = 'admin.university') {
  const u = await db.user.create({ data: { email: `adm-${Math.random()}@demo-university.example`, fullName: 'Demo Registrar', passwordHash: 'x', role: Role.ADMIN } });
  await db.adminMember.create({ data: { userId: u.id, roleId: (await systemRole(roleKey)).id, tenantId } });
  return appFor(tenantId ? { userId: u.id, role: Role.ADMIN, tenantId } : { userId: u.id, role: Role.ADMIN, isPlatform: true });
}

const waitDone = async (id: string) => {
  for (let i = 0; i < 50; i++) {
    const c = await db.mailCampaign.findUniqueOrThrow({ where: { id } });
    if (c.status === 'DONE') return c;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('still sending');
};

describe('email to a chosen list', () => {
  it('previews, sends to exactly the chosen students, records it, and keeps to its own university', async () => {
    const tenant = await makeTenant();
    const a = await makeCollege('Demo College A', tenant.id);
    const b = await makeCollege('Demo College B', tenant.id);
    const batchA = await makeBatch(a.id);
    const batchB = await makeBatch(b.id);
    const s1 = await makeStudent(batchA.id, { collegeId: a.id });
    const s2 = await makeStudent(batchA.id, { collegeId: a.id });
    await makeStudent(batchB.id, { collegeId: b.id });
    // An inactive account is never mailed.
    await db.user.update({ where: { id: s2.user.id }, data: { isActive: false } });
    // Another university's student.
    const other = await makeTenant();
    const oc = await makeCollege('Demo Other', other.id);
    await makeStudent((await makeBatch(oc.id)).id, { collegeId: oc.id });

    const uni = await admin(tenant.id);
    const audience = { kind: 'STUDENTS', collegeIds: [a.id] };
    const p = await uni('POST', '/m/preview', { audience });
    expect(p.body).toMatchObject({ count: 1, tooMany: false });
    expect((await uni('POST', '/m/preview', { audience: { kind: 'STUDENTS' } })).body.count).toBe(2);

    const sent = await uni('POST', '/m', { audience, subject: 'Aptitude week', body: 'The aptitude week starts on Monday.\n\nBring your ID card.' });
    expect(sent.status).toBe(202);
    const c = await waitDone(sent.body.campaign.id);
    expect(c).toMatchObject({ recipients: 1, sent: 1, failed: 0, tenantId: tenant.id });
    expect(sendMail).toHaveBeenCalledTimes(1);
    const [msg] = sendMail.mock.calls[0] as unknown as [{ to: string; subject: string; text: string; html: string }];
    expect(msg.to).toBe(s1.user.email);
    expect(msg.text).toContain(`Sent by ${tenant.name} through Apli.ai`);
    // Blank lines make paragraphs.
    expect(msg.html.match(/<p /g)).toHaveLength(3);

    const list = await uni('GET', '/m');
    expect(list.body.campaigns).toHaveLength(1);
    expect(list.body.campaigns[0]).toMatchObject({ subject: 'Aptitude week', sent: 1, sentBy: 'Demo Registrar' });

    // A university cannot reach recruiters, or another university.
    expect((await uni('POST', '/m/preview', { audience: { kind: 'RECRUITERS' } })).status).toBe(403);
    expect((await uni('POST', '/m/preview', { audience: { kind: 'STUDENTS', tenantId: other.id } })).status).toBe(403);
    expect((await uni('POST', '/m', { audience: { kind: 'STUDENTS', collegeIds: [oc.id] }, subject: 'Hello there', body: 'Nobody should get this one.' })).status).toBe(400);
    // The other university does not see this send.
    expect((await (await admin(other.id))('GET', '/m')).body.campaigns).toEqual([]);
  });

  it('lets the platform team write to recruiters, and keeps the screen from people without the permission', async () => {
    const company = await makeCompany();
    await db.company.update({ where: { id: company.id }, data: { status: 'VERIFIED' } });
    await makeRecruiter(company.id);
    const ops = await admin(null, 'admin.super');
    expect((await ops('POST', '/m/preview', { audience: { kind: 'RECRUITERS' } })).body.count).toBeGreaterThanOrEqual(1);

    const tenant = await makeTenant();
    const onboarding = await admin(tenant.id, 'admin.onboarding');
    expect((await onboarding('POST', '/m/preview', { audience: { kind: 'STUDENTS' } })).status).toBe(403);
  });
});
