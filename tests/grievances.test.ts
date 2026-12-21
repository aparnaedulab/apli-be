import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { Role } from '@prisma/client';
import { db } from './setup.js';
import { makeApplication, makeBatch, makeCollege, makeCompany, makeDrive, makeJob, makeRecruiter, makeStudent, makeTenant, systemRole } from './factories.js';
import { grievanceRouter } from '../src/modules/grievances/grievance.routes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/**
 * Grievance redressal, through the real router.
 *
 * What matters: a grievance starts with the college it concerns and reaches
 * the university when the college misses its deadline or the raiser is not
 * satisfied; the university only ever sees what reached it; and nobody sees a
 * grievance that is not theirs to handle.
 */

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

type Session = Partial<SessionData>;
const DAY = 24 * 60 * 60 * 1000;

function appFor(session: Session) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: Session }).session = { ...session };
    next();
  });
  app.use('/g', grievanceRouter);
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

async function staff(collegeId: string, tenantId: string, roleKey = 'campus.officer') {
  const user = await db.user.create({
    data: { email: `staff-${Math.random()}@demo-college.example`, fullName: 'Demo Officer', passwordHash: 'x', role: Role.CAMPUS },
  });
  await db.campusMember.create({ data: { userId: user.id, collegeId, roleId: (await systemRole(roleKey)).id } });
  return appFor({ userId: user.id, role: Role.CAMPUS, collegeId, tenantId });
}

async function universityDesk(tenantId: string) {
  const user = await db.user.create({
    data: { email: `desk-${Math.random()}@demo-university.example`, fullName: 'Demo Registrar', passwordHash: 'x', role: Role.ADMIN },
  });
  await db.adminMember.create({ data: { userId: user.id, roleId: (await systemRole('admin.university')).id, tenantId } });
  return appFor({ userId: user.id, role: Role.ADMIN, tenantId });
}

async function world(withModule = true) {
  const tenant = await makeTenant();
  if (withModule) await db.tenantModule.create({ data: { tenantId: tenant.id, moduleKey: 'compliance.grievances', enabled: true } });
  const college = await makeCollege('Demo College', tenant.id);
  const batch = await makeBatch(college.id);
  const s = await makeStudent(batch.id, { collegeId: college.id });
  const student = appFor({ userId: s.user.id, role: Role.CANDIDATE, candidateId: s.candidate.id, tenantId: tenant.id });
  return { tenant, college, batch, studentUser: s.user, student };
}

const grievance = {
  category: 'APPLICATION',
  subject: 'Shortlist withdrawn without a reason',
  description: 'I was shortlisted for the analyst role and the shortlist was withdrawn the next day without any reason given.',
  reference: 'Data analyst, Demo Labs',
};

