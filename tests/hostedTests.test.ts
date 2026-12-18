import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { ApplicationStatus as S, Role } from '@prisma/client';
import { db } from './setup.js';
import { makeApplication, makeBatch, makeCollege, makeCompany, makeDrive, makeJob, makeRecruiter, makeStudent, makeTenant } from './factories.js';
import { candidateAssessmentRouter, companyAssessmentRouter } from '../src/modules/assessments/assessment.routes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/**
 * Tests taken on Apli.ai: a company writes the questions, a student takes it
 * against a clock without ever being sent the answers, it is marked on the
 * server, and it is decided at once when nothing needs a person to read.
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
  app.use('/candidate/assessments', candidateAssessmentRouter);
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

const QUESTIONS = [
  { kind: 'choice', prompt: 'Which is a liability?', options: ['Cash', 'A bank loan', 'Stock'], correct: [1], multiple: false },
  { kind: 'choice', prompt: 'Which are assets?', options: ['Cash', 'A bank loan', 'Stock'], correct: [0, 2], multiple: true },
  { kind: 'order', prompt: 'Put the close in order', items: ['Post entries', 'Reconcile', 'Report'] },
];

async function world(questions: unknown[] = QUESTIONS, extra: Record<string, unknown> = {}) {
  const company = await makeCompany();
  const recruiter = await makeRecruiter(company.id);
  const job = await makeJob(company.id, recruiter.id, { rounds: 1 });
  const tenant = await makeTenant();
  const college = await makeCollege('Demo College', tenant.id);
  const batch = await makeBatch(college.id);
  const drive = await makeDrive(college.id, batch.id);
  const { user, candidate } = await makeStudent(batch.id, { collegeId: college.id });
  const app = await makeApplication(candidate.id, job.id, drive.id, S.SHORTLISTED);
  const co = appFor({ userId: recruiter.id, role: Role.COMPANY, companyId: company.id });
  const me = appFor({ userId: user.id, role: Role.CANDIDATE, candidateId: candidate.id });
  const made = await co('POST', '/company/assessments', { title: 'Accounts basics', durationMin: 20, passPct: 60, questions, ...extra });
  expect(made.status).toBe(201);
  const test = made.body.assessment;
  const sent = await co('POST', `/company/assessments/${test.id}/assign`, { applicationIds: [app.id] });
  expect(sent.body.assigned).toBe(1);
  const mineList = await me('GET', '/candidate/assessments');
  return { co, me, test, assignment: mineList.body.assessments[0], user, candidate };
}

