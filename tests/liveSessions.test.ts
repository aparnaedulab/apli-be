import { afterEach, describe, expect, it } from 'vitest';
import { ApplicationStatus as S } from '@prisma/client';
import { db } from './setup.js';
import { env } from '../src/config/env.js';
import { makeApplication, makeBatch, makeCollege, makeCompany, makeDrive, makeJob, makeRecruiter, makeStudent, makeTenant } from './factories.js';
import {
  cancelSession,
  createSession,
  giveUpSeat,
  hostJoin,
  listForHost,
  listForStudent,
  studentJoin,
  takeSeat,
} from '../src/modules/liveSessions/liveSession.service.js';

/** Live sessions: who sees which, seats, cancelling, and what a host learns. */

const soon = (min: number) => new Date(Date.now() + min * 60_000);
const base = { about: 'An hour on what the first year at work is like.', durationMin: 60 };

async function world() {
  const tenant = await makeTenant();
  const other = await makeTenant();
  const college = await makeCollege('College A', tenant.id);
  const sister = await makeCollege('College B', tenant.id);
  const far = await makeCollege('College C', other.id);
  const batch = await makeBatch(college.id);
  const drive = await makeDrive(college.id, batch.id);
  const me = await makeStudent(batch.id, { collegeId: college.id });
  const sisterStudent = await makeStudent((await makeBatch(sister.id)).id, { collegeId: sister.id });
  const farStudent = await makeStudent((await makeBatch(far.id)).id, { collegeId: far.id });
  const company = await makeCompany();
  const rec = await makeRecruiter(company.id);
  const job = await makeJob(company.id, rec.id, { rounds: 1 });
  return { tenant, college, sister, drive, me, sisterStudent, farStudent, company, rec, job };
}

describe('live sessions', () => {
  const saved = env.JITSI_DOMAIN;
  afterEach(() => {
    env.JITSI_DOMAIN = saved;
  });

  it('reach the right students for each host', async () => {
    const w = await world();
    await createSession({ kind: 'COLLEGE', collegeId: w.college.id, tenantId: w.tenant.id }, w.rec.id, { ...base, title: 'College A resume clinic', startsAt: soon(60) });
    await createSession({ kind: 'UNIVERSITY', tenantId: w.tenant.id }, w.rec.id, { ...base, title: 'University careers fair talk', startsAt: soon(60) });
    await createSession({ kind: 'COMPANY', companyId: w.company.id }, w.rec.id, { ...base, title: 'Open talk for everyone', startsAt: soon(60) });
    await createSession({ kind: 'COMPANY', companyId: w.company.id }, w.rec.id, { ...base, title: 'Applicants Q&A only', startsAt: soon(60), onlyApplicants: true });

    const titles = async (id: string) => (await listForStudent(id)).map((s) => s.title).sort();
    expect(await titles(w.me.candidate.id)).toEqual(['College A resume clinic', 'Open talk for everyone', 'University careers fair talk']);
    expect(await titles(w.sisterStudent.candidate.id)).toEqual(['Open talk for everyone', 'University careers fair talk']);
    expect(await titles(w.farStudent.candidate.id)).toEqual(['Open talk for everyone']);

    await makeApplication(w.me.candidate.id, w.job.id, w.drive.id, S.APPLIED);
    expect(await titles(w.me.candidate.id)).toContain('Applicants Q&A only');
  });

  it('keeps to the seat limit, and a cancelled session tells the seat holders', async () => {
    const w = await world();
    const host = { kind: 'UNIVERSITY' as const, tenantId: w.tenant.id };
    const s = await createSession(host, w.rec.id, { ...base, title: 'Small workshop', startsAt: soon(60), seats: 1 });
    await takeSeat(w.me.candidate.id, s.id);
    await takeSeat(w.me.candidate.id, s.id); // twice is still one seat
    await expect(takeSeat(w.sisterStudent.candidate.id, s.id)).rejects.toThrow(/Every seat/);
    await expect(takeSeat(w.farStudent.candidate.id, s.id)).rejects.toThrow(/No such session/);

    const [mine] = await listForStudent(w.me.candidate.id);
    expect(mine).toMatchObject({ mine: true, seatsLeft: 0, host: w.tenant.name });

    await giveUpSeat(w.me.candidate.id, s.id);
    await takeSeat(w.sisterStudent.candidate.id, s.id);
    await cancelSession(host, s.id);
    const told = await db.notification.findMany({ where: { userId: w.sisterStudent.user.id, type: 'live_session_cancelled' } });
    expect(told).toHaveLength(1);
    expect((await listForStudent(w.sisterStudent.candidate.id))[0]!.cancelled).toBe(true);
    // Somebody who never had a seat does not see a cancelled session.
    expect(await listForStudent(w.me.candidate.id)).toHaveLength(0);
  });

  it('gives a host counts, never names, and opens the room only when it is time', async () => {
    const w = await world();
    const host = { kind: 'COMPANY' as const, companyId: w.company.id };
    const later = await createSession(host, w.rec.id, { ...base, title: 'Next week', startsAt: soon(7 * 24 * 60) });
    const now = await createSession(host, w.rec.id, { ...base, title: 'Starting now', startsAt: soon(5) });
    await takeSeat(w.me.candidate.id, now.id);

    env.JITSI_DOMAIN = 'meet.example.test';
    await expect(studentJoin(w.me.candidate.id, w.me.user.id, later.id)).rejects.toThrow(/Save a seat first/);
    const joined = await studentJoin(w.me.candidate.id, w.me.user.id, now.id);
    expect(joined.moderator).toBe(false);
    expect((await hostJoin(host, w.rec.id, now.id)).moderator).toBe(true);
    await expect(hostJoin(host, w.rec.id, later.id)).rejects.toThrow(/not open/);

    const list = await listForHost(host);
    const row = list.find((s) => s.id === now.id)!;
    expect(row).toMatchObject({ seatsTaken: 1, came: 1 });
    expect(JSON.stringify(list)).not.toContain(w.me.user.fullName);
    // Another company sees none of these.
    expect(await listForHost({ kind: 'COMPANY', companyId: (await makeCompany()).id })).toHaveLength(0);

    env.JITSI_DOMAIN = undefined;
    await expect(studentJoin(w.me.candidate.id, w.me.user.id, now.id)).rejects.toThrow(/not set up/);
  });
});