describe('a student grievance', () => {
  it('goes to the college, and to the university when the student is not satisfied', async () => {
    const w = await world();
    const officer = await staff(w.college.id, w.tenant.id);
    const desk = await universityDesk(w.tenant.id);

    const raised = await w.student('POST', '/g/mine', grievance);
    expect(raised.status).toBe(201);
    const g = raised.body.grievance;
    expect(g).toMatchObject({ level: 'COLLEGE', status: 'OPEN', raisedBy: null, ref: expect.stringMatching(/^G-\d{6}$/) });
    // Two days to reply, seven to resolve.
    expect(new Date(g.resolveBy).getTime() - new Date(g.createdAt).getTime()).toBeCloseTo(7 * DAY, -4);

    // The university does not see it while it is with the college; the student cannot skip ahead.
    expect((await desk('GET', '/g/university')).body.grievances).toEqual([]);
    expect((await w.student('POST', `/g/mine/${g.id}/escalate`, { text: 'Taking it higher.' })).status).toBe(409);

    // The college sees who raised it; its first reply is the acknowledgement.
    const seen = (await officer('GET', '/g/college')).body;
    expect(seen.summary.open).toBe(1);
    expect(seen.grievances[0].raisedBy.name).toBeTruthy();
    const replied = await officer('POST', `/g/college/${g.id}/reply`, { text: 'We are checking with the company.' });
    expect(replied.body.grievance).toMatchObject({ status: 'IN_PROGRESS' });
    expect(replied.body.grievance.acknowledgedAt).toBeTruthy();

    // A resolution needs words.
    expect((await officer('POST', `/g/college/${g.id}/resolve`, { text: 'Done.' })).status).toBe(400);
    const resolved = await officer('POST', `/g/college/${g.id}/resolve`, {
      text: 'The company withdrew the role for everyone; the shortlist was not about you.',
    });
    expect(resolved.body.grievance.status).toBe('RESOLVED');

    // The student is told, and is not satisfied.
    const notes = await db.notification.findMany({ where: { userId: w.studentUser.id, type: 'grievance.update' } });
    expect(notes.length).toBeGreaterThanOrEqual(2);
    const up = await w.student('POST', `/g/mine/${g.id}/escalate`, { text: 'The role is still listed for others.' });
    expect(up.body.grievance).toMatchObject({ level: 'UNIVERSITY', status: 'OPEN' });

    // The college can still read it, but no longer act on it.
    expect((await officer('GET', `/g/college/${g.id}`)).status).toBe(200);
    expect((await officer('POST', `/g/college/${g.id}/reply`, { text: 'Adding more.' })).status).toBe(409);

    // The university decides, and that is final.
    expect((await desk('GET', '/g/university')).body.summary.open).toBe(1);
    const decided = await desk('POST', `/g/university/${g.id}/resolve`, {
      text: 'The company re-opened the shortlist for this student after review.',
    });
    expect(decided.body.grievance).toMatchObject({ status: 'CLOSED', level: 'UNIVERSITY' });
    expect((await w.student('POST', `/g/mine/${g.id}/reply`, { text: 'One more thing.' })).status).toBe(409);

    const timeline = (await w.student('GET', `/g/mine/${g.id}`)).body.grievance.messages.map((m: { kind: string }) => m.kind);
    expect(timeline).toEqual(['RAISED', 'MESSAGE', 'RESOLVED', 'ESCALATED', 'RESOLVED']);
    // The student sees which office answered, not which person.
    expect((await w.student('GET', `/g/mine/${g.id}`)).body.grievance.messages[1]).toMatchObject({ by: 'COLLEGE', author: null });
  });

  it('escalates by itself when the college misses its deadline, and closes a resolution left alone', async () => {
    const w = await world();
    const officer = await staff(w.college.id, w.tenant.id);
    const a = (await w.student('POST', '/g/mine', grievance)).body.grievance;
    const b = (await w.student('POST', '/g/mine', { ...grievance, subject: 'A second, separate grievance' })).body.grievance;

    // Unanswered past two days: the student may now take it up.
    await db.grievance.update({ where: { id: a.id }, data: { respondBy: new Date(Date.now() - DAY) } });
    expect((await w.student('GET', `/g/mine/${a.id}`)).body.grievance.can.escalate).toBe(true);

    // Past seven days: it goes up on its own.
    await db.grievance.update({ where: { id: a.id }, data: { resolveBy: new Date(Date.now() - DAY) } });
    const after = (await w.student('GET', `/g/mine/${a.id}`)).body.grievance;
    expect(after).toMatchObject({ level: 'UNIVERSITY', status: 'OPEN' });
    expect(after.messages.at(-1)).toMatchObject({ by: 'SYSTEM', kind: 'ESCALATED' });
    expect((await officer('GET', '/g/college?level=UNIVERSITY')).body.grievances).toHaveLength(1);

    // Resolved and left for more than a week: closed.
    await officer('POST', `/g/college/${b.id}/resolve`, { text: 'Spoke to the company; they apologised and corrected it.' });
    await db.grievance.update({ where: { id: b.id }, data: { resolvedAt: new Date(Date.now() - 8 * DAY) } });
    expect((await w.student('GET', '/g/mine')).body.grievances.find((x: { id: string }) => x.id === b.id).status).toBe('CLOSED');
  });
});

