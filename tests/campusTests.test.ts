import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { Role } from '@prisma/client';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeCompany, makeDrive, makeJob, makePosting, makeRecruiter, makeStudent, makeTenant, systemRole } from './factories.js';
import { campusMockRouter, institutionMockRouter, studentMockRouter } from '../src/modules/baseline/baseline.routes.js';
import { campusReadyRouter, campusTestsRouter } from '../src/modules/campus/campusTests.routes.js';
import { misRouter } from '../src/modules/mis/mis.routes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/** A college's own tests, set for its own batches, with results per batch. */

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
  app.use('/campus/tests/library', campusMockRouter);
  app.use('/campus/tests', campusTestsRouter);
  app.use('/campus/ready', campusReadyRouter);
  app.use('/admin/mock-tests', institutionMockRouter);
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
    return { status: res.status, body: (type.includes('json') ? await res.json() : null) as any };
  };
}

async function tpoOf(collegeId: string, role = 'campus.officer') {
  const u = await db.user.create({ data: { email: `tpo-${Math.random()}@demo-college.example`, fullName: 'Demo TPO', passwordHash: 'x', role: Role.CAMPUS } });
  await db.campusMember.create({ data: { userId: u.id, collegeId, roleId: (await systemRole(role)).id } });
  return appFor({ userId: u.id, role: Role.CAMPUS, collegeId });
}

async function world() {
  const tenant = await makeTenant();
  const college = await makeCollege('College A', tenant.id);
  const sister = await makeCollege('College B', tenant.id);
  const batch = await makeBatch(college.id);
  const sisterBatch = await makeBatch(sister.id);
  const a = await makeStudent(batch.id, { collegeId: college.id });
  const b = await makeStudent(batch.id, { collegeId: college.id });
  const s = await makeStudent(sisterBatch.id, { collegeId: sister.id });
  const student = (x: typeof a, collegeId: string) =>
    appFor({ userId: x.user.id, role: Role.CANDIDATE, candidateId: x.candidate.id, collegeId, tenantId: tenant.id });
  return { tenant, college, sister, batch, sisterBatch, a, b, s, student, tpo: await tpoOf(college.id) };
}

/** Writes a one-question test in the college's library and publishes it. */
async function liveCollegeTest(tpo: Awaited<ReturnType<typeof tpoOf>>) {
  const made = await tpo('POST', '/campus/tests/library', { kind: 'MOCK', title: 'College A unit test', stream: 'General', minutes: 15, proctored: false });
  expect(made.status).toBe(201);
  const id = made.body.id as string;
  const q = await tpo('POST', `/campus/tests/library/${id}/questions`, {
    section: 'Quantitative',
    stem: 'What is 3 + 4?',
    kind: 'one',
    options: ['6', '7', '8'],
    answerIndex: 1,
  });
  expect(q.status).toBeLessThan(300);
  expect((await tpo('POST', `/campus/tests/library/${id}/activate`)).status).toBeLessThan(300);
  return id;
}

