import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { JobStatus, PostingStatus, Role } from '@prisma/client';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeCompany, makeDrive, makeRecruiter, makeStudent } from './factories.js';
import { studentJobsRouter } from '../src/modules/candidates/studentJobs.routes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/** Saved jobs: a student keeps a role to come back to; only roles they can see, and only their own list. */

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
  app.use('/candidate/jobs', studentJobsRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  servers.push(server);
  const { port } = server.address() as AddressInfo;

  async function call(path: string, method = 'GET') {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  }

  // The port rides along for the tests that post rather than read.
  return Object.assign(call, { port });
}

/** A verified student in an open drive, with the skills they claim. */
async function studentWith(skills: string[]) {
  const college = await makeCollege();
  const batch = await makeBatch(college.id);
  const drive = await makeDrive(college.id, batch.id);
  const { user, candidate } = await makeStudent(batch.id, { collegeId: college.id, frozen: true });

  for (const name of skills) {
    const skill = await db.skill.upsert({ where: { name }, update: {}, create: { name } });
    await db.candidateSkill.create({ data: { candidateId: candidate.id, skillId: skill.id } });
  }

  return {
    call: appFor({ userId: user.id, role: Role.CANDIDATE, candidateId: candidate.id }),
    driveId: drive.id,
    candidateId: candidate.id,
  };
}

/** A published role in that drive, asking for these skills. */
async function roleAsking(
  driveId: string,
  title: string,
  asks: { name: string; required?: boolean }[],
  deadlineDays = 30,
) {
  const company = await makeCompany();
  const owner = await makeRecruiter(company.id);

  const job = await db.job.create({
    data: {
      companyId: company.id,
      createdById: owner.id,
      title,
      description: 'A role.',
      deadline: new Date(Date.now() + deadlineDays * 86_400_000),
      status: JobStatus.PUBLISHED,
      publishedAt: new Date(),
      openToAll: true,
      skills: {
        create: await Promise.all(
          asks.map(async (a) => ({
            skillId: (await db.skill.upsert({ where: { name: a.name }, update: {}, create: { name: a.name } })).id,
            isRequired: a.required ?? false,
          })),
        ),
      },
    },
  });

  await db.jobPosting.create({
    data: { jobId: job.id, placementId: driveId, status: PostingStatus.ACCEPTED, decidedAt: new Date() },
  });

  return job;
}

describe('saved jobs', () => {
  it('saves, shows as saved on the list and the page, and unsaves', async () => {
    const me = await studentWith([]);
    const job = await roleAsking(me.driveId, 'Analyst', []);
    expect((await me.call(`/candidate/jobs/${job.id}/save`, 'PUT')).body).toEqual({ saved: true });
    expect((await me.call(`/candidate/jobs/${job.id}/save`, 'PUT')).status).toBe(200); // twice is once
    expect(await db.savedJob.count({ where: { candidateId: me.candidateId } })).toBe(1);

    const list = await me.call('/candidate/jobs');
    expect(list.body.jobs.find((j: { id: string }) => j.id === job.id).saved).toBe(true);
    expect((await me.call(`/candidate/jobs/${job.id}`)).body.job.saved).toBe(true);

    await me.call(`/candidate/jobs/${job.id}/save`, 'DELETE');
    expect((await me.call(`/candidate/jobs/${job.id}`)).body.job.saved).toBe(false);
  });

  it('cannot save a role the student cannot see, and lists are each their own', async () => {
    const me = await studentWith([]);
    const other = await studentWith([]);
    const theirs = await roleAsking(other.driveId, 'Elsewhere', []);
    expect((await me.call(`/candidate/jobs/${theirs.id}/save`, 'PUT')).status).toBe(404);

    await other.call(`/candidate/jobs/${theirs.id}/save`, 'PUT');
    const mine = await roleAsking(me.driveId, 'Mine', []);
    expect((await me.call('/candidate/jobs')).body.jobs.find((j: { id: string }) => j.id === mine.id).saved).toBe(false);
  });
});

describe('readiness before applying', () => {
  it('shows how ready the student is for the role, with the skills they lack, and never blocks applying', async () => {
    const me = await studentWith(['SQL']);
    const job = await roleAsking(me.driveId, 'Data Analyst', [{ name: 'SQL' }, { name: 'Python' }]);
    await db.round.create({ data: { jobId: job.id, order: 1, name: 'Aptitude test', type: 'MCQ_TEST' } });

    const page = (await me.call(`/candidate/jobs/${job.id}`)).body;
    const r = page.readiness;
    expect(r.applied).toBe(false);
    expect(r.parts.map((p: { label: string }) => p.label)).toEqual(['Aptitude', 'Subject knowledge', 'Skills they ask for']);
    // Nothing practised yet: only the skills are measured, half of them.
    expect(r.score).toBe(50);
    expect(r.missingSkills).toEqual(['Python']);
    expect(r.disclaimer).toMatch(/not a prediction/);
    expect(page.canApply).toBe(true);

    // Practice moves it: ten right answers measure aptitude.
    const q = await db.aptitudeQuestion.create({
      data: { section: 'QUANT', topic: 'Percentages', stem: 'Ten percent of 50?', options: ['5', '10'], answerIndex: 0 },
    });
    await db.aptitudeAttempt.createMany({
      data: Array.from({ length: 10 }, () => ({ candidateId: me.candidateId, questionId: q.id, chosenIndex: 0, correct: true })),
    });
    const after = (await me.call(`/candidate/jobs/${job.id}`)).body.readiness;
    expect(after.parts[0].score).toBe(100);
    expect(after.score).toBe(75);
  });
});