describe('tests taken on Apli.ai', () => {
  it('starts a clock, never sends the answers, and decides at once', async () => {
    const { co, me, test, assignment, user } = await world();
    expect(assignment.assessment.hosted).toBe(true);
    expect(assignment.assessment.questionCount).toBe(3);
    expect(JSON.stringify(assignment)).not.toContain('correct');

    const start = await me('POST', `/candidate/assessments/${assignment.id}/start`);
    expect(start.status).toBe(200);
    expect(start.body.questions).toHaveLength(3);
    expect(JSON.stringify(start.body.questions)).not.toContain('correct');
    expect(start.body.assessment.endsAt).toBeTruthy();
    const [q1, q2, q3] = start.body.questions;

    // Opening it again does not restart the clock.
    const again = await me('POST', `/candidate/assessments/${assignment.id}/start`);
    expect(again.body.assessment.startedAt).toBe(start.body.assessment.startedAt);

    // Saved as they go, and given back on reopening.
    expect((await me('PUT', `/candidate/assessments/${assignment.id}/answers`, { answers: { [q1.id]: [1] } })).status).toBe(200);
    expect((await me('POST', `/candidate/assessments/${assignment.id}/start`)).body.answers).toEqual({ [q1.id]: [1] });

    // Two right of three (the order left wrong): 67% against a 60% pass mark.
    const wrongOrder = [2, 1, 0];
    const done = await me('POST', `/candidate/assessments/${assignment.id}/finish`, { answers: { [q1.id]: [1], [q2.id]: [0, 2], [q3.id]: wrongOrder } });
    expect(done.status).toBe(200);
    expect(done.body.assessment.status).toBe('PASSED');
    expect(Number(done.body.assessment.score)).toBeGreaterThanOrEqual(2);
    expect(Number(done.body.assessment.maxScore)).toBe(3);

    // Only once.
    expect((await me('POST', `/candidate/assessments/${assignment.id}/finish`, { answers: {} })).status).toBe(400);
    expect(await db.notification.count({ where: { userId: user.id, type: 'assessment.result' } })).toBe(1);

    // The company reads it question by question.
    const read = await co('GET', `/company/assessments/assignments/${assignment.id}/answers`);
    expect(read.status).toBe(200);
    expect(read.body.questions[0]).toMatchObject({ prompt: 'Which is a liability?', answer: ['A bank loan'], correct: true });

    // Started, so its questions are fixed.
    const edit = await co('PUT', `/company/assessments/${test.id}`, { title: 'Accounts basics', passPct: 60, questions: QUESTIONS.slice(0, 2) });
    expect(edit.status).toBe(400);
    const rename = await co('GET', `/company/assessments/${test.id}`);
    const keep = await co('PUT', `/company/assessments/${test.id}`, { title: 'Accounts basics, part 1', passPct: 60, durationMin: 25, questions: rename.body.assessment.questions });
    expect(keep.status).toBe(200);
    expect((await co('DELETE', `/company/assessments/${test.id}`)).status).toBe(400);
  });

  it('leaves it to the company when there is a written answer', async () => {
    const { me, assignment } = await world([...QUESTIONS, { kind: 'text', prompt: 'Why reconcile before reporting?', minWords: 0 }]);
    const start = await me('POST', `/candidate/assessments/${assignment.id}/start`);
    const answers = Object.fromEntries(start.body.questions.map((q: { id: string; kind: string }) => [q.id, q.kind === 'text' ? 'So the figures agree.' : [0]]));
    const done = await me('POST', `/candidate/assessments/${assignment.id}/finish`, { answers });
    expect(done.body.assessment.status).toBe('SUBMITTED');
  });

  it('hands in what was saved when the clock runs out', async () => {
    const { me, assignment } = await world();
    const start = await me('POST', `/candidate/assessments/${assignment.id}/start`);
    const q1 = start.body.questions[0];
    await me('PUT', `/candidate/assessments/${assignment.id}/answers`, { answers: { [q1.id]: [1] } });
    // Started an hour ago on a 20-minute test.
    await db.assessmentAssignment.update({ where: { id: assignment.id }, data: { startedAt: new Date(Date.now() - 60 * 60_000) } });
    expect((await me('PUT', `/candidate/assessments/${assignment.id}/answers`, { answers: {} })).status).toBe(400);
    const list = await me('GET', '/candidate/assessments');
    const row = list.body.assessments[0];
    expect(row.status).toBe('FAILED');
    expect(Number(row.score)).toBe(1);
  });

  it('needs questions or a link, and is not handed in by reference', async () => {
    const company = await makeCompany();
    const recruiter = await makeRecruiter(company.id);
    const co = appFor({ userId: recruiter.id, role: Role.COMPANY, companyId: company.id });
    expect((await co('POST', '/company/assessments', { title: 'Empty' })).status).toBe(400);
    expect((await co('POST', '/company/assessments', { title: 'Elsewhere', url: 'https://tests.example.com/a' })).status).toBe(201);

    const { me, assignment } = await world();
    expect((await me('POST', `/candidate/assessments/${assignment.id}/submit`, { ref: 'ABC' })).status).toBe(400);
  });

  it('keeps one company out of another company’s tests', async () => {
    const { test, assignment } = await world();
    const other = await makeCompany();
    const otherRec = await makeRecruiter(other.id);
    const them = appFor({ userId: otherRec.id, role: Role.COMPANY, companyId: other.id });
    expect((await them('GET', `/company/assessments/${test.id}`)).status).toBe(404);
    expect((await them('GET', `/company/assessments/assignments/${assignment.id}/answers`)).status).toBe(404);
  });
});
