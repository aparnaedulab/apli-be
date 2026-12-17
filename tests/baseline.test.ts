import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { Role } from '@prisma/client';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeStudent, makeTenant, systemRole } from './factories.js';
import {
  institutionMockRouter,
  platformBaselineRouter,
  studentBaselineRouter,
  studentMockRouter,
} from '../src/modules/baseline/baseline.routes.js';
import { scopeOf } from '../src/modules/auth/auth.service.js';
import { overtimeOf } from '../src/modules/baseline/baseline.service.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { markAttempt, weakestSection } from '../src/modules/baseline/baseline.score.js';

/**
 * The starting test: offered at sign-in, skippable, taken once, and written
 * by the platform team alone.
 */

describe('marking the starting test', () => {
  const qs = [
    { id: 'a', section: 'Quantitative', answerIndex: 1 },
    { id: 'b', section: 'Quantitative', answerIndex: 0 },
    { id: 'c', section: 'SEO', answerIndex: 2 },
  ];

  it('gives one mark per right answer and counts a blank against the total', () => {
    const m = markAttempt(qs, { a: 1, c: 0 });
    expect(m.score).toBe(1);
    expect(m.total).toBe(3);
    expect(m.sections.Quantitative).toEqual({ correct: 1, total: 2 });
    expect(m.sections.SEO).toEqual({ correct: 0, total: 1 });
  });

  it('keeps only answers to questions on the test, and only whole numbers', () => {
    const m = markAttempt(qs, { a: 1, zzz: 3, b: 0.5 as unknown as number });
    expect(m.answers).toEqual({ a: 1 });
  });

  it('names the weakest section, and shows results kept under the old fixed names by their names', () => {
    expect(weakestSection({ Accounting: { correct: 1, total: 2 }, SEO: { correct: 0, total: 1 } })).toBe('SEO');
    expect(weakestSection({ QUANT: { correct: 0, total: 2 }, Grammar: { correct: 1, total: 1 } })).toBe('Quantitative');
    expect(weakestSection({})).toBeNull();
  });
});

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
  app.use('/baseline', studentBaselineRouter);
  app.use('/mocks', studentMockRouter);
  app.use('/tests', platformBaselineRouter);
  app.use('/inst-tests', institutionMockRouter);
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
  const admin = await db.user.create({
    data: { email: 'ops@test.local', fullName: 'Ops', passwordHash: 'x', role: Role.ADMIN },
  });
  await db.adminMember.create({ data: { userId: admin.id, roleId: (await systemRole('admin.super')).id, tenantId: null } });
  const platform = appFor({ userId: admin.id, role: Role.ADMIN, isPlatform: true });

  const tenant = await makeTenant();
  const college = await makeCollege('Demo College', tenant.id);
  const batch = await makeBatch(college.id);
  const { user, candidate } = await makeStudent(batch.id, { collegeId: college.id });
  await db.candidate.update({ where: { id: candidate.id }, data: { interests: ['Marketing'] } });
  const student = appFor({ userId: user.id, role: Role.CANDIDATE, candidateId: candidate.id, tenantId: tenant.id });
  const tenantAdmin = appFor({ userId: admin.id, role: Role.ADMIN, tenantId: tenant.id });
  return { platform, student, tenantAdmin, tenant, college, batch };
}

/** A content author: operations with no institution, holding only the author role. */
async function contentAuthor(email = 'author@test.local') {
  const user = await db.user.create({ data: { email, fullName: 'Asha Author', passwordHash: 'x', role: Role.ADMIN } });
  await db.adminMember.create({ data: { userId: user.id, roleId: (await systemRole('admin.content')).id, tenantId: null } });
  return { user, app: appFor({ userId: user.id, role: Role.ADMIN, isContentAuthor: true }) };
}

/** An institution's own admin, with one of the shipped operations roles. */
async function institutionAdmin(tenantId: string, roleKey = 'admin.university', email = 'uni@test.local') {
  const user = await db.user.create({ data: { email, fullName: 'Uma University', passwordHash: 'x', role: Role.ADMIN } });
  await db.adminMember.create({ data: { userId: user.id, roleId: (await systemRole(roleKey)).id, tenantId } });
  return appFor({ userId: user.id, role: Role.ADMIN, tenantId });
}

const question = (section: string, answerIndex = 1) => ({
  section,
  stem: `A ${section} question?`,
  options: ['One', 'Two', 'Three'],
  answerIndex,
});

