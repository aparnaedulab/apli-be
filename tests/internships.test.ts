import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { Role } from '@prisma/client';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeStudent, makeTenant, systemRole } from './factories.js';
import { internshipRouter } from '../src/modules/internships/internship.routes.js';
import { suggestCredits, weekStartOf } from '../src/modules/internships/internship.service.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/**
 * NEP internships, through the real router.
 *
 * What matters is what a demo would not show: a week cannot be logged twice,
 * the mentor's link is stored only as a hash and works once, and a college
 * never sees - let alone decides on - another college's internship.
 */

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

type Session = Partial<SessionData>;

function appFor(session: Session) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: Session }).session = { ...session };
    next();
  });
  app.use('/internships', internshipRouter);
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

const DAY = 24 * 60 * 60 * 1000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** A tenant with (or without) the internships module, one college in it, and a student. */
async function world(withModule = true) {
  const tenant = await makeTenant();
  if (withModule) {
    await db.tenantModule.create({ data: { tenantId: tenant.id, moduleKey: 'compliance.internships', enabled: true } });
  }
  const college = await makeCollege('Demo College', tenant.id);
  const batch = await makeBatch(college.id);
  const { user, candidate } = await makeStudent(batch.id, { collegeId: college.id });
  const student = appFor({ userId: user.id, role: Role.CANDIDATE, candidateId: candidate.id, tenantId: tenant.id });
  return { tenant, college, candidate, student };
}

async function officerFor(collegeId: string, tenantId: string) {
  const user = await db.user.create({
    data: { email: `tpo-${Math.random()}@demo-college.example`, fullName: 'Demo Officer', passwordHash: 'x', role: Role.CAMPUS },
  });
  await db.campusMember.create({
    data: { userId: user.id, collegeId, roleId: (await systemRole('campus.officer')).id },
  });
  return appFor({ userId: user.id, role: Role.CAMPUS, collegeId, tenantId });
}

const proposal = (start: Date, end: Date) => ({
  organisation: 'Demo Labs',
  role: 'Data analyst intern',
  mode: 'On site',
  startDate: iso(start),
  endDate: iso(end),
  hoursPerWeek: 10,
  mentorName: 'Demo Mentor',
  mentorEmail: 'mentor@demo-company.example',
});

describe('the credit and week maths', () => {
  it('suggests credits at 30 hours each, to the nearest half', () => {
    const start = new Date('2026-06-01T00:00:00Z');
    // 8 weeks x 10 h = 80 h → 2.67 → 2.5
    expect(suggestCredits(10, start, new Date('2026-07-26T00:00:00Z'))).toBe(2.5);
    // 4 weeks x 40 h = 160 h → 5.33 → 5.5
    expect(suggestCredits(40, start, new Date('2026-06-28T00:00:00Z'))).toBe(5.5);
    // Never less than half a credit, and nothing without hours.
    expect(suggestCredits(1, start, start)).toBe(0.5);
    expect(suggestCredits(null, start, start)).toBeNull();
  });

  it('keys a week on its Monday', () => {
    expect(iso(weekStartOf(new Date('2026-09-17T15:00:00Z')))).toBe('2026-09-14'); // Thursday
    expect(iso(weekStartOf(new Date('2026-09-20T23:00:00Z')))).toBe('2026-09-14'); // Sunday
    expect(iso(weekStartOf(new Date('2026-09-21T00:00:00Z')))).toBe('2026-09-21'); // Monday
  });
});

