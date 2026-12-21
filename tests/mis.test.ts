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

describe('colleges side by side', () => {
  it('compares picked colleges against the university, counts interviews, and keeps to its own colleges', async () => {
    const { admin, tenant, college, batch, a } = await world();
    const sister = await makeCollege('Demo Arts College', tenant.id);
    const sisterBatch = await makeBatch(sister.id);
    await makeStudent(sisterBatch.id, { collegeId: sister.id });

    // One interview round decided for a student of the first college.
    const company = await makeCompany();
    const recruiter = await makeRecruiter(company.id);
    const job = await makeJob(company.id, recruiter.id, { rounds: 1 });
    await db.round.updateMany({ where: { jobId: job.id }, data: { type: 'LIVE_INTERVIEW' } });
    const round = await db.round.findFirstOrThrow({ where: { jobId: job.id } });
    const season = await makeDrive(college.id, batch.id);
    const app = await db.application.create({ data: { candidateId: a.candidate.id, jobId: job.id, placementId: season.id } });
    await db.roundResult.create({ data: { applicationId: app.id, roundId: round.id, outcome: 'PASSED' } });

    const r = await admin('GET', `/mis/compare?colleges=${sister.id},${college.id}`);
    expect(r.status).toBe(200);
    // In the order picked.
    expect(r.body.colleges.map((c: { name: string }) => c.name)).toEqual(['Demo Arts College', 'Demo Engineering College']);
    expect(r.body.colleges[1].readiness.students).toBe(2);
    expect(r.body.colleges[1].interviews).toMatchObject({ sat: 1, cleared: 1, clearedPct: 100 });
    expect(r.body.colleges[0].interviews.sat).toBe(0);
    expect(r.body.university.readiness.students).toBe(3);
    expect(r.body.university.interviews.sat).toBe(1);

    const many = [];
    for (const i of [1, 2, 3]) many.push(await makeCollege(`Demo College ${i}`, tenant.id));
    expect((await admin('GET', `/mis/compare?colleges=${[college.id, sister.id, ...many.map((c) => c.id)].join(',')}`)).status).toBe(400);

    const other = await world();
    expect((await admin('GET', `/mis/compare?colleges=${college.id},${other.college.id}`)).status).toBe(400);
  });
});

describe('readiness by department, with the university’s own departments apart', () => {
  it('groups students by course and branch, and marks university departments first', async () => {
    const { admin, tenant, a, b } = await world();
    await db.candidate.update({ where: { id: a.candidate.id }, data: { course: 'B.E.', specialisation: 'Mechanical' } });
    await db.candidate.update({ where: { id: b.candidate.id }, data: { course: 'B.E.', specialisation: 'Civil' } });
    const type = await db.collegeType.upsert({ where: { name: 'University department' }, update: {}, create: { name: 'University department' } });
    const unit = await makeCollege('Demo University Departments', tenant.id);
    await db.college.update({ where: { id: unit.id }, data: { collegeTypeId: type.id } });
    const unitBatch = await makeBatch(unit.id);
    const c = await makeStudent(unitBatch.id, { collegeId: unit.id });
    await db.candidate.update({ where: { id: c.candidate.id }, data: { course: 'M.Sc.', specialisation: 'Physics' } });

    const r = await admin('GET', '/mis/readiness');
    expect(r.body.departments.map((d: { course: string; branch: string; students: number }) => [d.course, d.branch, d.students])).toEqual([
      ['B.E.', 'Civil', 1],
      ['B.E.', 'Mechanical', 1],
      ['M.Sc.', 'Physics', 1],
    ]);
    expect(r.body.colleges[0]).toMatchObject({ name: 'Demo University Departments', unit: true });
    expect(r.body.colleges[1]).toMatchObject({ unit: false });
    const options = await admin('GET', '/mis/options');
    expect(options.body.colleges[0]).toMatchObject({ id: unit.id, unit: true });
  });
});

describe('outcome targets', () => {
  it('counts from the records against the RFP numbers, lets the university set its own with dates, and shows pace', async () => {
    const { admin, tenant, college, batch, a, b } = await world();
    // One course of two lessons: a finishes it, b does one lesson.
    const course = await db.learnCourse.create({ data: { title: 'Demo percentages', isActive: true, tenantId: tenant.id } });
    const [l1, l2] = [
      await db.learnLesson.create({ data: { courseId: course.id, title: 'One', position: 1 } }),
      await db.learnLesson.create({ data: { courseId: course.id, title: 'Two', position: 2 } }),
    ];
    await db.learnProgress.createMany({
      data: [
        { lessonId: l1.id, candidateId: a.candidate.id, completedAt: new Date() },
        { lessonId: l2.id, candidateId: a.candidate.id, completedAt: new Date() },
        { lessonId: l1.id, candidateId: b.candidate.id, completedAt: new Date() },
      ],
    });
    // a is placed.
    const company = await makeCompany();
    const recruiter = await makeRecruiter(company.id);
    const job = await makeJob(company.id, recruiter.id, { rounds: 1 });
    const season = await makeDrive(college.id, batch.id);
    await db.application.create({ data: { candidateId: a.candidate.id, jobId: job.id, placementId: season.id, status: 'ACCEPTED' } });

    let r = await admin('GET', '/mis/targets');
    expect(r.status).toBe(200);
    const row = (k: string) => r.body.rows.find((x: { key: string }) => x.key === k);
    expect(r.body.targets).toMatchObject({ modules: 500, completions: 2000, placed: 200, isDefault: true });
    expect(row('completions')).toMatchObject({ value: 1, target: 2000 });
    expect(row('placed')).toMatchObject({ value: 1, pace: null });
    expect(row('modules').value).toBeGreaterThanOrEqual(1);

    // Its own targets, with dates: halfway through, 1 of 2 placed is on pace.
    const startsOn = new Date(Date.now() - 365 * 86_400_000).toISOString();
    const dueBy = new Date(Date.now() + 365 * 86_400_000).toISOString();
    r = await admin('PUT', '/mis/targets', { modules: 10, completions: 4, placed: 2, companies: 5, simulations: 3, startsOn, dueBy });
    expect(r.status).toBe(200);
    expect(r.body.elapsedPct).toBe(50);
    expect(row('placed')).toMatchObject({ target: 2, expected: 1, pace: 'ON_PACE' });
    expect(row('completions')).toMatchObject({ target: 4, expected: 2, pace: 'BEHIND' });
    expect((await admin('PUT', '/mis/targets', { modules: 10, completions: 4, placed: 2, companies: 5, simulations: 3, startsOn: dueBy, dueBy: startsOn })).status).toBe(400);

    r = await admin('DELETE', '/mis/targets');
    expect(r.body.targets.isDefault).toBe(true);
  });
});