async function liveTest(
  platform: ReturnType<typeof appFor>,
  kind: 'STARTING' | 'MOCK' = 'STARTING',
  stream = 'General',
  title = 'Starting aptitude test',
) {
  const created = await platform('POST', '/tests', { kind, title, stream, minutes: 15 });
  const testId = created.body.id as string;
  await platform('POST', `/tests/${testId}/questions`, question('Quantitative', 1));
  await platform('POST', `/tests/${testId}/questions`, question('Verbal ability', 2));
  await platform('POST', `/tests/${testId}/activate`);
  return testId;
}

describe('the starting test, for a student', () => {
  it('is not due when the platform has no live test', async () => {
    const { student } = await world();
    const r = await student('GET', '/baseline');
    expect(r.status).toBe(200);
    expect(r.body.due).toBe(false);
    expect(r.body.test).toBeNull();
  });

  it('is due at first, and skipping stops it being asked again', async () => {
    const { platform, student } = await world();
    await liveTest(platform);

    expect((await student('GET', '/baseline')).body.due).toBe(true);
    const skipped = await student('POST', '/baseline/skip');
    expect(skipped.status).toBe(200);
    expect(skipped.body.due).toBe(false);
    expect(skipped.body.attempt.status).toBe('SKIPPED');
  });

  it('can be taken after a skip, hides the answers until submitted, and is marked on the server', async () => {
    const { platform, student } = await world();
    await liveTest(platform);
    await student('POST', '/baseline/skip');

    const started = await student('POST', '/baseline/start');
    expect(started.status).toBe(200);
    expect(started.body.questions).toHaveLength(2);
    expect(started.body.questions[0].answerIndex).toBeUndefined();
    expect((await student('GET', '/baseline')).body.due).toBe(true); // half-done is still owed

    const [q1, q2] = started.body.questions;
    const done = await student('POST', '/baseline/submit', { answers: { [q1.id]: 1, [q2.id]: 0 } });
    expect(done.status).toBe(200);
    expect(done.body.result.score).toBe(1);
    expect(done.body.result.total).toBe(2);
    expect(done.body.result.weakest).toBe('Verbal ability');
    expect(done.body.review[1].answerIndex).toBe(2);

    const after = await student('GET', '/baseline');
    expect(after.body.due).toBe(false);
    expect(after.body.attempt.result.percent).toBe(50);
  });

  it('is taken once', async () => {
    const { platform, student } = await world();
    await liveTest(platform);
    await student('POST', '/baseline/start');
    await student('POST', '/baseline/submit', { answers: {} });
    expect((await student('POST', '/baseline/start')).status).toBe(409);
    expect((await student('POST', '/baseline/skip')).status).toBe(409);
    expect((await student('POST', '/baseline/submit', { answers: {} })).status).toBe(409);
  });

  it('cannot be submitted without being started', async () => {
    const { platform, student } = await world();
    await liveTest(platform);
    expect((await student('POST', '/baseline/submit', { answers: {} })).status).toBe(409);
  });
});

describe('the starting test, for the platform team', () => {
  it('is closed to students and to an institution admin', async () => {
    const { student, tenantAdmin } = await world();
    expect((await student('GET', '/tests')).status).toBe(403);
    expect((await tenantAdmin('GET', '/tests')).status).toBe(403);
  });

  it('needs a question before it can be switched on, and keeps only one test live', async () => {
    const { platform } = await world();
    const empty = await platform('POST', '/tests', { kind: 'STARTING', title: 'Empty test', stream: 'General', minutes: 10 });
    expect((await platform('POST', `/tests/${empty.body.id}/activate`)).status).toBe(400);

    const first = await liveTest(platform);
    const second = await liveTest(platform);
    const list = await platform('GET', '/tests');
    const live = list.body.filter((t: { isActive: boolean }) => t.isActive);
    expect(live).toHaveLength(1);
    expect(live[0].id).toBe(second);
    expect(first).not.toBe(second);
  });

  it('refuses a right answer that is not one of the options', async () => {
    const { platform } = await world();
    const t = await platform('POST', '/tests', { kind: 'MOCK', title: 'Check', stream: 'Marketing', minutes: 10 });
    expect((await platform('POST', `/tests/${t.body.id}/questions`, question('SEO', 5))).status).toBe(400);
  });

  it('freezes the questions once a student starts, and keeps results from deletion', async () => {
    const { platform, student } = await world();
    const testId = await liveTest(platform);
    await student('POST', '/baseline/start');

    expect((await platform('POST', `/tests/${testId}/questions`, question('Quantitative'))).status).toBe(409);
    const detail = await platform('GET', `/tests/${testId}`);
    expect(detail.body.locked).toBe(true);

    await student('POST', '/baseline/submit', { answers: {} });
    expect((await platform('DELETE', `/tests/${testId}`)).status).toBe(409);
    const after = await platform('GET', `/tests/${testId}`);
    expect(after.body.attempts.completed).toBe(1);
    expect(after.body.recent).toHaveLength(1);
  });
});

