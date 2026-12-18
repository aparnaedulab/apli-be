import { describe, expect, it } from 'vitest';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeCompany, makeRecruiter, makeStudent, makeTenant } from './factories.js';
import {
  cancelDiscussion,
  changeDiscussion,
  decideDiscussion,
  getDiscussion,
  planDiscussion,
  readyForDiscussion,
  saveMarks,
  scoreOf,
} from '../src/modules/companyApp/groupDiscussion.service.js';

/**
 * Group discussions: several students who reached the same round, one time
 * and place, marked side by side; each result lands on the student's own
 * invite as that round's feedback, and moves them on or ends it.
 */

const HOUR = 3_600_000;

async function world(n = 4) {
  const company = await makeCompany();
  const recruiter = await makeRecruiter(company.id);
  const tenant = await makeTenant();
  const college = await makeCollege('Demo College', tenant.id);
  const batch = await makeBatch(college.id);
  const process = await db.interviewProcess.create({
    data: {
      companyId: company.id,
      createdById: recruiter.id,
      title: 'Graduate Analyst',
      rounds: {
        create: [
          { order: 1, name: 'Group discussion', type: 'GROUP_DISCUSSION', isElimination: true },
          { order: 2, name: 'HR conversation', type: 'LIVE_INTERVIEW' },
        ],
      },
    },
  });
  const invites = [];
  for (let i = 0; i < n; i++) {
    const { candidate } = await makeStudent(batch.id, { collegeId: college.id });
    invites.push(
      await db.interviewInvite.create({
        data: { companyId: company.id, candidateId: candidate.id, processId: process.id, sentById: recruiter.id, role: 'Graduate Analyst', status: 'ACCEPTED' },
      }),
    );
  }
  const plan = (ids: string[], startsAt = new Date(Date.now() + 24 * HOUR)) =>
    planDiscussion(company.id, recruiter.id, {
      processId: process.id,
      roundOrder: 1,
      inviteIds: ids,
      topic: 'Should colleges grade on attendance?',
      startsAt,
      durationMin: 20,
      isOnline: true,
      place: 'https://meet.example.com/demo',
    });
  return { company, recruiter, process, invites, plan };
}

describe('group discussions', () => {
  it('plans a sitting: each student gets the time on their own invite', async () => {
    const { company, invites, plan } = await world();
    const before = await readyForDiscussion(company.id);
    expect(before[0]!.ready).toHaveLength(4);

    const gd = await plan(invites.slice(0, 3).map((i) => i.id));
    expect(gd.seats).toHaveLength(3);
    const slots = await db.interviewSlot.findMany({ where: { inviteId: { in: invites.map((i) => i.id) } } });
    expect(slots).toHaveLength(3);
    expect(slots[0]!.note).toContain('Group discussion with 3 students');
    // The topic stays with the company.
    expect(slots.every((s) => !(s.note ?? '').includes('attendance'))).toBe(true);

    // Only the one left out is still ready, and nobody can sit twice.
    expect((await readyForDiscussion(company.id))[0]!.ready.map((r) => r.inviteId)).toEqual([invites[3]!.id]);
    await expect(plan([invites[0]!.id, invites[3]!.id])).rejects.toThrow(/Not ready/);
    await expect(plan([invites[3]!.id])).rejects.toThrow(/at least 2/);
  });

  it('marks side by side, then results move each student on or end it', async () => {
    const { company, invites, plan } = await world(3);
    const gd = await plan(invites.map((i) => i.id));
    await saveMarks(company.id, gd.id, [
      { inviteId: invites[0]!.id, scores: { ideas: 5, clarity: 4, listening: 4, leading: 5, summing: 4 }, notes: 'Opened well' },
      { inviteId: invites[1]!.id, scores: { ideas: 2, clarity: 2 } },
    ]);
    const marked = await getDiscussion(company.id, gd.id);
    expect(marked.seats.find((s) => s.inviteId === invites[0]!.id)!.score).toBe(88);
    expect(marked.seats.find((s) => s.inviteId === invites[1]!.id)!.score).toBe(40);
    expect(scoreOf({})).toBeNull();

    // Not before it has happened.
    await expect(decideDiscussion(company.id, gd.id, [])).rejects.toThrow(/taken place/);
    await db.groupDiscussion.update({ where: { id: gd.id }, data: { startsAt: new Date(Date.now() - HOUR) } });
    // Every student still in the round needs a result.
    await expect(decideDiscussion(company.id, gd.id, [{ inviteId: invites[0]!.id, outcome: 'PASSED' }])).rejects.toThrow(/every student/);

    const r = await decideDiscussion(company.id, gd.id, [
      { inviteId: invites[0]!.id, outcome: 'PASSED' },
      { inviteId: invites[1]!.id, outcome: 'FAILED' },
      { inviteId: invites[2]!.id, outcome: 'PASSED' },
    ]);
    expect(r).toMatchObject({ passed: 2, notPassed: 1 });

    const after = await db.interviewInvite.findMany({ where: { id: { in: invites.map((i) => i.id) } }, include: { roundFeedbacks: true } });
    const of = (id: string) => after.find((a) => a.id === id)!;
    expect(of(invites[0]!.id)).toMatchObject({ status: 'ACCEPTED', currentRoundOrder: 2 });
    expect(Number(of(invites[0]!.id).roundFeedbacks[0]!.score)).toBe(88);
    expect(of(invites[0]!.id).roundFeedbacks[0]!.notes).toContain('Opened well');
    // An eliminating round: not passing ends it.
    expect(of(invites[1]!.id).status).toBe('REJECTED');

    // Closed after.
    await expect(saveMarks(company.id, gd.id, [])).rejects.toThrow(/final/);
    await expect(cancelDiscussion(company.id, gd.id)).rejects.toThrow(/stays/);
  });

  it('moves a sitting for everyone, or calls it off and frees them', async () => {
    const { company, invites, plan } = await world(2);
    const gd = await plan(invites.map((i) => i.id));
    const later = new Date(Date.now() + 48 * HOUR);
    await changeDiscussion(company.id, gd.id, { topic: gd.topic, startsAt: later, durationMin: 30, isOnline: false, place: 'Demo Tower, Pune, Room 4' });
    const slots = await db.interviewSlot.findMany({ where: { inviteId: { in: invites.map((i) => i.id) } } });
    expect(slots.every((s) => s.startsAt.getTime() === later.getTime() && !s.isOnline)).toBe(true);

    await cancelDiscussion(company.id, gd.id);
    expect(await db.interviewSlot.count({ where: { inviteId: { in: invites.map((i) => i.id) } } })).toBe(0);
    expect((await readyForDiscussion(company.id))[0]!.ready).toHaveLength(2);
  });

  it('keeps one company out of another company’s discussions', async () => {
    const { invites, plan } = await world(2);
    const gd = await plan(invites.map((i) => i.id));
    const other = await makeCompany();
    await expect(getDiscussion(other.id, gd.id)).rejects.toThrow(/No such/);
    await expect(saveMarks(other.id, gd.id, [])).rejects.toThrow(/No such/);
  });
});
