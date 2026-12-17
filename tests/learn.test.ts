import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { Role } from '@prisma/client';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeStudent, makeTenant, systemRole } from './factories.js';
import { institutionLearnRouter, platformLearnRouter, studentLearnRouter } from '../src/modules/learn/learn.routes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/**
 * Learn: courses of lessons with a video, notes and a quick check, written
 * by the same people as mock tests and seen by the same students.
 */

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
  app.use('/learn', studentLearnRouter);
  app.use('/courses', platformLearnRouter);
  app.use('/inst-courses', institutionLearnRouter);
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

async function world() {
  const admin = await db.user.create({ data: { email: 'ops@test.local', fullName: 'Ops', passwordHash: 'x', role: Role.ADMIN } });
  await db.adminMember.create({ data: { userId: admin.id, roleId: (await systemRole('admin.super')).id, tenantId: null } });
  const platform = appFor({ userId: admin.id, role: Role.ADMIN, isPlatform: true });
  const tenant = await makeTenant();
  const college = await makeCollege('Demo College', tenant.id);
  const { user, candidate } = await makeStudent((await makeBatch(college.id)).id, { collegeId: college.id });
  const student = appFor({ userId: user.id, role: Role.CANDIDATE, candidateId: candidate.id, tenantId: tenant.id });
  return { platform, student, tenant, college };
}

const lesson = (title: string, extra: Record<string, unknown> = {}) => ({
  title,
  section: 'Basics',
  videoUrl: 'https://www.youtube.com/watch?v=abc123',
  notes: 'Read this.',
  minutes: 5,
  ...extra,
});
const question = { stem: 'A client is upset. What first?', options: ['Argue', 'Listen', 'Leave'], answerIndex: 1, explanation: 'Listening comes first.' };

async function liveCourse(platform: ReturnType<typeof appFor>, stream = 'Soft skills') {
  const c = await platform('POST', '/courses', { title: 'Handling difficult conversations', stream });
  const cid = c.body.id;
  const withLesson = await platform('POST', `/courses/${cid}/lessons`, lesson('Listen first'));
  const lid = withLesson.body.lessons[0].id;
  await platform('POST', `/courses/${cid}/lessons/${lid}/questions`, question);
  await platform('POST', `/courses/${cid}/lessons`, lesson('Say no politely', { videoUrl: '' }));
  await platform('POST', `/courses/${cid}/activate`);
  return { cid, lid };
}

describe('learning, for a student', () => {
  it('lists published courses with soft skills offered to everybody, and tracks lessons done', async () => {
    const { platform, student } = await world();
    await platform('POST', '/courses', { title: 'Draft only', stream: 'Finance' });
    const { cid, lid } = await liveCourse(platform);

    const list = await student('GET', '/learn');
    expect(list.body.courses).toHaveLength(1);
    expect(list.body.courses[0]).toMatchObject({ lessonCount: 2, done: 0, forYou: true, minutes: 10 });

    const l = await student('GET', `/learn/${cid}/lessons/${lid}`);
    expect(l.body.questions[0]).not.toHaveProperty('answerIndex');
    expect(l.body.nextId).toBeTruthy();

    const done = await student('POST', `/learn/${cid}/lessons/${lid}/complete`, { answers: { [l.body.questions[0].id]: 0 } });
    expect(done.body.check).toMatchObject({ score: 0, total: 1 });
    expect(done.body.check.review[0].explanation).toBe('Listening comes first.');

    expect(done.body.check.record).toEqual({ tries: 1, bestPercent: 0 });

    // Taking the check again: every go counted, the best kept.
    const qid = l.body.questions[0].id;
    const again = await student('POST', `/learn/${cid}/lessons/${lid}/complete`, { answers: { [qid]: 1 } });
    expect(again.body.check.record).toEqual({ tries: 2, bestPercent: 100 });
    const worse = await student('POST', `/learn/${cid}/lessons/${lid}/complete`, { answers: { [qid]: 0 } });
    expect(worse.body.check.record).toEqual({ tries: 3, bestPercent: 100 });

    // Every try keeps what the screen noted, as its own go.
    const timed = await student('POST', `/learn/${cid}/lessons/${lid}/complete`, {
      answers: { [qid]: 1 },
      trace: { ms: 20_000, questions: { [qid]: { ms: 12_000, visits: 1, changes: 1, first: 0 } } },
    });
    expect(timed.body.check.analysis).toMatchObject({ totalMs: 20_000, changes: { wrongToRight: 1 } });
    expect(await db.testTrace.count({ where: { kind: 'LEARN', testId: lid } })).toBe(1);

    const course = await student('GET', `/learn/${cid}`);
    expect(course.body.lessons[0]).toMatchObject({ completed: true, lastPercent: 100, bestPercent: 100, tries: 4 });
    expect((await student('GET', `/learn/${cid}/lessons/${lid}`)).body.last.score).toBe(1);

    // A lesson with no check is done by saying so.
    const second = course.body.lessons[1].id;
    expect((await student('POST', `/learn/${cid}/lessons/${second}/complete`, { answers: {} })).body.check).toBeNull();
    expect((await student('GET', '/learn')).body.courses[0].done).toBe(2);
  });

  it('refuses video links it cannot play', async () => {
    const { platform } = await world();
    const cid = (await platform('POST', '/courses', { title: 'Course', stream: 'General' })).body.id;
    expect((await platform('POST', `/courses/${cid}/lessons`, lesson('Video', { videoUrl: 'http://www.youtube.com/watch?v=a' }))).status).toBe(400);
    expect((await platform('POST', `/courses/${cid}/lessons`, lesson('Video', { videoUrl: 'https://evil.example/v' }))).status).toBe(400);
    expect((await platform('POST', `/courses/${cid}/lessons`, lesson('Video', { videoUrl: 'https://vimeo.com/123' }))).status).toBe(201);
  });

  it('offers the practice mock only when the student could open it', async () => {
    const { platform, student } = await world();
    const mock = await db.baselineTest.create({ data: { kind: 'MOCK', title: 'Practice', isActive: true } });
    const { cid } = await liveCourse(platform);
    const c = (await platform('GET', `/courses/${cid}`)).body;
    await platform('PUT', `/courses/${cid}`, { title: c.title, stream: c.stream, practiceTestId: mock.id });
    expect((await student('GET', `/learn/${cid}`)).body.practice).toEqual({ id: mock.id, title: 'Practice' });
    await db.baselineTest.update({ where: { id: mock.id }, data: { isActive: false } });
    expect((await student('GET', `/learn/${cid}`)).body.practice).toBeNull();
  });
});