describe('mock tests, for practice', () => {
  it('lists only live mocks, never the starting test, and marks the ones in a student\'s streams', async () => {
    const { platform, student } = await world();
    await liveTest(platform); // the starting test
    await liveTest(platform, 'MOCK', 'Marketing', 'Digital marketing basics');
    await liveTest(platform, 'MOCK', 'Finance', 'Accounting basics');
    const off = await platform('POST', '/tests', { kind: 'MOCK', title: 'Not published', stream: 'Marketing', minutes: 10 });
    await platform('POST', `/tests/${off.body.id}/questions`, question('SEO'));

    const r = await student('GET', '/mocks');
    expect(r.status).toBe(200);
    expect(r.body.tests.map((t: { title: string }) => t.title).sort()).toEqual(['Accounting basics', 'Digital marketing basics']);
    const marketing = r.body.tests.find((t: { stream: string }) => t.stream === 'Marketing');
    const finance = r.body.tests.find((t: { stream: string }) => t.stream === 'Finance');
    expect(marketing.forYou).toBe(true);
    expect(finance.forYou).toBe(false);
    expect(marketing.sections).toEqual([
      { section: 'Quantitative', count: 1 },
      { section: 'Verbal ability', count: 1 },
    ]);
  });

  it('keeps several mocks live at once', async () => {
    const { platform } = await world();
    await liveTest(platform, 'MOCK', 'Marketing', 'One');
    await liveTest(platform, 'MOCK', 'Marketing', 'Two');
    const list = await platform('GET', '/tests?kind=MOCK');
    expect(list.body.filter((t: { isActive: boolean }) => t.isActive)).toHaveLength(2);
  });

  it('can be taken again and again, keeping every go, and resumes a go under way', async () => {
    const { platform, student } = await world();
    const id = await liveTest(platform, 'MOCK', 'Marketing', 'Digital marketing basics');

    const first = await student('POST', `/mocks/${id}/start`);
    expect(first.body.number).toBe(1);
    expect(first.body.questions[0].answerIndex).toBeUndefined();
    // Starting again while one is under way carries on with it.
    expect((await student('POST', `/mocks/${id}/start`)).body.number).toBe(1);
    const [q1, q2] = first.body.questions;
    const done1 = await student('POST', `/mocks/${id}/submit`, { answers: { [q1.id]: 0 } });
    expect(done1.body.result.percent).toBe(0);

    const second = await student('POST', `/mocks/${id}/start`);
    expect(second.body.number).toBe(2);
    await student('POST', `/mocks/${id}/submit`, { answers: { [q1.id]: 1, [q2.id]: 2 } });

    const detail = await student('GET', `/mocks/${id}`);
    expect(detail.body.mine).toMatchObject({ taken: 2, best: 100, last: 100, inProgress: false });
    expect(detail.body.attempts.map((a: { number: number }) => a.number)).toEqual([2, 1]);

    const past = await student('GET', `/mocks/${id}/attempts/1`);
    expect(past.status).toBe(200);
    expect(past.body.result.percent).toBe(0);
    expect(past.body.review[0]).toMatchObject({ chosen: 0, answerIndex: 1 });

    const admin = await platform('GET', `/tests/${id}`);
    expect(admin.body.attempts).toMatchObject({ completed: 2, students: 1 });
  });

  it('cannot be submitted without a go under way, and an unpublished mock cannot be opened', async () => {
    const { platform, student } = await world();
    const id = await liveTest(platform, 'MOCK', 'Marketing', 'Digital marketing basics');
    expect((await student('POST', `/mocks/${id}/submit`, { answers: {} })).status).toBe(409);
    await platform('POST', `/tests/${id}/deactivate`);
    expect((await student('POST', `/mocks/${id}/start`)).status).toBe(404);
  });

  it('is not offered as the starting test', async () => {
    const { platform, student } = await world();
    await liveTest(platform, 'MOCK', 'Marketing', 'Digital marketing basics');
    expect((await student('GET', '/baseline')).body.due).toBe(false);
  });

  it('offers the streams: General, then the platform list', async () => {
    const { platform } = await world();
    await db.refValue.create({ data: { kind: 'CAREER_INTEREST', value: 'Marketing', position: 0 } });
    const r = await platform('GET', '/tests/options');
    expect(r.body.streams[0]).toBe('General');
    expect(r.body.streams).toContain('Marketing');
  });
});

