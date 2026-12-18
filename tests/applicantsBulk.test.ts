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
 * Filtering and acting on many applicants of one job at once: the list
 * carries what the filters need, a bulk decision moves each student exactly
 * as the single buttons do, skips (and names) anyone it does not fit, and
 * never reaches another company's applicants.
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
  const apps = [];
  for (const status of [S.APPLIED, S.UNDER_REVIEW, S.OFFERED]) {
    const { candidate } = await makeStudent(batch.id, { collegeId: college.id });
    apps.push(await makeApplication(candidate.id, job.id, drive.id, status));
  }
  return { company, recruiter, job, college, batch, drive, apps, call: appFor(recruiter.id, company.id) };
}

describe('applicants: filters and bulk actions', () => {
  it('lists what the filters need: year, city, skills and the kind of college', async () => {
    const w = await world();
    const skill = await db.skill.create({ data: { name: 'Demo SQL' } });
    const first = await db.application.findUniqueOrThrow({ where: { id: w.apps[0]!.id } });
    await db.candidate.update({ where: { id: first.candidateId }, data: { city: 'Pune', skills: { create: { skillId: skill.id } } } });

    const res = await w.call('GET', `/company/applications?jobId=${w.job.id}`);
    expect(res.status).toBe(200);
    const row = res.body.applications.find((a: { id: string }) => a.id === first.id);
    expect(row).toMatchObject({ graduationYear: 2026, city: 'Pune', skills: ['Demo SQL'], universityUnit: false });
  });

  it('shortlists the ones it fits and names the one it does not', async () => {
    const w = await world();
    const res = await w.call('POST', '/company/applications/bulk', { jobId: w.job.id, ids: w.apps.map((a) => a.id), action: 'shortlist' });
    expect(res.status).toBe(200);
    expect(res.body.done).toBe(2);
    expect(res.body.skipped).toHaveLength(1);
    expect(res.body.skipped[0].reason).toMatch(/past shortlisting/);

    const after = await db.application.findMany({ where: { jobId: w.job.id }, orderBy: { appliedAt: 'asc' } });
    expect(after.map((a) => a.status).sort()).toEqual([S.OFFERED, S.SHORTLISTED, S.SHORTLISTED].sort());
  });

  it('turns down many with one note for the team', async () => {
    const w = await world();
    const ids = [w.apps[0]!.id, w.apps[1]!.id];
    const res = await w.call('POST', '/company/applications/bulk', { jobId: w.job.id, ids, action: 'reject', note: 'Below the cut-off' });
    expect(res.status).toBe(200);
    expect(res.body.done).toBe(2);
    const moved = await db.application.findMany({ where: { id: { in: ids } } });
    expect(moved.every((a) => a.status === S.REJECTED)).toBe(true);
  });

  it('never touches another company’s applicants', async () => {
    const w = await world();
    const other = await makeCompany();
    const stranger = await makeRecruiter(other.id);
    const theirs = appFor(stranger.id, other.id);

    const res = await theirs('POST', '/company/applications/bulk', { jobId: w.job.id, ids: [w.apps[0]!.id], action: 'reject' });
    expect(res.status).toBe(404);
    expect((await db.application.findUniqueOrThrow({ where: { id: w.apps[0]!.id } })).status).toBe(S.APPLIED);

    const sheet = await theirs('GET', `/company/applications/export.xlsx?jobId=${w.job.id}`);
    expect(sheet.status).toBe(404);
  });

  it('downloads only the chosen applicants as a spreadsheet', async () => {
    const w = await world();
    const res = await w.call('GET', `/company/applications/export.xlsx?jobId=${w.job.id}&ids=${w.apps[0]!.id},${w.apps[1]!.id}`);
    expect(res.status).toBe(200);
    expect(res.type).toMatch(/spreadsheetml/);
    expect(res.disposition).toMatch(/attachment; filename="Applicants - /);

    const ExcelJS = (await import('exceljs')).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    const sheet = wb.getWorksheet('Applicants')!;
    expect(sheet.rowCount).toBe(3); // header + the two chosen
    expect(sheet.getRow(1).getCell(1).value).toBe('Name');
  });

  it('invites many to interview on the job’s own rounds, shortlisting them too', async () => {
    const w = await world();
    const ids = [w.apps[0]!.id, w.apps[1]!.id];
    const res = await w.call('POST', '/company/applications/bulk', { jobId: w.job.id, ids, action: 'interview', message: 'See you soon' });
    expect(res.status).toBe(200);
    expect(res.body.skipped).toEqual([]);
    expect(res.body.done).toBe(2);
    expect(await db.interviewInvite.count({ where: { companyId: w.company.id } })).toBe(2);
    const moved = await db.application.findMany({ where: { id: { in: ids } } });
    expect(moved.every((a) => a.status === S.SHORTLISTED)).toBe(true);

    // A second go finds them already invited, and says so rather than inviting twice.
    const again = await w.call('POST', '/company/applications/bulk', { jobId: w.job.id, ids, action: 'interview' });
    expect(again.body.done).toBe(0);
    expect(again.body.skipped).toHaveLength(2);
    expect(await db.interviewInvite.count({ where: { companyId: w.company.id } })).toBe(2);
  });
});