describe('the institution’s own turnaround', () => {
  it('lets the university set its days, and uses them for what is raised next', async () => {
    const w = await world();
    const desk = await universityDesk(w.tenant.id);
    expect((await desk('GET', '/g/university/rules')).body.rules).toEqual({ respondDays: 2, collegeDays: 7, universityDays: 15, autoCloseDays: 7 });

    const rules = { respondDays: 1, collegeDays: 3, universityDays: 10, autoCloseDays: 14 };
    expect((await desk('PUT', '/g/university/rules', { ...rules, respondDays: 5 })).status).toBe(400); // reply due after resolve
    expect((await desk('PUT', '/g/university/rules', rules)).body.rules).toEqual(rules);

    const g = (await w.student('POST', '/g/mine', grievance)).body.grievance;
    const row = await db.grievance.findUniqueOrThrow({ where: { id: g.id } });
    const days = (d: Date) => Math.round((d.getTime() - row.createdAt.getTime()) / DAY);
    expect([days(row.respondBy), days(row.resolveBy)]).toEqual([1, 3]);

    // Resolved eight days ago: under a 14-day rule it stays open for the student to answer.
    const officer = await staff(w.college.id, w.tenant.id);
    await officer('POST', `/g/college/${g.id}/resolve`, { text: 'Spoke to the company; they apologised and corrected it.' });
    await db.grievance.update({ where: { id: g.id }, data: { resolvedAt: new Date(Date.now() - 8 * DAY) } });
    expect((await w.student('GET', `/g/mine/${g.id}`)).body.grievance.status).toBe('RESOLVED');

    // A college officer may not change the university's rules.
    expect((await officer('PUT', '/g/university/rules', rules)).status).toBe(403);
  });
});