describe('content authors', () => {
  it('signs in as a content author, not as the platform team', async () => {
    const { user } = await contentAuthor();
    const full = await db.user.findUniqueOrThrow({
      where: { id: user.id },
      include: { adminMember: { select: { tenantId: true, role: { select: { key: true, name: true, permissions: true, isActive: true } } } } },
    });
    const scope = scopeOf({ ...full, campusMember: null, companyMember: null, candidate: null });
    expect(scope.isContentAuthor).toBe(true);
    expect(scope.isPlatform).toBeUndefined();
  });

  it('writes a mock and sends it for publishing; the super admin publishes it', async () => {
    const { platform, student } = await world();
    const { app: author } = await contentAuthor();

    expect((await author('POST', '/tests', { kind: 'STARTING', title: 'My starting test', stream: 'General', minutes: 10 })).status).toBe(403);
    const made = await author('POST', '/tests', { kind: 'MOCK', title: 'Ledger basics', stream: 'Finance', minutes: 10 });
    expect(made.status).toBe(201);
    expect(made.body.author).toBe('Asha Author');
    const tid = made.body.id;

    expect((await author('POST', `/tests/${tid}/submit`)).status).toBe(400); // no questions yet
    await author('POST', `/tests/${tid}/questions`, question('Accounting', 1));
    expect((await author('POST', `/tests/${tid}/activate`)).status).toBe(403);
    const sent = await author('POST', `/tests/${tid}/submit`);
    expect(sent.body.submittedAt).not.toBeNull();

    const list = await platform('GET', '/tests?kind=MOCK');
    expect(list.body.find((t: { id: string }) => t.id === tid).submittedAt).not.toBeNull();
    const live = await platform('POST', `/tests/${tid}/activate`);
    expect(live.body.isActive).toBe(true);
    expect(live.body.submittedAt).toBeNull();
    expect((await student('GET', '/mocks')).body.tests.map((t: { title: string }) => t.title)).toEqual(['Ledger basics']);

    // Live now: the author may not change it, and sees no student names.
    expect((await author('PUT', `/tests/${tid}`, { title: 'Ledger basics 2', stream: 'Finance', minutes: 10 })).status).toBe(403);
    expect((await author('POST', `/tests/${tid}/questions`, question('Accounting'))).status).toBe(403);
    expect((await author('DELETE', `/tests/${tid}`)).status).toBe(403);
    const sid = (await student('GET', '/mocks')).body.tests[0].id;
    await student('POST', `/mocks/${sid}/start`);
    await student('POST', `/mocks/${sid}/submit`, { answers: {} });
    expect((await platform('GET', `/tests/${tid}`)).body.recent).toHaveLength(1);
    const seen = await author('GET', `/tests/${tid}`);
    expect(seen.body.attempts.completed).toBe(1);
    expect(seen.body.recent).toEqual([]);
  });

  it('changes only their own tests, and opens nothing else on the platform', async () => {
    const { platform } = await world();
    const { app: author } = await contentAuthor();
    const theirs = (await platform('POST', '/tests', { kind: 'MOCK', title: 'Platform draft', stream: 'General', minutes: 10 })).body.id;

    expect((await author('GET', `/tests/${theirs}`)).status).toBe(200);
    expect((await author('PUT', `/tests/${theirs}`, { title: 'Mine now', stream: 'General', minutes: 10 })).status).toBe(403);
    expect((await author('POST', `/tests/${theirs}/questions`, question('Quantitative'))).status).toBe(403);
    expect((await author('DELETE', `/tests/${theirs}`)).status).toBe(403);
    expect((await author('GET', '/tests/authors')).status).toBe(403);
  });

  it('is invited by the super admin, and can be switched off at once', async () => {
    const { platform } = await world();
    const invited = await platform('POST', '/tests/authors', { fullName: 'Neha Writer', email: 'neha@test.local' });
    expect(invited.status).toBe(201);
    expect(invited.body.link).toContain('/invite/');
    expect(invited.body.emailed).toBe('not asked');
    const row = await db.invite.findFirstOrThrow({ where: { email: 'neha@test.local' }, include: { role: true } });
    expect(row.tenantId).toBeNull();
    expect(row.role?.key).toBe('admin.content');
    expect((await platform('GET', '/tests/authors')).body.invites).toHaveLength(1);

    const { user, app: author } = await contentAuthor();
    expect((await platform('GET', '/tests/authors')).body.authors.map((a: { name: string }) => a.name)).toEqual(['Asha Author']);
    expect((await author('GET', '/tests')).status).toBe(200);
    await platform('PATCH', `/tests/authors/${user.id}`, { isActive: false });
    expect((await author('GET', '/tests')).status).toBe(403);
  });

  it('keeps a tenant admin out, whatever their role', async () => {
    const { tenantAdmin } = await world();
    expect((await tenantAdmin('GET', '/tests')).status).toBe(403);
  });
});

