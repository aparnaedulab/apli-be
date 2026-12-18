import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { ApplicationStatus as S, Role } from '@prisma/client';
import { db } from './setup.js';
import { makeApplication, makeBatch, makeCollege, makeCompany, makeDrive, makeJob, makeRecruiter, makeStudent, makeTenant } from './factories.js';
import { applicationRouter } from '../src/modules/applications/application.routes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/**
 * The hiring report: how far each application got (by its history, not only
 * where it stands now), offers and how they were answered, times, and by
 * college - from the company's own applications only.
 */

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

function appFor(userId: string, companyId: string) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: unknown }).session = { userId, role: Role.COMPANY, companyId };
    next();
  });
  app.use('/company/applications', applicationRouter);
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
    const payload: any = type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer());
    return { status: res.status, type, disposition: res.headers.get('content-disposition'), body: payload };
  };
}


async function world() {
  const company = await makeCompany();
  const recruiter = await makeRecruiter(company.id);
  const job = await makeJob(company.id, recruiter.id, { rounds: 1 });
  const tenant = await makeTenant();
  const college = await makeCollege('Demo College', tenant.id);
  const batch = await makeBatch(college.id);
  const drive = await makeDrive(college.id, batch.id);
  const DAY = 86_400_000;
  const applied = new Date(Date.now() - 10 * DAY);
  /** One application with the history it went through, each step a day apart. */
  const make = async (path: S[]) => {
    const { candidate } = await makeStudent(batch.id, { collegeId: college.id });
    const a = await makeApplication(candidate.id, job.id, drive.id, path.at(-1) ?? S.APPLIED);
    await db.application.update({ where: { id: a.id }, data: { appliedAt: applied } });
    let from: S = S.APPLIED;
    for (const [i, to] of path.entries()) {
      await db.statusEvent.create({ data: { applicationId: a.id, fromStatus: from, toStatus: to, createdAt: new Date(applied.getTime() + (i + 1) * 2 * DAY) } });
      from = to;
    }
    return a;
  };
  await make([]); // still new
  await make([S.REJECTED]); // turned down
  await make([S.SHORTLISTED, S.IN_ROUND, S.REJECTED]); // interviewed, then out
  await make([S.SHORTLISTED, S.IN_ROUND, S.OFFERED]); // offer waiting
  await make([S.SHORTLISTED, S.IN_ROUND, S.OFFERED, S.ACCEPTED]); // accepted
  await make([S.SHORTLISTED, S.IN_ROUND, S.OFFERED, S.DECLINED]); // declined

  // Another company's applicant must never count.
  const other = await makeCompany();
  const otherRec = await makeRecruiter(other.id);
  const otherJob = await makeJob(other.id, otherRec.id, { rounds: 1 });
  const { candidate } = await makeStudent(batch.id, { collegeId: college.id });
  await makeApplication(candidate.id, otherJob.id, drive.id, S.HIRED);
  return { company, recruiter, job };
}

describe('hiring report', () => {
  it('counts how far each application got, by its history', async () => {
    const { company, recruiter } = await world();
    const call = appFor(recruiter.id, company.id);
    const r = await call('GET', '/company/applications/report');
    expect(r.status).toBe(200);
    expect(Object.fromEntries(r.body.funnel.map((f: { label: string; count: number }) => [f.label, f.count]))).toEqual({
      Applied: 6,
      Shortlisted: 4,
      Interviewed: 4,
      Offered: 3,
      Accepted: 1,
      Hired: 0,
    });
    expect(r.body.offers).toMatchObject({ made: 3, accepted: 1, declined: 1, waiting: 1, acceptance: 50 });
    expect(r.body.waiting.count).toBe(1);
    // Every answered application heard first two days after applying.
    expect(r.body.times.toFirstAnswer).toBe(2);
    expect(r.body.times.toOffer).toBe(6);
    expect(r.body.byCollege).toHaveLength(1);
    expect(r.body.byCollege[0]).toMatchObject({ name: 'Demo College', applied: 6, shortlisted: 4, shortlistRate: 67 });
    expect(r.body.byJob).toHaveLength(1);
    expect(r.body.weeks).toHaveLength(12);
  });

  it('narrows to a period and a job, and gives the same as a workbook', async () => {
    const { company, recruiter, job } = await world();
    const call = appFor(recruiter.id, company.id);
    const recent = await call('GET', '/company/applications/report?days=30');
    expect(recent.body.funnel[0].count).toBe(6);
    await db.application.updateMany({ where: { jobId: job.id }, data: { appliedAt: new Date(Date.now() - 100 * 86_400_000) } });
    const none = await call('GET', `/company/applications/report?days=90&jobId=${job.id}`);
    expect(none.body.funnel[0].count).toBe(0);
    expect((await call('GET', '/company/applications/report?days=7')).status).toBe(400);

    const x = await call('GET', '/company/applications/report.xlsx');
    expect(x.status).toBe(200);
    expect(x.type).toContain('spreadsheetml');
    expect(x.disposition).toContain('Hiring report.xlsx');
    expect((x.body as Buffer).subarray(0, 2).toString()).toBe('PK');
  });
});
