import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { Role } from '@prisma/client';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeCompany, makeDrive, makeJob, makeRecruiter, makeStudent, makeTenant, systemRole } from './factories.js';
import { misRouter } from '../src/modules/mis/mis.routes.js';
import { studentMockRouter } from '../src/modules/baseline/baseline.routes.js';
import { bandOf } from '../src/modules/mis/mis.service.js';
import { loadEvidence, loadEvidenceMany } from '../src/modules/practice/measured.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/** The MIS console: scheduled tests, readiness by batch and college, and drive readiness. */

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
  app.use('/mis', misRouter);
  app.use('/mocks', studentMockRouter);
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
    const type = res.headers.get('content-type') ?? '';
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, type, body: (type.includes('json') ? await res.json() : null) as any };
  };
}

async function world() {
  const tenant = await makeTenant();
  const college = await makeCollege('Demo Engineering College', tenant.id);
  const batch = await makeBatch(college.id);
  const a = await makeStudent(batch.id, { collegeId: college.id });
  const b = await makeStudent(batch.id, { collegeId: college.id });
  const adminUser = await db.user.create({
    data: { email: `uni-${Math.random()}@demo-university.example`, fullName: 'Demo Registrar', passwordHash: 'x', role: Role.ADMIN },
  });
  await db.adminMember.create({ data: { userId: adminUser.id, roleId: (await systemRole('admin.university')).id, tenantId: tenant.id } });
  const admin = appFor({ userId: adminUser.id, role: Role.ADMIN, tenantId: tenant.id });
  const test = await db.baselineTest.create({
    data: {
      kind: 'MOCK',
      title: 'Quantitative aptitude',
      stream: 'General',
      minutes: 20,
      isActive: true,
      questions: { create: { section: 'Quantitative', stem: 'What is 2 + 2?', options: ['3', '4'], answerIndex: 1, position: 1 } },
    },
  });
  return { tenant, college, batch, a, b, admin, test };
}

describe('tests scheduled for a batch', () => {
  it('sets a test for a batch, tells its students, and counts who took it in time', async () => {
    const { batch, a, b, admin, test, college } = await world();
    const now = Date.now();
    const made = await admin('POST', '/mis/schedules', {
      testId: test.id,
      batchIds: [batch.id],
      opensAt: new Date(now - 60_000).toISOString(),
      closesAt: new Date(now + 7 * 86400_000).toISOString(),
    });
    expect(made.status).toBe(201);
    expect(made.body[0]).toMatchObject({ state: 'OPEN', students: 2, onTime: 0, notStarted: 2 });
    expect(await db.notification.count({ where: { userId: { in: [a.user.id, b.user.id] }, type: 'test.scheduled' } })).toBe(2);

    // The student sees it set for them, and taking it counts.
    const student = appFor({ userId: a.user.id, role: Role.CANDIDATE, candidateId: a.candidate.id, collegeId: college.id, tenantId: batch.tenantId });
    const list = await student('GET', '/mocks');
    expect(list.body.tests.find((t: { id: string }) => t.id === test.id).scheduled).toMatchObject({ done: false });
    await student('POST', `/mocks/${test.id}/start`);
    const q = await db.baselineQuestion.findFirstOrThrow({ where: { testId: test.id } });
    await student('POST', `/mocks/${test.id}/submit`, { answers: { [q.id]: 1 } });
    expect((await student('GET', '/mocks')).body.tests.find((t: { id: string }) => t.id === test.id).scheduled.done).toBe(true);

    const after = await admin('GET', '/mis/schedules');
    expect(after.body[0]).toMatchObject({ onTime: 1, notStarted: 1, averagePercent: 100 });

    const file = await admin('GET', '/mis/schedules.xlsx');
    expect(file.status).toBe(200);
    expect(file.type).toContain('spreadsheetml');

    // Setting it again moves the window instead of adding a second.
    await admin('POST', '/mis/schedules', {
      testId: test.id,
      batchIds: [batch.id],
      opensAt: new Date(now - 60_000).toISOString(),
      closesAt: new Date(now + 14 * 86400_000).toISOString(),
    });
    expect(await db.testSchedule.count({ where: { testId: test.id } })).toBe(1);
  });

  it('refuses another institution’s batch, a window that closes before it opens, and people without the permission', async () => {
    const { admin, test, batch, a } = await world();
    const other = await world();
    const window = { opensAt: new Date().toISOString(), closesAt: new Date(Date.now() + 86400_000).toISOString() };
    expect((await admin('POST', '/mis/schedules', { testId: test.id, batchIds: [other.batch.id], ...window })).status).toBe(400);
    expect(
      (await admin('POST', '/mis/schedules', { testId: test.id, batchIds: [batch.id], opensAt: window.closesAt, closesAt: window.opensAt })).status,
    ).toBe(400);
    const student = appFor({ userId: a.user.id, role: Role.CANDIDATE, candidateId: a.candidate.id });
    expect((await student('GET', '/mis/schedules')).status).toBe(403);
    // The other institution sees none of this one's schedules.
    await admin('POST', '/mis/schedules', { testId: test.id, batchIds: [batch.id], ...window });
    expect((await other.admin('GET', '/mis/schedules')).body).toHaveLength(0);
  });
});