describe("an institution's own mock tests", () => {
  it('are seen by that institution’s students only, marked as theirs', async () => {
    const { platform, student, tenant } = await world();
    const uni = await institutionAdmin(tenant.id);

    const made = await uni('POST', '/inst-tests', { kind: 'MOCK', title: 'Drive prep: Acme pattern', stream: 'General', minutes: 15 });
    expect(made.status).toBe(201);
    const tid = made.body.id;
    await uni('POST', `/inst-tests/${tid}/questions`, question('Quantitative'));
    expect((await uni('POST', `/inst-tests/${tid}/activate`)).body.isActive).toBe(true);

    const mine = await student('GET', '/mocks');
    expect(mine.body.tests).toHaveLength(1);
    expect(mine.body.tests[0].fromInstitution).toBe(true);

    // A student of another institution sees nothing of it.
    const otherTenant = await makeTenant();
    const other = await makeCollege('Other College', otherTenant.id);
    const { user, candidate } = await makeStudent((await makeBatch(other.id)).id, { collegeId: other.id });
    const outsider = appFor({ userId: user.id, role: Role.CANDIDATE, candidateId: candidate.id, tenantId: otherTenant.id });
    expect((await outsider('GET', '/mocks')).body.tests).toHaveLength(0);
    expect((await outsider('GET', `/mocks/${tid}`)).status).toBe(404);
    expect((await outsider('POST', `/mocks/${tid}/start`)).status).toBe(404);

    // Not in the platform's library either.
    expect((await platform('GET', '/tests')).body.map((t: { id: string }) => t.id)).not.toContain(tid);
  });

  it('is open to the platform team standing in the institution, and to nobody without one', async () => {
    const { tenant } = await world();
    const ops = await db.user.findUniqueOrThrow({ where: { email: 'ops@test.local' } });
    const standingIn = appFor({ userId: ops.id, role: Role.ADMIN, isPlatform: true, tenantId: tenant.id });
    expect((await standingIn('POST', '/inst-tests', { kind: 'MOCK', title: 'From the platform team', stream: 'General', minutes: 10 })).status).toBe(201);
    const nowhere = appFor({ userId: ops.id, role: Role.ADMIN, isPlatform: true });
    expect((await nowhere('GET', '/inst-tests')).status).toBe(403);
    const { app: author } = await contentAuthor();
    expect((await author('GET', '/inst-tests')).status).toBe(403);
  });

  it('cannot reach the platform library or another institution’s tests, nor make a starting test', async () => {
    const { platform, tenant } = await world();
    const uni = await institutionAdmin(tenant.id);
    const otherTenant = await makeTenant();
    const otherUni = await institutionAdmin(otherTenant.id, 'admin.university', 'other-uni@test.local');

    const platformTest = (await platform('POST', '/tests', { kind: 'MOCK', title: 'Platform mock', stream: 'General', minutes: 10 })).body.id;
    const otherTest = (await otherUni('POST', '/inst-tests', { kind: 'MOCK', title: 'Theirs', stream: 'General', minutes: 10 })).body.id;

    expect((await uni('GET', `/inst-tests/${platformTest}`)).status).toBe(404);
    expect((await uni('GET', `/inst-tests/${otherTest}`)).status).toBe(404);
    expect((await uni('DELETE', `/inst-tests/${otherTest}`)).status).toBe(404);
    expect((await uni('GET', '/inst-tests')).body).toHaveLength(0);
    expect((await uni('POST', '/inst-tests', { kind: 'STARTING', title: 'Ours', stream: 'General', minutes: 10 })).status).toBe(403);
  });

  it('is for admins only: not placement staff, nor an admin role without the permission', async () => {
    const { tenant, college } = await world();
    const onboarding = await institutionAdmin(tenant.id, 'admin.onboarding', 'onb@test.local');
    expect((await onboarding('GET', '/inst-tests')).status).toBe(403);
    const tpo = appFor({ userId: (await db.user.findUniqueOrThrow({ where: { email: 'ops@test.local' } })).id, role: Role.CAMPUS, collegeId: college.id });
    expect((await tpo('GET', '/inst-tests')).status).toBe(403);
  });
});

