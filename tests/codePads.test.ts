import { describe, expect, it } from 'vitest';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeCompany, makeRecruiter, makeStudent, makeTenant } from './factories.js';
import {
  closePad,
  openPad,
  openPadsForStudent,
  padsOfInvite,
  readPad,
  setQuestion,
  writeCode,
  type Side,
} from '../src/modules/companyApp/codePad.service.js';

/**
 * The coding pad: opened by the interviewer on a live round, written by both
 * sides without either overwriting the other, and kept read-only once ended.
 */

async function world(type = 'LIVE_INTERVIEW') {
  const company = await makeCompany();
  const recruiter = await makeRecruiter(company.id);
  const tenant = await makeTenant();
  const college = await makeCollege('Demo College', tenant.id);
  const batch = await makeBatch(college.id);
  const { user, candidate } = await makeStudent(batch.id, { collegeId: college.id });
  const process = await db.interviewProcess.create({
    data: { companyId: company.id, createdById: recruiter.id, title: 'Developer', rounds: { create: [{ order: 1, name: 'Coding interview', type }] } },
  });
  const invite = await db.interviewInvite.create({
    data: { companyId: company.id, candidateId: candidate.id, processId: process.id, sentById: recruiter.id, role: 'Developer', status: 'ACCEPTED' },
  });
  const co: Side = { kind: 'company', companyId: company.id, userId: recruiter.id };
  const me: Side = { kind: 'student', candidateId: candidate.id, userId: user.id };
  return { company, recruiter, candidate, invite, co, me };
}

describe('coding pads', () => {
  it('opens once per round, only on a live round of an accepted interview', async () => {
    const { company, invite, candidate } = await world();
    const id = await openPad(company.id, invite.id);
    expect(await openPad(company.id, invite.id)).toBe(id);
    expect(await openPadsForStudent(candidate.id)).toEqual([{ id, inviteId: invite.id, roundOrder: 1 }]);
    expect(await padsOfInvite(company.id, invite.id)).toHaveLength(1);

    const recorded = await world('VIDEO_INTERVIEW');
    await expect(openPad(recorded.company.id, recorded.invite.id)).rejects.toThrow(/live round/);
    const pending = await world();
    await db.interviewInvite.update({ where: { id: pending.invite.id }, data: { status: 'PENDING' } });
    await expect(openPad(pending.company.id, pending.invite.id)).rejects.toThrow(/accepted/);
  });

  it('never lets one side overwrite the other', async () => {
    const { company, recruiter, invite, co, me } = await world();
    const id = await openPad(company.id, invite.id);
    const q = await setQuestion(company.id, recruiter.id, id, { question: 'Reverse a string.', starter: 'def reverse(s):\n    pass\n', language: 'python' });
    expect(q.code).toContain('def reverse');
    expect(q.version).toBe(1);

    // The student writes: they hold the pen.
    const a = await writeCode(me, id, { code: 'def reverse(s):\n    return s[::-1]\n', baseVersion: 1 });
    expect(a.saved).toBe(true);
    expect(a.pad).toMatchObject({ version: 2, pen: 'you' });
    expect(((await readPad(co, id)) as { pen: string }).pen).toBe('them');

    // The interviewer, writing on the same version meanwhile, is refused and sent the newer code.
    const b = await writeCode(co, id, { code: '# hint', baseVersion: 2 });
    expect(b.saved).toBe(false);
    expect(b.pad.code).toContain('s[::-1]');

    // Once the pen is free, a change against an older version is still refused.
    await db.codePad.update({ where: { id }, data: { penUntil: new Date(Date.now() - 1000) } });
    expect((await writeCode(co, id, { code: 'old', baseVersion: 1 })).saved).toBe(false);
    expect((await writeCode(co, id, { code: 'def reverse(s):\n    return s[::-1]  # good\n', baseVersion: 2, language: 'python' })).saved).toBe(true);

    // Nothing new: only the pen.
    expect(await readPad(me, id, 3)).toMatchObject({ unchanged: true, version: 3 });

    // Ended: read-only, kept.
    const closed = await closePad(company.id, recruiter.id, id);
    expect(closed.closedAt).toBeTruthy();
    await expect(writeCode(me, id, { code: 'x', baseVersion: closed.version })).rejects.toThrow(/ended/);
    expect(((await readPad(me, id)) as { code: string }).code).toContain('# good');
    expect(await openPadsForStudent((await db.interviewInvite.findUniqueOrThrow({ where: { id: invite.id } })).candidateId)).toEqual([]);
  });

  it('keeps each pad to its own company and student', async () => {
    const { company, invite } = await world();
    const id = await openPad(company.id, invite.id);
    const other = await world();
    await expect(readPad(other.co, id)).rejects.toThrow(/No such/);
    await expect(readPad(other.me, id)).rejects.toThrow(/No such/);
    await expect(openPad(other.company.id, invite.id)).rejects.toThrow(/No such/);
  });
});