describe('companies and colleges', () => {
  it('lets a company raise one about a college, straight to the university if it chooses', async () => {
    const w = await world();
    const company = await makeCompany();
    const rec = await makeRecruiter(company.id);
    const recruiter = appFor({ userId: rec.id, role: Role.COMPANY, companyId: company.id });
    const desk = await universityDesk(w.tenant.id);

    expect((await recruiter('POST', '/g/mine', { ...grievance, category: 'CONDUCT' })).status).toBe(400); // which college?
    const found = (await recruiter('GET', '/g/mine/colleges')).body.colleges;
    expect(found.map((c: { id: string }) => c.id)).toContain(w.college.id);

    const r = await recruiter('POST', '/g/mine', { ...grievance, category: 'CONDUCT', collegeId: w.college.id, direct: true });
    expect(r.body.grievance).toMatchObject({ level: 'UNIVERSITY', side: 'COMPANY' });
    expect((await desk('GET', '/g/university')).body.grievances).toHaveLength(1);
  });

  it('lets a company raise one about a student it knows, the university or Apli.ai, each to the right desk', async () => {
    const w = await world();
    const company = await makeCompany('Demo Labs');
    const rec = await makeRecruiter(company.id);
    const recruiter = appFor({ userId: rec.id, role: Role.COMPANY, companyId: company.id });
    const officer = await staff(w.college.id, w.tenant.id);
    const desk = await universityDesk(w.tenant.id);
    const admin = await db.user.create({ data: { email: `ops-${Math.random()}@demo-platform.example`, fullName: 'Demo Ops', passwordHash: 'x', role: Role.ADMIN } });
    const apli = appFor({ userId: admin.id, role: Role.ADMIN, isPlatform: true });

    // A student it has never dealt with cannot be named; one who applied can.
    const stranger = await makeStudent(w.batch.id, { collegeId: w.college.id });
    const applicant = await makeStudent(w.batch.id, { collegeId: w.college.id });
    const job = await makeJob(company.id, rec.id);
    await makeApplication(applicant.candidate.id, job.id, (await makeDrive(w.college.id, w.batch.id)).id);
    expect((await recruiter('GET', '/g/mine/students')).body.students).toEqual([{ id: applicant.candidate.id, name: applicant.user.fullName, college: 'Demo College', universityUnit: false, goesTo: 'COLLEGE' }]);
    expect((await recruiter('POST', '/g/mine', { ...grievance, about: 'STUDENT', candidateId: stranger.candidate.id })).status).toBe(400);
    const yours = (await recruiter('GET', '/g/mine/colleges')).body.colleges.find((c: { id: string }) => c.id === w.college.id);
    expect(yours.yours).toBe(true);

    const aboutStudent = (await recruiter('POST', '/g/mine', { ...grievance, about: 'STUDENT', candidateId: applicant.candidate.id })).body.grievance;
    expect(aboutStudent).toMatchObject({ about: 'STUDENT', level: 'COLLEGE', college: { id: w.college.id }, reference: `About ${applicant.user.fullName} · Data analyst, Demo Labs` });
    expect((await officer('GET', '/g/college')).body.grievances.map((g: { id: string }) => g.id)).toContain(aboutStudent.id);

    const aboutUni = (await recruiter('POST', '/g/mine', { ...grievance, about: 'UNIVERSITY' })).body.grievance;
    expect(aboutUni).toMatchObject({ about: 'UNIVERSITY', level: 'UNIVERSITY', college: null });
    expect((await desk('GET', '/g/university')).body.grievances.map((g: { id: string }) => g.id)).toEqual([aboutUni.id]);

    const aboutApli = (await recruiter('POST', '/g/mine', { ...grievance, about: 'PLATFORM' })).body.grievance;
    expect(aboutApli).toMatchObject({ about: 'PLATFORM', level: 'PLATFORM', college: null });
    // Only the Apli.ai team sees it, and its answer closes it.
    expect((await officer('GET', '/g/college')).body.grievances.map((g: { id: string }) => g.id)).not.toContain(aboutApli.id);
    expect((await desk('GET', '/g/university')).body.grievances.map((g: { id: string }) => g.id)).not.toContain(aboutApli.id);
    expect((await desk('GET', '/g/platform')).status).toBe(403);
    expect((await apli('GET', '/g/platform')).body.grievances.map((g: { id: string }) => g.id)).toEqual([aboutApli.id]);
    const done = await apli('POST', `/g/platform/${aboutApli.id}/resolve`, { text: 'Your verification is done; the delay was ours.' });
    expect(done.body.grievance).toMatchObject({ status: 'CLOSED', can: { escalate: false } });
  });

  it('puts the university’s own departments first, and routes a student with no college to their university or Apli.ai', async () => {
    const w = await world();
    const company = await makeCompany('Demo Labs');
    const rec = await makeRecruiter(company.id);
    const recruiter = appFor({ userId: rec.id, role: Role.COMPANY, companyId: company.id });
    const desk = await universityDesk(w.tenant.id);
    const type = await db.collegeType.create({ data: { name: 'University department' } });
    const unit = await makeCollege('Demo University Departments', w.tenant.id);
    await db.college.update({ where: { id: unit.id }, data: { collegeTypeId: type.id } });

    const colleges = (await recruiter('GET', '/g/mine/colleges')).body.colleges;
    expect(colleges[0]).toMatchObject({ id: unit.id, universityUnit: true });
    expect(colleges.find((c: { id: string }) => c.id === w.college.id).universityUnit).toBe(false);

    // Two students with no college: one on a university-wide batch, one from elsewhere. Both applied.
    const job = await makeJob(company.id, rec.id);
    const drive = await makeDrive(w.college.id, w.batch.id);
    const wide = await db.batch.create({ data: { name: 'Demo first year', tenantId: w.tenant.id } });
    const enrolled = await makeStudent(w.batch.id, { collegeId: w.college.id });
    await db.candidate.update({ where: { id: enrolled.candidate.id }, data: { collegeId: null } });
    await db.batchMembership.deleteMany({ where: { candidateId: enrolled.candidate.id } });
    await db.batchMembership.create({ data: { batchId: wide.id, candidateId: enrolled.candidate.id } });
    const outside = await makeStudent(w.batch.id, { collegeId: w.college.id });
    await db.candidate.update({ where: { id: outside.candidate.id }, data: { collegeId: null, otherCollege: 'Demo Faraway College' } });
    await db.batchMembership.deleteMany({ where: { candidateId: outside.candidate.id } });
    for (const s of [enrolled, outside]) await makeApplication(s.candidate.id, job.id, drive.id);

    const listed = (await recruiter('GET', '/g/mine/students')).body.students;
    expect(listed.find((s: { id: string }) => s.id === outside.candidate.id)).toMatchObject({ college: 'Demo Faraway College (not on Apli.ai)', goesTo: 'PLATFORM' });
    expect(listed.find((s: { id: string }) => s.id === enrolled.candidate.id)).toMatchObject({ goesTo: 'UNIVERSITY' });

    const a = (await recruiter('POST', '/g/mine', { ...grievance, about: 'STUDENT', candidateId: enrolled.candidate.id })).body.grievance;
    expect(a).toMatchObject({ about: 'STUDENT', level: 'UNIVERSITY', college: null });
    expect((await desk('GET', '/g/university')).body.grievances.map((g: { id: string }) => g.id)).toContain(a.id);
    const b = (await recruiter('POST', '/g/mine', { ...grievance, about: 'STUDENT', candidateId: outside.candidate.id })).body.grievance;
    expect(b).toMatchObject({ about: 'STUDENT', level: 'PLATFORM', college: null });
  });

  it('sends a college’s own grievance to the university', async () => {
    const w = await world();
    const officer = await staff(w.college.id, w.tenant.id);
    const r = await officer('POST', '/g/mine', { ...grievance, category: 'POSTING' });
    expect(r.body.grievance).toMatchObject({ level: 'UNIVERSITY', side: 'COLLEGE' });
  });
});