describe('an internship, start to finish', () => {
  it('goes proposed → approved → logged → evaluated → completed → credited', async () => {
    const w = await world();
    const officer = await officerFor(w.college.id, w.tenant.id);
    const start = new Date(Date.now() - 21 * DAY);
    const end = new Date(Date.now() - 2 * DAY);

    const proposed = await w.student('POST', '/internships/mine', proposal(start, end));
    expect(proposed.status).toBe(201);
    const id = proposed.body.internship as string;

    // Nothing can be logged before the college says yes.
    const early = await w.student('POST', `/internships/mine/${id}/logs`, {
      weekOf: iso(start),
      hours: 10,
      summary: 'Cleaned the sales dataset and built a first dashboard.',
    });
    expect(early.status).toBe(409);

    const queue = await officer('GET', '/internships/college?queue=to_approve');
    expect(queue.body.internships.map((i: { id: string }) => i.id)).toEqual([id]);
    expect(queue.body.summary.to_approve).toBe(1);

    const approved = await officer('POST', `/internships/college/${id}/decision`, { approve: true });
    expect(approved.status).toBe(200);
    // Started in the past, so it is under way straight away; credits default to the suggestion.
    expect(approved.body.internship.status).toBe('ONGOING');
    expect(approved.body.internship.credits).toBe(approved.body.internship.suggestedCredits);
    const link: string = approved.body.mentor.link;
    const token = link.split('/').pop()!;

    // Only the hash is kept.
    const row = await db.internship.findUniqueOrThrow({ where: { id } });
    expect(row.mentorTokenHash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(row.mentorTokenHash).not.toContain(token);

    const log = { weekOf: iso(start), hours: 10, summary: 'Cleaned the sales dataset and built a first dashboard.' };
    expect((await w.student('POST', `/internships/mine/${id}/logs`, log)).status).toBe(201);
    // The same week again - even written on a different day of it - is refused.
    const again = await w.student('POST', `/internships/mine/${id}/logs`, { ...log, weekOf: iso(new Date(weekStartOf(start).getTime() + 4 * DAY)) });
    expect(again.status).toBe(409);

    const detail = await officer('GET', `/internships/college/${id}`);
    const logId = detail.body.internship.logs[0].id;
    expect(detail.body.internship.queue).toBe('to_evaluate');
    expect((await officer('POST', `/internships/college/${id}/logs/${logId}/review`, { note: 'Good start.' })).status).toBe(200);
    // A reviewed week cannot change underneath the college.
    expect((await w.student('PUT', `/internships/mine/${id}/logs/${logId}`, { hours: 12, summary: log.summary })).status).toBe(409);

    // The mentor, with no account.
    const mentor = appFor({});
    const preview = await mentor('GET', `/internships/review/${token}`);
    expect(preview.status).toBe(200);
    expect(preview.body.internship).toMatchObject({ organisation: 'Demo Labs', weeksLogged: 1, hoursLogged: 10 });
    expect((await mentor('POST', `/internships/review/${token}`, { score: 4, note: 'Reliable and curious. Would take again.' })).status).toBe(201);
    // One evaluation per link.
    expect((await mentor('POST', `/internships/review/${token}`, { score: 5, note: 'Trying to change my answer.' })).status).toBe(404);
    expect((await mentor('GET', `/internships/review/${token}`)).status).toBe(404);

    // Credits cannot be marked as sent before the internship is complete.
    expect((await officer('POST', `/internships/college/${id}/abc`, {})).status).toBe(409);
    const done = await officer('POST', `/internships/college/${id}/complete`, { certificateUrl: 'https://demo-company.example/cert/1' });
    expect(done.body.internship).toMatchObject({ status: 'COMPLETED', evaluation: { score: 4 } });
    const credited = await officer('POST', `/internships/college/${id}/abc`, {});
    expect(credited.body.internship.abcSubmittedAt).toBeTruthy();
    // Once in ABC, the credits are settled.
    expect((await officer('PUT', `/internships/college/${id}/credits`, { credits: 4 })).status).toBe(409);

    const summary = (await officer('GET', '/internships/college')).body.summary;
    expect(summary).toMatchObject({ completed: 1, hoursLogged: 10 });
    expect(summary.creditsAwarded).toBeGreaterThan(0);
  });

  it('rejects only with a reason, and a rejected internship takes no logs', async () => {
    const w = await world();
    const officer = await officerFor(w.college.id, w.tenant.id);
    const { body } = await w.student('POST', '/internships/mine', proposal(new Date(Date.now() - 7 * DAY), new Date(Date.now() + 30 * DAY)));
    expect((await officer('POST', `/internships/college/${body.internship}/decision`, { approve: false })).status).toBe(400);
    const rejected = await officer('POST', `/internships/college/${body.internship}/decision`, { approve: false, note: 'Not a recognised organisation.' });
    expect(rejected.body.internship.status).toBe('REJECTED');
    const log = await w.student('POST', `/internships/mine/${body.internship}/logs`, {
      weekOf: iso(new Date()),
      hours: 5,
      summary: 'Should not be accepted on a rejected internship.',
    });
    expect(log.status).toBe(409);
  });
});

describe('the fences', () => {
  it('keeps each college to its own internships', async () => {
    const w = await world();
    const otherCollege = await makeCollege('Other Demo College', w.tenant.id);
    const stranger = await officerFor(otherCollege.id, w.tenant.id);
    const { body } = await w.student('POST', '/internships/mine', proposal(new Date(Date.now() - 7 * DAY), new Date(Date.now() + 30 * DAY)));

    expect((await stranger('GET', `/internships/college/${body.internship}`)).status).toBe(404);
    expect((await stranger('POST', `/internships/college/${body.internship}/decision`, { approve: true })).status).toBe(404);
    expect((await stranger('GET', '/internships/college')).body.internships).toHaveLength(0);
    expect((await db.internship.findUniqueOrThrow({ where: { id: body.internship } })).status).toBe('PROPOSED');
  });

  it('refuses a link past its window', async () => {
    const w = await world();
    const officer = await officerFor(w.college.id, w.tenant.id);
    const { body } = await w.student('POST', '/internships/mine', proposal(new Date(Date.now() - 120 * DAY), new Date(Date.now() - 90 * DAY)));
    const approved = await officer('POST', `/internships/college/${body.internship}/decision`, { approve: true });
    const token = (approved.body.mentor.link as string).split('/').pop()!;
    expect((await appFor({})('GET', `/internships/review/${token}`)).status).toBe(404);
  });

  it('is shut where the module is off', async () => {
    const w = await world(false);
    const officer = await officerFor(w.college.id, w.tenant.id);
    expect((await w.student('GET', '/internships/mine')).status).toBe(403);
    expect((await officer('GET', '/internships/college')).status).toBe(403);
  });
});

/* -------------------------------------------------------------------------- */
/* The faculty mentor                                                          */
/* -------------------------------------------------------------------------- */

async function facultyMentorFor(collegeId: string, tenantId: string, name = 'Demo Faculty') {
  const user = await db.user.create({
    data: { email: `faculty-${Math.random()}@demo-college.example`, fullName: name, passwordHash: 'x', role: Role.CAMPUS },
  });
  await db.campusMember.create({ data: { userId: user.id, collegeId, roleId: (await systemRole('campus.mentor')).id } });
  return { user, app: appFor({ userId: user.id, role: Role.CAMPUS, collegeId, tenantId }) };
}

const scores = { punctuality: 4, quality: 4, initiative: 3, communication: 5, learning: 4 };

describe('the faculty mentor', () => {
  it('follows an assigned internship: weeks, milestones, evaluations, and the college waits for them', async () => {
    const w = await world();
    const officer = await officerFor(w.college.id, w.tenant.id);
    const mine = await facultyMentorFor(w.college.id, w.tenant.id);
    const other = await facultyMentorFor(w.college.id, w.tenant.id, 'Other Faculty');

    const id = (await w.student('POST', '/internships/mine', proposal(new Date(Date.now() - 30 * DAY), new Date(Date.now() + 30 * DAY)))).body.internship;
    await officer('POST', `/internships/college/${id}/decision`, { approve: true });

    // The college's team is who it can choose from, mentors marked as such.
    const team = (await officer('GET', '/internships/college/mentors')).body.mentors;
    expect(team.find((m: { userId: string }) => m.userId === mine.user.id)).toMatchObject({ isMentor: true, mentees: 0 });

    // Before it is assigned, the mentor sees nothing.
    expect((await mine.app('GET', '/internships/mentor')).body.internships).toEqual([]);
    const assigned = await officer('PUT', `/internships/college/${id}/faculty-mentor`, { userId: mine.user.id });
    expect(assigned.body.internship.facultyMentor).toMatchObject({ name: 'Demo Faculty' });
    // Past two weeks with no evaluation: one is due.
    expect(assigned.body.internship.evaluationDue).toBe(true);

    // Only the assigned mentor sees it, and a mentor has none of the college's other powers.
    expect((await mine.app('GET', '/internships/mentor')).body.internships).toHaveLength(1);
    expect((await other.app('GET', '/internships/mentor')).body.internships).toEqual([]);
    expect((await other.app('GET', `/internships/mentor/${id}`)).status).toBe(404);
    expect((await mine.app('GET', '/internships/college')).status).toBe(403);
    expect((await mine.app('POST', `/internships/college/${id}/complete`, {})).status).toBe(403);

    // A week, with attendance; the mentor reads it.
    const week = { weekOf: iso(new Date(Date.now() - 20 * DAY)), hours: 10, daysPresent: 4, summary: 'Built the cleaning script and wrote its tests.' };
    expect((await w.student('POST', `/internships/mine/${id}/logs`, week)).status).toBe(201);
    expect((await w.student('POST', `/internships/mine/${id}/logs`, { ...week, weekOf: iso(new Date(Date.now() - 13 * DAY)), daysPresent: 8 })).status).toBe(400);
    let view = (await mine.app('GET', `/internships/mentor/${id}`)).body.internship;
    expect(view.attendance).toEqual({ days: 4, weeks: 1, perWeek: 4 });
    expect((await mine.app('POST', `/internships/mentor/${id}/logs/${view.logs[0].id}/review`, { note: 'Good.' })).body.internship.logs[0].reviewerNote).toBe('Good.');

    // A milestone: set, handed in, sent back with a reason, handed in again, accepted.
    view = (await mine.app('POST', `/internships/mentor/${id}/milestones`, { title: 'Project plan', dueDate: iso(new Date(Date.now() + 3 * DAY)) })).body.internship;
    const ms = view.milestones[0].id;
    expect(view.milestones[0].state).toBe('open');
    expect((await mine.app('POST', `/internships/mentor/${id}/milestones/${ms}/review`, { accept: true })).status).toBe(409); // not handed in
    await w.student('POST', `/internships/mine/${id}/milestones/${ms}/submit`, { note: 'Plan shared as a document link.' });
    expect((await mine.app('POST', `/internships/mentor/${id}/milestones/${ms}/review`, { accept: false })).status).toBe(400); // needs a reason
    view = (await mine.app('POST', `/internships/mentor/${id}/milestones/${ms}/review`, { accept: false, feedback: 'Add a timeline.' })).body.internship;
    expect(view.milestones[0]).toMatchObject({ state: 'open', feedback: 'Add a timeline.' });
    await w.student('POST', `/internships/mine/${id}/milestones/${ms}/submit`, { note: 'Added a week-by-week timeline.' });
    view = (await mine.app('POST', `/internships/mentor/${id}/milestones/${ms}/review`, { accept: true })).body.internship;
    expect(view.milestones[0].state).toBe('accepted');
    // Another mentor cannot touch it.
    expect((await other.app('POST', `/internships/mentor/${id}/evaluations`, { scores, note: 'Trying to evaluate a student who is not mine.' })).status).toBe(404);

    // The college cannot close it before the faculty mentor has evaluated.
    expect((await officer('POST', `/internships/college/${id}/complete`, {})).status).toBe(409);
    expect((await mine.app('POST', `/internships/mentor/${id}/evaluations`, { scores: { ...scores, quality: 6 }, note: 'Out of range should be refused.' })).status).toBe(400);
    view = (await mine.app('POST', `/internships/mentor/${id}/evaluations`, { scores, note: 'Steady, careful work. Speaks up in reviews.' })).body.internship;
    expect(view.evaluations[0]).toMatchObject({ overall: 4, by: 'Demo Faculty' });
    expect(view.evaluationDue).toBe(false);

    // The student sees all of it.
    const seen = (await w.student('GET', '/internships/mine')).body.internships[0];
    expect(seen).toMatchObject({ facultyMentor: { name: 'Demo Faculty' }, evaluations: [{ overall: 4 }], milestones: [{ state: 'accepted' }] });
    expect(seen.health.state).toBeDefined();

    expect((await officer('POST', `/internships/college/${id}/complete`, {})).body.internship.status).toBe('COMPLETED');

    // Each step told the other side.
    const studentUser = (await db.internship.findUniqueOrThrow({ where: { id }, select: { candidate: { select: { userId: true } } } })).candidate.userId;
    const titles = async (userId: string) =>
      (await db.notification.findMany({ where: { userId, type: 'internship.mentoring' }, orderBy: { createdAt: 'asc' } })).map((n) => n.title);
    expect(await titles(mine.user.id)).toEqual([
      expect.stringMatching(/^New mentee/),
      expect.stringMatching(/logged a week$/),
      expect.stringMatching(/handed in: Project plan$/),
      expect.stringMatching(/handed in: Project plan$/),
    ]);
    expect(await titles(studentUser)).toEqual([
      'Demo Faculty is your faculty mentor',
      'New milestone: Project plan',
      'Milestone sent back: Project plan',
      'Milestone accepted: Project plan',
      'New evaluation from your faculty mentor',
    ]);
    expect(await titles(other.user.id)).toEqual([]);
  });

  it('assigns one mentor to many internships at once, and only within the college', async () => {
    const w = await world();
    const officer = await officerFor(w.college.id, w.tenant.id);
    const mine = await facultyMentorFor(w.college.id, w.tenant.id);
    const a = (await w.student('POST', '/internships/mine', proposal(new Date(Date.now() - 10 * DAY), new Date(Date.now() + 30 * DAY)))).body.internship;
    const b = (await w.student('POST', '/internships/mine', proposal(new Date(Date.now() - 5 * DAY), new Date(Date.now() + 40 * DAY)))).body.internship;

    const done = await officer('PUT', '/internships/college/faculty-mentor', { internshipIds: [a, b], userId: mine.user.id });
    expect(done.body.changed).toBe(2);
    expect((await mine.app('GET', '/internships/mentor')).body.internships).toHaveLength(2);
    // Again with the same mentor: nobody is told twice.
    await officer('PUT', '/internships/college/faculty-mentor', { internshipIds: [a, b], userId: mine.user.id });
    expect(await db.notification.count({ where: { userId: mine.user.id, type: 'internship.mentoring' } })).toBe(2);

    // Another college's internship in the list: nothing changes.
    const elsewhere = await world();
    const theirs = (await elsewhere.student('POST', '/internships/mine', proposal(new Date(Date.now() - 10 * DAY), new Date(Date.now() + 30 * DAY)))).body.internship;
    expect((await officer('PUT', '/internships/college/faculty-mentor', { internshipIds: [a, theirs], userId: null })).status).toBe(404);
    expect((await mine.app('GET', '/internships/mentor')).body.internships).toHaveLength(2);
    // Clearing them.
    await officer('PUT', '/internships/college/faculty-mentor', { internshipIds: [a, b], userId: null });
    expect((await mine.app('GET', '/internships/mentor')).body.internships).toHaveLength(0);
  });
});

describe('the live status', () => {
  const base = { status: 'ONGOING' as const, startDate: new Date(Date.now() - 40 * DAY), endDate: new Date(Date.now() + 20 * DAY), required: 60 };
  it('reads on track, behind, quiet and ended from the dates and logs', async () => {
    const { healthOf } = await import('../src/modules/internships/mentoring.js');
    const week = (daysAgo: number, hours: number) => ({ weekStart: weekStartOf(new Date(Date.now() - daysAgo * DAY)), hours });
    expect(healthOf(base, [week(35, 10), week(28, 10), week(21, 10), week(7, 10)]).state).toBe('on_track');
    expect(healthOf(base, [week(7, 5)]).state).toBe('behind');
    expect(healthOf(base, [week(35, 40)]).state).toBe('quiet');
    expect(healthOf({ ...base, endDate: new Date(Date.now() - DAY) }, []).state).toBe('ended');
    expect(healthOf({ ...base, startDate: new Date(Date.now() + 3 * DAY) }, []).state).toBe('not_started');
  });
});