describe('question kinds: pick several, sort into groups, put in order', () => {
  const funnel = ['Awareness', 'Interest', 'Decision', 'Action'];

  it('are written with their answers, sent without them, and marked only when wholly right', async () => {
    const { platform, student } = await world();
    const id = (await platform('POST', '/tests', { kind: 'MOCK', title: 'Every kind', stream: 'General', minutes: 10 })).body.id;
    await platform('POST', `/tests/${id}/questions`, question('Basics'));
    await platform('POST', `/tests/${id}/questions`, {
      kind: 'many',
      section: 'Basics',
      stem: 'Which are search engines?',
      options: ['Bing', 'Excel', 'Google', 'Word'],
      answer: [2, 0],
    });
    await platform('POST', `/tests/${id}/questions`, {
      kind: 'sort',
      section: 'Accounts',
      stem: 'Asset or liability?',
      options: ['Cash', 'Loan', 'Stock'],
      groups: ['Asset', 'Liability'],
      answer: [0, 1, 0],
    });
    const made = await platform('POST', `/tests/${id}/questions`, {
      kind: 'order',
      section: 'Marketing',
      stem: 'Put the funnel in order.',
      options: funnel,
    });
    expect(made.status).toBe(201);
    expect(made.body.questions.map((q: { kind: string }) => q.kind)).toEqual(['one', 'many', 'sort', 'order']);
    expect(made.body.questions[1].answer).toEqual([0, 2]);
    await platform('POST', `/tests/${id}/activate`);

    const sit = (await student('POST', `/mocks/${id}/start`)).body;
    const [one, many, sort, order] = sit.questions;
    for (const q of sit.questions) {
      expect(q.answerIndex).toBeUndefined();
      expect(q.answer).toBeUndefined();
    }
    expect(sort.groups).toEqual(['Asset', 'Liability']);
    // Put-in-order comes shuffled, never already right.
    expect(order.options).toHaveLength(4);
    expect(order.options).not.toEqual(funnel);
    const rightOrder = funnel.map((step) => order.options.indexOf(step));

    const done = await student('POST', `/mocks/${id}/submit`, {
      answers: { [one.id]: 1, [many.id]: [0, 2], [sort.id]: [0, 1, 0], [order.id]: rightOrder },
    });
    expect(done.body.result).toMatchObject({ score: 4, total: 4, percent: 100 });
    expect(done.body.review.every((r: { right: boolean }) => r.right)).toBe(true);
    expect(done.body.review[2].answerText).toEqual(['Cash → Asset', 'Loan → Liability', 'Stock → Asset']);
    expect(done.body.review[3].chosenText).toEqual(funnel);

    // Half right is not right: one tick short, one item misplaced, two steps swapped.
    await student('POST', `/mocks/${id}/start`);
    const swapped = [rightOrder[1], rightOrder[0], rightOrder[2], rightOrder[3]];
    const again = await student('POST', `/mocks/${id}/submit`, {
      answers: { [one.id]: 1, [many.id]: [2], [sort.id]: [0, 0, 0], [order.id]: swapped },
    });
    expect(again.body.result).toMatchObject({ score: 1, total: 4 });
    expect(again.body.review[1]).toMatchObject({ right: false, chosenText: ['Google'], answerText: ['Bing', 'Google'] });
    expect(again.body.review[3].chosenText).toEqual(['Interest', 'Awareness', 'Decision', 'Action']);
  });

  it('refuses a question that cannot be answered', async () => {
    const { platform } = await world();
    const id = (await platform('POST', '/tests', { kind: 'MOCK', title: 'Checks', stream: 'General', minutes: 10 })).body.id;
    const add = (q: object) => platform('POST', `/tests/${id}/questions`, { section: 'S', stem: 'A question?', ...q });
    expect((await add({ kind: 'many', options: ['A', 'B'], answer: [] })).status).toBe(400);
    expect((await add({ kind: 'many', options: ['A', 'B'], answer: [5] })).status).toBe(400);
    expect((await add({ kind: 'sort', options: ['A', 'B'], groups: ['Only one'], answer: [0, 0] })).status).toBe(400);
    expect((await add({ kind: 'sort', options: ['A', 'B'], groups: ['X', 'Y'], answer: [0] })).status).toBe(400);
    expect((await add({ kind: 'order', options: ['A', 'B'] })).status).toBe(400);
    expect((await add({ kind: 'one', options: ['A', 'B'], answerIndex: 2 })).status).toBe(400);
    // A question sent the old way, with no kind, is still a pick-one.
    const plain = await add({ options: ['A', 'B'], answerIndex: 1 });
    expect(plain.status).toBe(201);
    expect(plain.body.questions[0]).toMatchObject({ kind: 'one', answerIndex: 1, answer: null });
  });
});