describe('readiness by batch and college', () => {
  it('reads many students exactly as it reads one', async () => {
    const { a, b, test } = await world();
    await db.baselineAttempt.create({
      data: { testId: test.id, candidateId: a.candidate.id, number: 1, status: 'COMPLETED', score: 1, total: 2, startedAt: new Date(), finishedAt: new Date() },
    });
    const many = await loadEvidenceMany([a.candidate.id, b.candidate.id]);
    expect(many.get(a.candidate.id)).toEqual(await loadEvidence(a.candidate.id));
    expect(many.get(b.candidate.id)!.mocks).toEqual([]);
  });

  it('bands readiness, and counts students with too little measured as not measured', async () => {
    expect([bandOf(null), bandOf(40), bandOf(55), bandOf(70)]).toEqual(['NOT_MEASURED', 'NOT_YET', 'NEARLY', 'READY']);
    const { admin, batch, college } = await world();
    const r = await admin('GET', '/mis/readiness');
    expect(r.status).toBe(200);
    expect(r.body.total).toMatchObject({ students: 2, notMeasured: 2 });
    expect(r.body.colleges).toEqual([expect.objectContaining({ id: college.id, students: 2 })]);
    expect(r.body.batches).toEqual([expect.objectContaining({ id: batch.id, students: 2 })]);
    expect((await admin('GET', '/mis/readiness.xlsx')).type).toContain('spreadsheetml');
  });
});

describe('students ready for a drive', () => {
  it('lists the eligible students of a drive’s season, and only at this institution', async () => {
    const { admin, batch, college, a } = await world();
    const company = await makeCompany();
    const recruiter = await makeRecruiter(company.id);
    const job = await makeJob(company.id, recruiter.id, { rounds: 1 });
    const placement = await makeDrive(college.id, batch.id);
    const drive = await db.campusDrive.create({
      data: { collegeId: college.id, placementId: placement.id, companyId: company.id, title: 'Campus visit', status: 'SCHEDULED', jobs: { create: { jobId: job.id } } },
    });
    // Nobody has shared their readiness yet: counted, never named.
    let r = await admin('GET', `/mis/drives/${drive.id}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ inSeason: 2, shared: 0, students: [] });
    expect(r.body.notShared).toBe(r.body.eligible);
    expect(r.body.ready + r.body.nearly + r.body.notYet + r.body.notMeasured).toBe(r.body.eligible);

    // One says yes: named. Then takes it back: gone again.
    await db.consentRecord.create({ data: { candidateId: a.candidate.id, purpose: 'share_readiness_with_college', granted: true } });
    r = await admin('GET', `/mis/drives/${drive.id}`);
    expect(r.body.students.map((s: { candidateId: string }) => s.candidateId)).toEqual([a.candidate.id]);
    expect(r.body.shared).toBe(1);
    await db.consentRecord.create({ data: { candidateId: a.candidate.id, purpose: 'share_readiness_with_college', granted: false, createdAt: new Date(Date.now() + 1000) } });
    expect((await admin('GET', `/mis/drives/${drive.id}`)).body.students).toEqual([]);
    expect((await admin('GET', `/mis/drives/${drive.id}/export`)).type).toContain('spreadsheetml');

    const other = await world();
    expect((await other.admin('GET', `/mis/drives/${drive.id}`)).status).toBe(404);
  });
});
