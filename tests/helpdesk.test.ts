import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { Role } from '@prisma/client';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeStudent, systemRole } from './factories.js';
import { helpdeskDeskRouter, helpdeskRouter, responseTimes } from '../src/modules/helpdesk/helpdesk.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/** The Apli.ai helpdesk: tickets from anyone signed in, answered by the platform team, with response times. */

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

function appFor(session: Partial<SessionData>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: Partial<SessionData> }).session = { ...session };
    next();
  });
  app.use('/helpdesk', helpdeskRouter);
  app.use('/platform/helpdesk', helpdeskDeskRouter);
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

describe('helpdesk', () => {
  it('takes a request, rings the desk, times the first reply, reopens on a reply, and keeps tickets to their owner and the platform team', async () => {
    const opsUser = await db.user.create({ data: { email: `ops-${Math.random()}@apli.example`, fullName: 'Demo Ops', passwordHash: 'x', role: Role.ADMIN } });
    await db.adminMember.create({ data: { userId: opsUser.id, roleId: (await systemRole('admin.super')).id, tenantId: null } });
    const ops = appFor({ userId: opsUser.id, role: Role.ADMIN, isPlatform: true });
    const college = await makeCollege();
    const batch = await makeBatch(college.id);
    const s = await makeStudent(batch.id, { collegeId: college.id });
    const other = await makeStudent(batch.id, { collegeId: college.id });
    const me = appFor({ userId: s.user.id, role: Role.CANDIDATE });
    const them = appFor({ userId: other.user.id, role: Role.CANDIDATE });

    const raised = await me('POST', '/helpdesk', { category: 'NOT_WORKING', priority: 'URGENT', subject: 'Test will not open', body: 'The mock test page stays blank.', page: '/student/tests' });
    expect(raised.status).toBe(201);
    const id = raised.body.id;
    // Urgent: a first reply within 4 hours.
    expect(new Date(raised.body.respondBy).getTime() - new Date(raised.body.createdAt).getTime()).toBe(4 * 3_600_000);
    const bell = await db.notification.findMany({ where: { userId: opsUser.id, type: 'support' } });
    expect(bell.map((n) => n.title)).toEqual([`HD-${raised.body.number}: a new urgent help request`]);
    // The bell never carries what was written.
    expect(bell[0]!.body).not.toContain('blank');

    // Only the owner, and the platform team.
    expect((await them('GET', `/helpdesk/${id}`)).status).toBe(404);
    expect((await them('POST', `/helpdesk/${id}/messages`, { body: 'me too' })).status).toBe(404);
    expect((await me('GET', '/platform/helpdesk')).status).toBe(403);
    const uniAdmin = appFor({ userId: opsUser.id, role: Role.ADMIN, tenantId: college.tenantId, isPlatform: false });
    expect((await uniAdmin('GET', '/platform/helpdesk')).status).toBe(403);

    let list = await ops('GET', '/platform/helpdesk');
    expect(list.body.tickets.map((t: { id: string }) => t.id)).toContain(id);
    expect(list.body.stats.waitingOnDesk).toBeGreaterThanOrEqual(1);

    // The desk replies: the first-reply clock stops, and the person hears.
    const reply = await ops('POST', `/platform/helpdesk/${id}/messages`, { body: 'Please refresh the page; it was a cache issue.' });
    expect(reply.body).toMatchObject({ status: 'WAITING', takenById: opsUser.id });
    expect(reply.body.firstResponseAt).toBeTruthy();
    expect((await db.notification.count({ where: { userId: s.user.id, type: 'support', link: `/helpdesk/${id}` } }))).toBe(1);

    // Resolved by the desk, then the person replies: it opens again.
    await ops('POST', `/platform/helpdesk/${id}/messages`, { body: 'Closing this now.', resolve: true });
    const again = await me('POST', `/helpdesk/${id}/messages`, { body: 'Still blank for me.' });
    expect(again.body.status).toBe('OPEN');
    expect(again.body.messages.map((m: { fromDesk: boolean }) => m.fromDesk)).toEqual([false, true, true, false]);
    // The first reply time does not move.
    expect(again.body.firstResponseAt).toBe(reply.body.firstResponseAt);
    // The person can call it sorted.
    expect((await me('POST', `/helpdesk/${id}/resolve`)).body.status).toBe('RESOLVED');

    // At most five open at a time.
    for (let i = 0; i < 5; i++) await me('POST', '/helpdesk', { category: 'HOW_TO', subject: `Question ${i + 1}`, body: 'How do I do this?' });
    expect((await me('POST', '/helpdesk', { category: 'HOW_TO', subject: 'One more', body: 'How do I do this?' })).status).toBe(409);
    expect((await me('GET', '/helpdesk')).body.tickets).toHaveLength(6);
  });

  it('reports response times against the targets, counting an unanswered ticket past its target as late', async () => {
    const college = await makeCollege();
    const batch = await makeBatch(college.id);
    const s = await makeStudent(batch.id, { collegeId: college.id });
    const now = new Date('2027-03-10T12:00:00Z');
    const at = (h: number) => new Date(now.getTime() - h * 3_600_000);
    const base = { raisedById: s.user.id, roleAtRaise: 'CANDIDATE', category: 'HOW_TO' as const, subject: 'Demo' };
    // Replied in 2 h of a 24 h target, resolved in 10 h.
    await db.supportTicket.create({ data: { ...base, createdAt: at(30), respondBy: at(6), resolveBy: at(-42), firstResponseAt: at(28), resolvedAt: at(20), status: 'RESOLVED' } });
    // Replied in 6 h of a 4 h urgent target.
    await db.supportTicket.create({ data: { ...base, priority: 'URGENT', createdAt: at(10), respondBy: at(6), resolveBy: at(-14), firstResponseAt: at(4), status: 'WAITING' } });
    // No reply, 30 h in on a 24 h target: late and overdue.
    await db.supportTicket.create({ data: { ...base, createdAt: at(30), respondBy: at(6), resolveBy: at(-42) } });

    const r = await responseTimes(30, now);
    expect(r).toMatchObject({ raised: 3, urgent: 1, medianFirstReplyHours: 4, repliedOnTimePct: 33, resolved: 1, medianResolveHours: 10, resolvedOnTimePct: 100 });
    expect(r.overdueNow).toBeGreaterThanOrEqual(1);
  });
});