describe('who writes courses', () => {
  it('lets a content author draft and send for publishing, never publish or edit others', async () => {
    const { platform, student } = await world();
    const u = await db.user.create({ data: { email: 'author@test.local', fullName: 'Asha', passwordHash: 'x', role: Role.ADMIN } });
    await db.adminMember.create({ data: { userId: u.id, roleId: (await systemRole('admin.content')).id, tenantId: null } });
    const author = appFor({ userId: u.id, role: Role.ADMIN, isContentAuthor: true });

    const cid = (await author('POST', '/courses', { title: 'Team work', stream: 'Soft skills' })).body.id;
    expect((await author('POST', `/courses/${cid}/submit`)).status).toBe(400);
    await author('POST', `/courses/${cid}/lessons`, lesson('One'));
    expect((await author('POST', `/courses/${cid}/activate`)).status).toBe(403);
    expect((await author('POST', `/courses/${cid}/submit`)).body.submittedAt).not.toBeNull();
    expect((await platform('POST', `/courses/${cid}/activate`)).body.isActive).toBe(true);
    expect((await student('GET', '/learn')).body.courses).toHaveLength(1);
    expect((await author('POST', `/courses/${cid}/lessons`, lesson('Two'))).status).toBe(403);

    const theirs = (await platform('POST', '/courses', { title: 'Platform draft', stream: 'General' })).body.id;
    expect((await author('PUT', `/courses/${theirs}`, { title: 'Mine', stream: 'General' })).status).toBe(403);
  });

  it("keeps an institution's courses to its own students", async () => {
    const { student, tenant } = await world();
    const u = await db.user.create({ data: { email: 'uni@test.local', fullName: 'Uni', passwordHash: 'x', role: Role.ADMIN } });
    await db.adminMember.create({ data: { userId: u.id, roleId: (await systemRole('admin.university')).id, tenantId: tenant.id } });
    const uni = appFor({ userId: u.id, role: Role.ADMIN, tenantId: tenant.id });

    const cid = (await uni('POST', '/inst-courses', { title: 'Before the Acme drive', stream: 'General' })).body.id;
    await uni('POST', `/inst-courses/${cid}/lessons`, lesson('What Acme asks'));
    await uni('POST', `/inst-courses/${cid}/activate`);
    const mine = await student('GET', '/learn');
    expect(mine.body.courses[0].fromInstitution).toBe(true);

    const otherTenant = await makeTenant();
    const other = await makeCollege('Other', otherTenant.id);
    const { user, candidate } = await makeStudent((await makeBatch(other.id)).id, { collegeId: other.id });
    const outsider = appFor({ userId: user.id, role: Role.CANDIDATE, candidateId: candidate.id });
    expect((await outsider('GET', '/learn')).body.courses).toHaveLength(0);
    expect((await outsider('GET', `/learn/${cid}`)).status).toBe(404);
  });

  it('moves lessons up and down', async () => {
    const { platform } = await world();
    const cid = (await platform('POST', '/courses', { title: 'Order', stream: 'General' })).body.id;
    await platform('POST', `/courses/${cid}/lessons`, lesson('Alpha'));
    const two = await platform('POST', `/courses/${cid}/lessons`, lesson('Beta'));
    const moved = await platform('POST', `/courses/${cid}/lessons/${two.body.lessons[1].id}/move`, { by: -1 });
    expect(moved.body.lessons.map((l: { title: string }) => l.title)).toEqual(['Beta', 'Alpha']);
  });
});