describe('analysis of a go, and the report on a test', () => {
  const trace = (ids: string[], endedBy: 'SUBMIT' | 'TIMEOUT' = 'SUBMIT') => ({
    ms: 90_000,
    away: { count: 1, ms: 4_000 },
    endedBy,
    questions: Object.fromEntries(ids.map((id, i) => [id, { ms: (i + 1) * 10_000, visits: 1, changes: i === 0 ? 1 : 0, first: 0 }])),
  });

  it('keeps what the screen noted, reads it back for the student, and compares with the last go', async () => {
    const { platform, student } = await world();
    const id = await liveTest(platform, 'MOCK', 'Marketing', 'Timed mock');
    const sit = (await student('POST', `/mocks/${id}/start`)).body;
    const ids = sit.questions.map((x: { id: string }) => x.id);

    const first = await student('POST', `/mocks/${id}/submit`, { answers: { [ids[0]]: 1 }, trace: trace(ids, 'TIMEOUT') });
    expect(first.body.analysis).toMatchObject({ totalMs: 90_000, endedBy: 'TIMEOUT', awayCount: 1, unanswered: 1 });
    // Changed from option 0 (wrong) to 1 (right).
    expect(first.body.analysis.changes).toMatchObject({ wrongToRight: 1 });
    expect(first.body.review[0].ms).toBe(10_000);
    expect(first.body.previous).toBeNull();

    await student('POST', `/mocks/${id}/start`);
    const second = await student('POST', `/mocks/${id}/submit`, { answers: { [ids[0]]: 1, [ids[1]]: 1 }, trace: trace(ids) });
    expect(second.body.previous).toMatchObject({ number: 1, totalMs: 90_000 });

    const past = await student('GET', `/mocks/${id}/attempts/1`);
    expect(past.body.analysis).toMatchObject({ endedBy: 'TIMEOUT' });
    expect((await student('GET', `/mocks/${id}`)).body.attempts[0].totalMs).toBe(90_000);

    // A screen that sends nothing, or nonsense, still gets its result.
    await student('POST', `/mocks/${id}/start`);
    const bare = await student('POST', `/mocks/${id}/submit`, { answers: {}, trace: { ms: 'soon' } });
    expect(bare.status).toBe(200);
    expect(bare.body.analysis).toBeNull();

    const report = await platform('GET', `/tests/${id}/report`);
    expect(report.status).toBe(200);
    expect(report.body.summary).toMatchObject({ finished: 3, students: 1, timed: 2, timedOutShare: 50, leftPageShare: 100 });
    expect(report.body.questions[0]).toMatchObject({ n: 1, goes: 3, rightShare: 67, averageMs: 10_000 });
    expect(report.body.byCollege).toHaveLength(1);
  });
});

describe("a student's own performance at mock tests", () => {
  it('reads every go together: trend, sections, tests and habits', async () => {
    const { platform, student } = await world();
    expect((await student('GET', '/mocks/progress')).body.summary).toMatchObject({ goes: 0, averagePercent: null });

    const id = await liveTest(platform, 'MOCK', 'Marketing', 'First mock');
    const go = async (answers: (ids: string[]) => Record<string, number>, traced = true) => {
      const ids = (await student('POST', `/mocks/${id}/start`)).body.questions.map((x: { id: string }) => x.id);
      const trace = traced
        ? { ms: 60_000, endedBy: 'SUBMIT', questions: Object.fromEntries(ids.map((q: string) => [q, { ms: 20_000, visits: 1, changes: 0 }])) }
        : undefined;
      return student('POST', `/mocks/${id}/submit`, { answers: answers(ids), trace });
    };
    await go(() => ({}), false);
    await go((ids) => ({ [ids[0]!]: 1 }));
    await go((ids) => ({ [ids[0]!]: 1, [ids[1]!]: 2 }));

    const p = (await student('GET', '/mocks/progress')).body;
    expect(p.summary).toMatchObject({ goes: 3, tests: 1, thisWeek: 3, bestPercent: 100, practisedMs: 120_000 });
    expect(p.timeline.map((t: { percent: number }) => t.percent)).toEqual([0, 50, 100]);
    expect(p.timeline[0].totalMs).toBeNull();
    expect(p.tests[0]).toMatchObject({ title: 'First mock', goes: 3, first: 0, best: 100, last: 100 });
    // Weakest first, each with which way it is moving.
    expect(p.sections.length).toBeGreaterThan(0);
    expect(p.sections[0]).toHaveProperty('earlier');
    expect(p.habits).toMatchObject({ traced: 2, msPerQuestion: 20_000, timeouts: 0 });
  });
});

