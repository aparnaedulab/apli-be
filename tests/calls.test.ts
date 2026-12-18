import { createHmac } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db } from './setup.js';
import { env } from '../src/config/env.js';
import { makeBatch, makeCollege, makeCompany, makeRecruiter, makeStudent, makeTenant } from './factories.js';
import {
  attendance,
  beat,
  callState,
  discussionAttendance,
  discussionCallState,
  discussionRoomName,
  joinCall,
  joinDiscussionCall,
  roomName,
  type CallSide,
} from '../src/modules/companyApp/call.service.js';

/**
 * Live video in interviews: one unguessable room per round, a signed pass
 * only while the call is open, and attendance kept by Apli.ai.
 */

const saved = { ...env };
beforeEach(() => Object.assign(env, { JITSI_DOMAIN: 'meet.example.test', JITSI_APP_ID: 'apli', JITSI_SECRET: 'a-test-secret-of-enough-length' }));
afterEach(() => Object.assign(env, { JITSI_DOMAIN: saved.JITSI_DOMAIN, JITSI_APP_ID: saved.JITSI_APP_ID, JITSI_SECRET: saved.JITSI_SECRET }));

async function world(startsInMin: number, type = 'LIVE_INTERVIEW') {
  const company = await makeCompany();
  const recruiter = await makeRecruiter(company.id);
  const tenant = await makeTenant();
  const college = await makeCollege('Demo College', tenant.id);
  const batch = await makeBatch(college.id);
  const { user, candidate } = await makeStudent(batch.id, { collegeId: college.id });
  const process = await db.interviewProcess.create({
    data: { companyId: company.id, createdById: recruiter.id, title: 'Developer', rounds: { create: [{ order: 1, name: 'Technical', type, durationMin: 45 }] } },
  });
  const invite = await db.interviewInvite.create({
    data: { companyId: company.id, candidateId: candidate.id, processId: process.id, sentById: recruiter.id, role: 'Developer', status: 'ACCEPTED' },
  });
  await db.interviewSlot.create({ data: { inviteId: invite.id, roundOrder: 1, startsAt: new Date(Date.now() + startsInMin * 60_000), isOnline: true, place: 'https://meet.example.com/backup' } });
  const co: CallSide = { kind: 'COMPANY', companyId: company.id, userId: recruiter.id };
  const me: CallSide = { kind: 'STUDENT', candidateId: candidate.id, userId: user.id };
  return { company, invite, co, me, user };
}

const claims = (pass: string) => JSON.parse(Buffer.from(pass.split('.')[1]!, 'base64url').toString());