describe("a college's own tests", () => {
  it('are seen by its students only, not the rest of the university', async () => {
    const w = await world();
    const id = await liveCollegeTest(w.tpo);

    const mine = await w.student(w.a, w.college.id)('GET', '/mocks');
    expect(mine.body.tests.find((t: { id: string }) => t.id === id)).toMatchObject({ fromCollege: true });
    const sister = await w.student(w.s, w.sister.id)('GET', '/mocks');
    expect(sister.body.tests.find((t: { id: string }) => t.id === id)).toBeUndefined();
    expect((await w.student(w.s, w.sister.id)('POST', `/mocks/${id}/start`)).status).toBe(404);

    // Not in the university's library, and not in another college's.
    const other = await tpoOf(w.sister.id);
    expect((await other('GET', '/campus/tests/library')).body.find?.((t: { id: string }) => t.id === id)).toBeUndefined();
    expect((await other('GET', `/campus/tests/library/${id}`)).status).toBe(404);
  });

  it('can be set for its own batches only, and the results come back per batch', async () => {
    const w = await world();
    const id = await liveCollegeTest(w.tpo);
    const opts = await w.tpo('GET', '/campus/tests/options');
    expect(opts.body.tests.find((t: { id: string }) => t.id === id)).toMatchObject({ ours: true });
    expect(opts.body.batches.map((b: { id: string }) => b.id)).toEqual([w.batch.id]);

    const window = { opensAt: new Date(Date.now() - 60_000).toISOString(), closesAt: new Date(Date.now() + 86400_000).toISOString() };
    expect((await w.tpo('POST', '/campus/tests/schedules', { testId: id, batchIds: [w.sisterBatch.id], ...window })).status).toBe(400);
    const set = await w.tpo('POST', '/campus/tests/schedules', { testId: id, batchIds: [w.batch.id], ...window });
    expect(set.status).toBe(201);
    expect(set.body[0]).toMatchObject({ setBy: 'COLLEGE', mine: true, students: 2 });
    const told = await db.notification.findFirstOrThrow({ where: { userId: w.a.user.id, type: 'test.scheduled' } });
    expect(told.body).toMatch(/placement cell sees your score/);

    // One student takes it and gets it right.
    const me = w.student(w.a, w.college.id);
    await me('POST', `/mocks/${id}/start`);
    const q = await db.baselineQuestion.findFirstOrThrow({ where: { testId: id } });
    await me('POST', `/mocks/${id}/submit`, { answers: { [q.id]: 1 } });

    const detail = await w.tpo('GET', `/campus/tests/schedules/${set.body[0].id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.averagePercent).toBe(100);
    expect(detail.body.students.map((s: { status: string }) => s.status).sort()).toEqual(['NOT_STARTED', 'ON_TIME']);
    expect(detail.body.sections).toEqual([{ name: 'Quantitative', percent: 100 }]);
    expect(detail.body.hardest[0]).toMatchObject({ answered: 1, right: 1, percent: 100 });

    // The university sees it in its MIS, set by the college; another college does not.
    expect((await tpoOf(w.sister.id).then((t) => t('GET', '/campus/tests/schedules'))).body).toHaveLength(0);
    expect((await tpoOf(w.sister.id).then((t) => t('GET', `/campus/tests/schedules/${set.body[0].id}`))).status).toBe(404);
  });

  it('cannot move or remove a test the university set, and a verifier cannot set tests', async () => {
    const w = await world();
    const uniTest = await db.baselineTest.create({
      data: { kind: 'MOCK', title: 'University aptitude', isActive: true, tenantId: w.tenant.id, questions: { create: { section: 'Verbal', stem: 'Pick the synonym of quick.', options: ['fast', 'slow'], answerIndex: 0 } } },
    });
    const uni = await db.testSchedule.create({
      data: { tenantId: w.tenant.id, testId: uniTest.id, batchId: w.batch.id, opensAt: new Date(), closesAt: new Date(Date.now() + 86400_000) },
    });
    const window = { opensAt: new Date().toISOString(), closesAt: new Date(Date.now() + 2 * 86400_000).toISOString() };
    expect((await w.tpo('POST', '/campus/tests/schedules', { testId: uniTest.id, batchIds: [w.batch.id], ...window })).status).toBe(409);
    expect((await w.tpo('DELETE', `/campus/tests/schedules/${uni.id}`)).status).toBe(404);
    const list = await w.tpo('GET', '/campus/tests/schedules');
    expect(list.body[0]).toMatchObject({ setBy: 'UNIVERSITY', mine: false });

    const verifier = await tpoOf(w.college.id, 'campus.verifier');
    expect((await verifier('POST', '/campus/tests/schedules', { testId: uniTest.id, batchIds: [w.batch.id], ...window })).status).toBe(403);
  });
});

describe('who is ready for a company or a drive, for a college', () => {
  it('covers its own students only, names only those who share, and reaches a company through postings and drives', async () => {
    const w = await world();
    const company = await makeCompany('Demo Optics');
    const rec = await makeRecruiter(company.id);
    const posted = await makeJob(company.id, rec.id, { rounds: 1 });
    const onDrive = await makeJob(company.id, rec.id, { rounds: 1 });
    const season = await makeDrive(w.college.id, w.batch.id);
    await makePosting(posted.id, season.id);
    const drive = await db.campusDrive.create({
      data: { collegeId: w.college.id, placementId: season.id, companyId: company.id, title: 'Campus visit', status: 'SCHEDULED', jobs: { create: { jobId: onDrive.id } } },
    });
    // The sister college's season, with the same company: not this college's business.
    const sisterSeason = await makeDrive(w.sister.id, w.sisterBatch.id);
    await makePosting((await makeJob(company.id, rec.id, { rounds: 1 })).id, sisterSeason.id);

    const pick = await w.tpo('GET', '/campus/ready');
    expect(pick.body.drives.map((d: { id: string }) => d.id)).toEqual([drive.id]);
    expect(pick.body.companies).toEqual([{ id: company.id, name: 'Demo Optics', roles: 2 }]);

    const byCompany = await w.tpo('GET', `/campus/ready/companies/${company.id}`);
    expect(byCompany.status).toBe(200);
    expect(byCompany.body).toMatchObject({ inSeason: 2, shared: 0, students: [] });
    expect(byCompany.body.roles).toHaveLength(2);

    await db.consentRecord.create({ data: { candidateId: w.a.candidate.id, purpose: 'share_readiness_with_college', granted: true } });
    const byDrive = await w.tpo('GET', `/campus/ready/drives/${drive.id}`);
    expect(byDrive.body.students.map((s: { candidateId: string }) => s.candidateId)).toEqual([w.a.candidate.id]);

    // Readiness by department: this college's students only.
    const depts = await w.tpo('GET', '/campus/ready/departments');
    expect(depts.status).toBe(200);
    expect(depts.body.total.students).toBe(2);
    expect(depts.body.departments.reduce((n: number, d: { students: number }) => n + d.students, 0)).toBe(2);

    const other = await tpoOf(w.sister.id);
    expect((await other('GET', `/campus/ready/drives/${drive.id}`)).status).toBe(404);
    // For the sister college the company reaches only its own season.
    expect((await other('GET', `/campus/ready/companies/${company.id}`)).body).toMatchObject({ inSeason: 1 });
  });
});

describe('engagement against performance, for a college', () => {
  it('sorts students by practice and readiness, counts everyone, and names only those who share', async () => {
    const { groupOf, ACTIVE_DAYS } = await import('../src/modules/mis/engagement.service.js');
    expect(groupOf(ACTIVE_DAYS, 40)).toBe('ACTIVE_STRUGGLING');
    expect(groupOf(ACTIVE_DAYS, 80)).toBe('ACTIVE_ON_TRACK');
    expect(groupOf(ACTIVE_DAYS, null)).toBe('ACTIVE_NEW');
    expect(groupOf(ACTIVE_DAYS - 1, 80)).toBe('QUIET_ON_TRACK');
    expect(groupOf(0, null)).toBe('QUIET_BEHIND');

    const w = await world();
    const q = await db.aptitudeQuestion.create({ data: { section: 'QUANT', topic: 'Percentages', stem: 'Demo?', options: ['1', '2'], answerIndex: 0 } });
    // a practises on five different days this month; b not at all.
    for (let d = 1; d <= 5; d++) {
      await db.aptitudeAttempt.create({ data: { candidateId: w.a.candidate.id, questionId: q.id, chosenIndex: 1, correct: false, createdAt: new Date(Date.now() - d * 86_400_000) } });
    }
    // The sister college's student practises too: not this college's business.
    await db.aptitudeAttempt.create({ data: { candidateId: w.s.candidate.id, questionId: q.id, chosenIndex: 1, correct: false } });

    let r = await w.tpo('GET', '/campus/ready/engagement');
    expect(r.status).toBe(200);
    expect(r.body.total).toMatchObject({ students: 2, active: 1, activePct: 50 });
    expect(r.body.total.counts.QUIET_BEHIND).toBe(1);
    expect(r.body.total.counts.ACTIVE_STRUGGLING + r.body.total.counts.ACTIVE_NEW).toBe(1);
    expect(r.body.batches).toHaveLength(1);
    // Nobody shares yet: nobody is named, and no one's days are ever sent.
    expect(r.body.named).toEqual({ ACTIVE_STRUGGLING: [], QUIET_BEHIND: [] });
    expect(JSON.stringify(r.body)).not.toContain('"days"');

    await db.consentRecord.create({ data: { candidateId: w.b.candidate.id, purpose: 'share_readiness_with_college', granted: true } });
    r = await w.tpo('GET', '/campus/ready/engagement');
    expect(r.body.named.QUIET_BEHIND.map((s: { candidateId: string }) => s.candidateId)).toEqual([w.b.candidate.id]);
  });
});