describe("a student's analysis of one mock test", () => {
  it('goes go by go: sections, questions they keep missing, and others only once there are enough', async () => {
    const { platform, student } = await world();
    const id = await liveTest(platform, 'MOCK', 'Marketing', 'Per-test mock');
    const go = async (answers: (ids: string[]) => Record<string, number>) => {
      const ids = (await student('POST', `/mocks/${id}/start`)).body.questions.map((x: { id: string }) => x.id);
      await student('POST', `/mocks/${id}/submit`, { answers: answers(ids) });
    };
    await go((ids) => ({ [ids[0]!]: 1 }));
    await go((ids) => ({ [ids[0]!]: 1, [ids[1]!]: 0 }));

    const a = (await student('GET', `/mocks/${id}/progress`)).body;
    expect(a.goes.map((g: { percent: number }) => g.percent)).toEqual([50, 50]);
    expect(a.questions[0]).toMatchObject({ n: 1, right: 2, goes: 2, latestRight: true, keepsMissing: false });
    expect(a.questions[1]).toMatchObject({ right: 0, keepsMissing: true });
    expect(a.sections.length).toBeGreaterThan(0);
    expect(a.others).toBeNull();

    const overall = (await student('GET', '/mocks/progress')).body;
    expect(overall.others).toMatchObject({ learn: { checks: 0 }, simulations: { tries: 0 } });

    // Another institution's student cannot open it.
    expect((await student('GET', `/mocks/nope/progress`)).status).toBe(404);
  });
});

describe('proctoring', () => {
  const trace = (proctor?: object) => ({ ms: 60_000, away: { count: 2, ms: 9_000 }, endedBy: 'SUBMIT', questions: {}, proctor });

  it('marks late answers by the server clock, past a short grace', () => {
    const start = new Date('2026-12-01T10:00:00Z');
    expect(overtimeOf(start, 15, new Date('2026-12-01T10:15:20Z'))).toBe(0);
    expect(overtimeOf(start, 15, new Date('2026-12-01T10:20:00Z'))).toBe(300);
    expect(overtimeOf(null, 15, new Date())).toBe(0);
  });

  it('keeps what proctoring noted, and says when a go wants a second look', async () => {
    const { platform, student } = await world();
    const id = await liveTest(platform, 'MOCK', 'Marketing', 'Proctored mock');
    const sit = await student('POST', `/mocks/${id}/start`);
    expect(sit.body.proctored).toBe(true);
    const done = await student('POST', `/mocks/${id}/submit`, {
      answers: {},
      trace: trace({ fullscreen: true, fullscreenExits: 1, windowLeaves: 1, pastes: 1, events: [{ kind: 'PASTE', at: 4000 }] }),
    });
    expect(done.status).toBe(200);
    expect(done.body.analysis.proctor).toMatchObject({ tabSwitches: 2, windowLeaves: 1, fullscreenExits: 1, pastes: 1, overtimeSec: 0, review: true });
    expect(done.body.analysis.proctor.reasons).toEqual(['Left the test 4 times', 'Pasted into an answer once']);

    // Started 40 minutes ago on a 15-minute test: the answers are late, whatever the screen said.
    const again = await student('POST', `/mocks/${id}/start`);
    const attempt = await db.baselineAttempt.findFirstOrThrow({ where: { testId: id, number: again.body.number } });
    await db.baselineAttempt.update({ where: { id: attempt.id }, data: { startedAt: new Date(Date.now() - 40 * 60_000) } });
    const late = await student('POST', `/mocks/${id}/submit`, { answers: {}, trace: trace({ fullscreen: true }) });
    expect(late.body.analysis.proctor.overtimeSec).toBeGreaterThan(24 * 60);
    expect(late.body.analysis.proctor.review).toBe(true);

    // The institution's report counts them, without naming anyone.
    const report = await platform('GET', `/tests/${id}/report`);
    expect(report.body.summary.proctoring).toMatchObject({ goes: 2, forReview: 2, pasted: 1, late: 1 });
  });

  it('keeps no proctoring record on a test that is not proctored', async () => {
    const { platform, student } = await world();
    const id = await liveTest(platform, 'MOCK', 'Marketing', 'Open-book mock');
    const detail = await platform('GET', `/tests/${id}`);
    expect(detail.body.proctored).toBe(true);
    await db.baselineTest.update({ where: { id }, data: { proctored: false } });
    expect((await student('POST', `/mocks/${id}/start`)).body.proctored).toBe(false);
    const done = await student('POST', `/mocks/${id}/submit`, { answers: {}, trace: trace({ fullscreen: false, pastes: 3 }) });
    expect(done.body.analysis.proctor).toBeNull();
  });
});