describe('interview calls', () => {
  it('opens earlier for the interviewer than the student, and signs a pass for that room only', async () => {
    const { invite, co, me } = await world(20);
    expect(await callState(co, invite.id)).toMatchObject({ open: true, fallback: 'https://meet.example.com/backup' });
    expect(await callState(me, invite.id)).toMatchObject({ open: false, reason: 'Not open yet.' });
    await expect(joinCall(me, invite.id)).rejects.toThrow(/Not open/);

    const j = await joinCall(co, invite.id);
    expect(j.room).toBe(roomName(invite.id, 1));
    expect(j.room).toMatch(/^apli-[0-9a-f]{24}$/);
    const c = claims(j.pass!);
    expect(c).toMatchObject({ aud: 'jitsi', iss: 'apli', sub: '*', room: j.room, moderator: true });
    const [h, b, sig] = j.pass!.split('.');
    expect(createHmac('sha256', env.JITSI_SECRET!).update(`${h}.${b}`).digest('base64url')).toBe(sig);
  });

  it('lets the student in as a guest at the time, and keeps attendance', async () => {
    const { company, invite, me, co } = await world(5);
    const j = await joinCall(me, invite.id);
    expect(claims(j.pass!).moderator).toBe(false);
    expect((await beat(me.userId, j.visitId, false)).ok).toBe(true);
    expect((await beat(co.userId, j.visitId, true)).ok).toBe(false); // not their visit
    await beat(me.userId, j.visitId, true);
    const again = await joinCall(me, invite.id);
    const rows = await attendance(company.id, invite.id);
    expect(rows.map((r) => [r.side, r.inNow])).toEqual([['STUDENT', false], ['STUDENT', true]]);
    expect(again.visitId).not.toBe(j.visitId);
  });

  it('has no call when video is off, the round is not live, or the time has passed', async () => {
    const past = await world(-6 * 60);
    expect(await callState(past.co, past.invite.id)).toMatchObject({ open: false, reason: 'This call has closed.' });
    const recorded = await world(0, 'VIDEO_INTERVIEW');
    expect((await callState(recorded.co, recorded.invite.id)).open).toBe(false);
    const off = await world(0);
    env.JITSI_DOMAIN = undefined;
    expect(await callState(off.co, off.invite.id)).toMatchObject({ open: false, reason: expect.stringMatching(/not set up/) });
  });

  it('keeps each call to its own company and student', async () => {
    const a = await world(0);
    const b = await world(0);
    await expect(joinCall(b.co, a.invite.id)).rejects.toThrow(/No such/);
    await expect(joinCall(b.me, a.invite.id)).rejects.toThrow(/No such/);
    await expect(attendance(b.company.id, a.invite.id)).rejects.toThrow(/No such/);
  });

  it('puts a group discussion in one room: the panel by the sitting, each student by their invite', async () => {
    const a = await world(5, 'GROUP_DISCUSSION');
    const b = await (async () => {
      const tenant = await makeTenant();
      const college = await makeCollege('Second College', tenant.id);
      const batch = await makeBatch(college.id);
      const { user, candidate } = await makeStudent(batch.id, { collegeId: college.id });
      const invite = await db.interviewInvite.create({
        data: { companyId: a.company.id, candidateId: candidate.id, processId: a.invite.processId, sentById: a.invite.sentById, role: 'Developer', status: 'ACCEPTED' },
      });
      return { invite, me: { kind: 'STUDENT', candidateId: candidate.id, userId: user.id } as CallSide };
    })();
    // No sitting yet: the student has no call.
    expect(await callState(a.me, a.invite.id)).toMatchObject({ open: false, available: false });

    const gd = await db.groupDiscussion.create({
      data: {
        companyId: a.company.id,
        processId: a.invite.processId,
        roundOrder: 1,
        topic: 'A topic',
        startsAt: new Date(Date.now() + 5 * 60_000),
        isOnline: true,
        place: 'https://meet.example.com/gd',
        createdById: a.invite.sentById,
        seats: { create: [{ inviteId: a.invite.id }, { inviteId: b.invite.id }] },
      },
    });
    const room = discussionRoomName(gd.id);
    const co = a.co as Extract<CallSide, { kind: 'COMPANY' }>;
    expect(await discussionCallState(co, gd.id)).toMatchObject({ open: true, student: '2 students', fallback: 'https://meet.example.com/gd' });
    const panel = await joinDiscussionCall(co, gd.id);
    const s1 = await joinCall(a.me, a.invite.id);
    expect([panel.room, s1.room]).toEqual([room, room]);
    expect(s1.state.discussionId).toBe(gd.id);
    expect(claims(s1.pass!)).toMatchObject({ room, moderator: false });

    const att = await discussionAttendance(a.company.id, gd.id);
    expect(att.visits).toHaveLength(2);
    expect(att.absent).toHaveLength(1);

    // Results given: the sitting's call is over.
    await db.groupDiscussion.update({ where: { id: gd.id }, data: { decidedAt: new Date() } });
    expect(await discussionCallState(co, gd.id)).toMatchObject({ open: false, reason: expect.stringMatching(/over/) });
    await expect(discussionCallState(b.me as never, gd.id)).rejects.toThrow();
  });
});
