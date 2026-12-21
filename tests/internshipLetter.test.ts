import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { InternshipStatus, Role } from '@prisma/client';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeStudent, makeTenant, systemRole } from './factories.js';
import { internshipRouter } from '../src/modules/internships/internship.routes.js';
import { proofRouter } from '../src/modules/proof/proof.routes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/** Completion letters: issued once by the college, downloaded by it and its student only, checked by anyone. */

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
  app.use('/internships', internshipRouter);
  app.use('/proof', proofRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    const type = res.headers.get('content-type') ?? '';
    const raw = Buffer.from(await res.arrayBuffer());
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, type, raw, body: (type.includes('json') ? JSON.parse(raw.toString()) : null) as any };
  };
}

describe('internship completion letters', () => {
  it('issues, downloads and checks a letter', async () => {
    const tenant = await makeTenant();
    await db.tenantModule.create({ data: { tenantId: tenant.id, moduleKey: 'compliance.internships', enabled: true } });
    const college = await makeCollege('Demo College', tenant.id);
    const batch = await makeBatch(college.id);
    const { user, candidate } = await makeStudent(batch.id, { collegeId: college.id });
    const other = await makeStudent(batch.id, { collegeId: college.id });
    const officerUser = await db.user.create({ data: { email: `tpo-${Math.random()}@demo-college.example`, fullName: 'Demo Officer', passwordHash: 'x', role: Role.CAMPUS } });
    await db.campusMember.create({ data: { userId: officerUser.id, collegeId: college.id, roleId: (await systemRole('campus.officer')).id } });
    const officer = appFor({ userId: officerUser.id, role: Role.CAMPUS, collegeId: college.id, tenantId: tenant.id });
    const student = appFor({ userId: user.id, role: Role.CANDIDATE, candidateId: candidate.id, tenantId: tenant.id });
    const stranger = appFor({ userId: other.user.id, role: Role.CANDIDATE, candidateId: other.candidate.id, tenantId: tenant.id });
    const anyone = appFor({});

    const i = await db.internship.create({
      data: { candidateId: candidate.id, collegeId: college.id, tenantId: tenant.id, organisation: 'Demo Labs', role: 'Data analyst intern', startDate: new Date('2026-06-01'), endDate: new Date('2026-07-31'), hoursPerWeek: 30, credits: 4, status: InternshipStatus.ONGOING },
    });

    // Not before it is complete.
    expect((await officer('POST', `/internships/college/${i.id}/letter`)).status).toBe(409);
    await db.internship.update({ where: { id: i.id }, data: { status: InternshipStatus.COMPLETED } });

    const issued = await officer('POST', `/internships/college/${i.id}/letter`);
    expect(issued.status).toBe(200);
    const code = issued.body.letter.code as string;
    expect(code).toMatch(/^LTR-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect(issued.body.internship.letter.code).toBe(code);
    // Asking again gives the same letter.
    expect((await officer('POST', `/internships/college/${i.id}/letter`)).body.letter.code).toBe(code);
    // The student hears about it.
    expect(await db.notification.count({ where: { userId: user.id, title: { contains: 'completion letter' } } })).toBe(1);

    // The PDF, for the college and the student; nobody else.
    const pdf = await officer('GET', `/internships/college/${i.id}/letter.pdf`);
    expect(pdf.type).toBe('application/pdf');
    expect(pdf.raw.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await student('GET', `/internships/mine/${i.id}/letter.pdf`)).raw.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await stranger('GET', `/internships/mine/${i.id}/letter.pdf`)).status).toBe(404);

    // Anyone can check it, and get its QR code.
    const check = await anyone('GET', `/proof/certificates/${code.toLowerCase()}`);
    expect(check.body.certificate).toMatchObject({ kind: 'internship-letter', code, organisation: 'Demo Labs', credits: 4, college: 'Demo College', unchanged: true });
    const qr = await anyone('GET', `/proof/certificates/${code}/qr.svg`);
    expect(qr.type).toContain('image/svg+xml');
    expect(qr.raw.toString()).toMatch(/^<svg/);
    expect((await anyone('GET', '/proof/certificates/LTR-AAAA-AAAA/qr.svg')).status).toBe(404);

    // Changed after issue: the check page says so.
    await db.internship.update({ where: { id: i.id }, data: { credits: 2 } });
    expect((await anyone('GET', `/proof/certificates/${code}`)).body.certificate).toMatchObject({ credits: 2, unchanged: false });
  });
});
