import { describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { ApplicationStatus as S, Role } from '@prisma/client';
import { db } from './setup.js';
import { makeApplication, makeBatch, makeCollege, makeCompany, makeDrive, makeJob, makeRecruiter, makeStudent } from './factories.js';
import { candidateRouter } from '../src/modules/candidates/candidate.routes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { companyStudent } from '../src/modules/companyApp/students.js';

/** The optional 60-second introduction: recorded, replaced, removed; seen by companies the student applied to. */

const WEBM = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(60, 1)]);
const ALL = { jobs: 'edit', work: 'edit', interviews: 'edit', offers: 'edit' } as never;

async function serve(session: Record<string, unknown>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: unknown }).session = session;
    next();
  });
  app.use('/candidate', candidateRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  const { port } = server.address() as AddressInfo;
  const send = async (seconds: string) => {
    const form = new FormData();
    form.append('file', new Blob([WEBM], { type: 'video/webm' }), 'intro.webm');
    form.append('seconds', seconds);
    const res = await fetch(`http://127.0.0.1:${port}/candidate/intro-video`, { method: 'POST', body: form });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as any };
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const remove = async () => (await (await fetch(`http://127.0.0.1:${port}/candidate/intro-video`, { method: 'DELETE' })).json()) as any;
  return { send, remove, close: () => server.close() };
}

describe('the 60-second introduction', () => {
  it('saves, refuses over a minute, replaces, and removes', async () => {
    const college = await makeCollege();
    const batch = await makeBatch(college.id);
    const { user, candidate } = await makeStudent(batch.id, { collegeId: college.id });
    const s = await serve({ userId: user.id, role: Role.CANDIDATE, candidateId: candidate.id });
    try {
      const first = await s.send('42');
      expect(first.status).toBe(201);
      expect(first.body.profile.introVideo).toMatchObject({ seconds: 42 });
      expect((await s.send('90')).status).toBe(400);
      const again = await s.send('55');
      expect(again.body.profile.introVideo.url).not.toBe(first.body.profile.introVideo.url);
      expect((await s.remove()).profile.introVideo).toBeNull();
    } finally {
      s.close();
    }
  });

  it('is seen by a company only once the student has applied to it', async () => {
    const college = await makeCollege();
    const batch = await makeBatch(college.id);
    const drive = await makeDrive(college.id, batch.id);
    const { candidate } = await makeStudent(batch.id, { collegeId: college.id });
    await db.candidate.update({ where: { id: candidate.id }, data: { introVideoUrl: '/api/files/video/x.webm', introVideoSeconds: 50 } });
    const company = await makeCompany();
    const rec = await makeRecruiter(company.id);
    const job = await makeJob(company.id, rec.id, { rounds: 1 });

    await expect(companyStudent(company.id, candidate.id, ALL)).rejects.toThrow();
    await makeApplication(candidate.id, job.id, drive.id, S.APPLIED);
    const seen = await companyStudent(company.id, candidate.id, ALL);
    expect(seen.student.introVideo).toEqual({ url: '/api/files/video/x.webm', seconds: 50 });
  });
});
