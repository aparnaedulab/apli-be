import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { Role } from '@prisma/client';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeCompany, makeRecruiter, makeStudent, makeTenant, systemRole } from './factories.js';
import { homeAdminRouter } from '../src/modules/landing/homeAdmin.js';
import { landingRouter } from '../src/modules/landing/landing.js';
import { saveReview } from '../src/modules/studentApp/studentApp.service.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/** The home page from the platform console: approving reviews, and its editable text. */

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
  app.use('/platform/home', homeAdminRouter);
  app.use('/public', landingRouter);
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

async function platformAdmin() {
  const u = await db.user.create({ data: { email: `ops-${Math.random()}@apli.example`, fullName: 'Demo Ops', passwordHash: 'x', role: Role.ADMIN } });
  await db.adminMember.create({ data: { userId: u.id, roleId: (await systemRole('admin.super')).id, tenantId: null } });
  return appFor({ userId: u.id, role: Role.ADMIN, isPlatform: true });
}

describe('home page reviews and text', () => {
  it('shows a review only once approved, re-checks it when the student changes it, and keeps text to the platform team', async () => {
    const ops = await platformAdmin();
    const college = await makeCollege();
    const batch = await makeBatch(college.id);
    const company = await makeCompany('Demo Pricing Works');
    const rec = await makeRecruiter(company.id);
    const sim = await db.workSimulation.create({
      data: { companyId: company.id, createdById: rec.id, slug: `demo-${Math.random().toString(36).slice(2, 8)}`, title: 'Demo pricing check', summary: 'Work out a price.', field: 'Finance', level: 'BEGINNER', hours: 2, skills: [], status: 'LIVE' },
    });
    const s = await makeStudent(batch.id, { collegeId: college.id });
    await db.workSimulationRun.create({ data: { simulationId: sim.id, candidateId: s.candidate.id, status: 'COMPLETED', completedAt: new Date() } });
    await db.company.update({ where: { id: company.id }, data: { status: 'VERIFIED' } });

    await saveReview(s.candidate.id, sim.slug, { stars: 5, comment: 'The brief read like a real ticket.', onHomePage: true });
    const visitor = appFor({});
    expect((await visitor('GET', '/public/landing')).body.reviews).toEqual([]);

    const queue = await ops('GET', '/platform/home');
    expect(queue.body.counts).toMatchObject({ PENDING: 1, APPROVED: 0 });
    const id = queue.body.reviews[0].id;
    expect(queue.body.reviews[0]).toMatchObject({ quote: 'The brief read like a real ticket.', shown: true });
    await ops('POST', `/platform/home/reviews/${id}`, { decision: 'APPROVED' });
    expect((await visitor('GET', '/public/landing')).body.reviews).toHaveLength(1);

    // New words go back for a look.
    await saveReview(s.candidate.id, sim.slug, { stars: 5, comment: 'Changed my mind about the wording.', onHomePage: true });
    expect((await visitor('GET', '/public/landing')).body.reviews).toEqual([]);
    expect((await ops('GET', '/platform/home')).body.counts.PENDING).toBe(1);
    await ops('POST', `/platform/home/reviews/${id}`, { decision: 'HIDDEN' });
    expect((await ops('GET', '/platform/home?status=HIDDEN')).body.reviews).toHaveLength(1);

    // Text: saved overrides reach the public page; empty fields fall back to the page's own words.
    expect((await ops('PUT', '/platform/home/text', { title1: 'Real work first.', notice: 'Registrations open for 2027.' })).status).toBe(200);
    const text = (await visitor('GET', '/public/landing')).body.text;
    expect(text).toMatchObject({ title1: 'Real work first.', notice: 'Registrations open for 2027.', lede: '' });
    expect((await ops('PUT', '/platform/home/text', { lede: 'x'.repeat(400) })).status).toBe(400);

    // A university admin cannot touch it.
    const tenant = await makeTenant();
    const u = await db.user.create({ data: { email: `uni-${Math.random()}@demo-university.example`, fullName: 'Demo Registrar', passwordHash: 'x', role: Role.ADMIN } });
    await db.adminMember.create({ data: { userId: u.id, roleId: (await systemRole('admin.university')).id, tenantId: tenant.id } });
    const uni = appFor({ userId: u.id, role: Role.ADMIN, tenantId: tenant.id });
    expect((await uni('GET', '/platform/home')).status).toBe(403);
  });
});
