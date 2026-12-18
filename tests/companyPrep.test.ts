import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { ApplicationStatus as S, Role } from '@prisma/client';
import { makeApplication, makeBatch, makeCollege, makeCompany, makeDrive, makeJob, makeRecruiter, makeStudent, makeTenant } from './factories.js';
import { companyAssessmentRouter } from '../src/modules/assessments/assessment.routes.js';
import { companyPrepRouter } from '../src/modules/candidates/companyPrep.routes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/**
 * Company preparation hubs: a page per company the student can apply to, and
 * practice from the company's past tests - only those it chose to share, and
 * marked without anything being kept for the company to see.
 */

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

function appFor(session: Record<string, unknown>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: unknown }).session = session;
    next();
  });
  app.use('/company/assessments', companyAssessmentRouter);
  app.use('/candidate/companies', companyPrepRouter);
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
    return { status: res.status, body: (await res.json()) as any };
  };
}

async function student() {
  const tenant = await makeTenant();
  const college = await makeCollege('Demo College', tenant.id);
  const batch = await makeBatch(college.id);
  const drive = await makeDrive(college.id, batch.id);
  const { user, candidate } = await makeStudent(batch.id, { collegeId: college.id });
  return { drive, candidate, call: appFor({ userId: user.id, role: Role.CANDIDATE, candidateId: candidate.id }) };
}

describe('company preparation hubs', () => {
  it('shows a company the student applied to, its process, and practice only once shared', async () => {
    const company = await makeCompany('Demo Ledger Co');
    const recruiter = await makeRecruiter(company.id);
    const job = await makeJob(company.id, recruiter.id, { rounds: 1 });
    const me = await student();
    await makeApplication(me.candidate.id, job.id, me.drive.id, S.SHORTLISTED);
    const co = appFor({ userId: recruiter.id, role: Role.COMPANY, companyId: company.id });

    const made = await co('POST', '/company/assessments', {
      title: 'Last year’s accounts test',
      questions: [
        { kind: 'choice', prompt: 'Which is a liability?', options: ['Cash', 'A bank loan'], correct: [1], multiple: false, explain: 'You owe it.' },
        { kind: 'text', prompt: 'Explain depreciation in a line.' },
      ],
    });
    const testId = made.body.assessment.id;

    const list = await me.call('GET', '/candidate/companies');
    const mine = list.body.companies.find((c: { id: string }) => c.id === company.id);
    expect(mine).toMatchObject({ name: 'Demo Ledger Co', applied: true, practiceSets: 0 });

    const hub = await me.call('GET', `/candidate/companies/${company.id}`);
    expect(hub.status).toBe(200);
    expect(hub.body.process.map((p: { label: string }) => p.label)).toEqual(['Resume screen']);
    expect(hub.body.roles[0].readiness.score === null || typeof hub.body.roles[0].readiness.score === 'number').toBe(true);
    expect(hub.body.practice).toEqual([]);
    expect((await me.call('GET', `/candidate/companies/${company.id}/practice/${testId}`)).status).toBe(404);

    // The company shares it.
    expect((await co('PUT', `/company/assessments/${testId}/practice`, { shared: true })).status).toBe(200);
    const shared = await me.call('GET', `/candidate/companies/${company.id}`);
    expect(shared.body.practice).toMatchObject([{ id: testId, questionCount: 1 }]);

    const set = await me.call('GET', `/candidate/companies/${company.id}/practice/${testId}`);
    expect(set.body.questions).toHaveLength(1); // the written one is left out
    expect(set.body.questions[0].correct).toBeUndefined(); // no answers sent
    const qid = set.body.questions[0].id;
    const marked = await me.call('POST', `/candidate/companies/${company.id}/practice/${testId}/check`, { answers: { [qid]: [1] } });
    expect(marked.body).toMatchObject({ score: 1, total: 1 });
    expect(marked.body.questions[qid]).toMatchObject({ correct: true, explain: 'You owe it.' });

    // Unshared, it goes again.
    await co('PUT', `/company/assessments/${testId}/practice`, { shared: false });
    expect((await me.call('GET', `/candidate/companies/${company.id}/practice/${testId}`)).status).toBe(404);
  });

  it('is closed to a student with no role there, and a link-only test cannot be shared', async () => {
    const company = await makeCompany();
    const recruiter = await makeRecruiter(company.id);
    await makeJob(company.id, recruiter.id, { rounds: 1 });
    const other = await student();
    expect((await other.call('GET', `/candidate/companies/${company.id}`)).status).toBe(404);
    expect((await other.call('GET', '/candidate/companies')).body.companies.some((c: { id: string }) => c.id === company.id)).toBe(false);

    const co = appFor({ userId: recruiter.id, role: Role.COMPANY, companyId: company.id });
    const link = await co('POST', '/company/assessments', { title: 'On our platform', url: 'https://tests.example.com/x' });
    expect((await co('PUT', `/company/assessments/${link.body.assessment.id}/practice`, { shared: true })).status).toBe(400);
  });
});