describe('the fences', () => {
  it('keeps grievances to the people who raised or handle them', async () => {
    const w = await world();
    const g = (await w.student('POST', '/g/mine', grievance)).body.grievance;

    // Another student, another college, another university: nothing.
    const s2 = await makeStudent(w.batch.id, { collegeId: w.college.id });
    const other = appFor({ userId: s2.user.id, role: Role.CANDIDATE, candidateId: s2.candidate.id, tenantId: w.tenant.id });
    expect((await other('GET', `/g/mine/${g.id}`)).status).toBe(404);

    const elsewhere = await world();
    const otherOfficer = await staff(elsewhere.college.id, elsewhere.tenant.id);
    expect((await otherOfficer('GET', `/g/college/${g.id}`)).status).toBe(404);
    expect((await (await universityDesk(elsewhere.tenant.id))('GET', `/g/university/${g.id}`)).status).toBe(404);

    // A coordinator does not handle grievances.
    const coordinator = await staff(w.college.id, w.tenant.id, 'campus.coordinator');
    expect((await coordinator('GET', '/g/college')).status).toBe(403);
  });

  it('is shut where the institution has it off', async () => {
    const w = await world(false);
    expect((await w.student('POST', '/g/mine', grievance)).status).toBe(403);
  });
});

describe('the desks hear about it', () => {
  it('rings the college desk for a new grievance and a reply, and the university desk when it comes up', async () => {
    const w = await world();
    const officer = await staff(w.college.id, w.tenant.id);
    await universityDesk(w.tenant.id);
    // Another college's desk hears nothing.
    const elsewhere = await makeCollege('Demo Other College', w.tenant.id);
    await staff(elsewhere.id, w.tenant.id);

    const deskNotes = async (where: object) =>
      db.notification.findMany({ where: { type: 'grievance.desk', user: where }, select: { title: true, body: true, link: true } });
    const atCollege = { campusMember: { collegeId: w.college.id } };
    const atOther = { campusMember: { collegeId: elsewhere.id } };
    const atUniversity = { adminMember: { tenantId: w.tenant.id } };

    const g = (await w.student('POST', '/g/mine', grievance)).body.grievance;
    let notes = await deskNotes(atCollege);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: `${g.ref}: a new grievance`, link: '/campus/grievances' });
    // The bell does not carry what the grievance says.
    expect(JSON.stringify(notes)).not.toContain(grievance.subject);

    await officer('POST', `/g/college/${g.id}/reply`, { text: 'We are checking with the company.' });
    // The officer's own reply rings nobody at the college.
    expect(await deskNotes(atCollege)).toHaveLength(1);
    await w.student('POST', `/g/mine/${g.id}/reply`, { text: 'Thank you, the role is still listed.' });
    expect(await deskNotes(atCollege)).toHaveLength(2);

    expect(await deskNotes(atUniversity)).toHaveLength(0);
    await officer('POST', `/g/college/${g.id}/resolve`, { text: 'The company withdrew the role for everyone, not only for you.' });
    const up = await w.student('POST', `/g/mine/${g.id}/escalate`, { text: 'The role is still listed for others.' });
    expect(up.body).toMatchObject({ grievance: { level: 'UNIVERSITY' } });
    notes = await deskNotes(atUniversity);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: `${g.ref}: came up from a college`, link: '/admin/grievances' });
    expect(await deskNotes(atOther)).toHaveLength(0);
  });
});
