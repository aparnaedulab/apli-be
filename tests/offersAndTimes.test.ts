import { describe, expect, it } from 'vitest';
import { db } from './setup.js';
import { makeApplication, makeBatch, makeCollege, makeCompany, makeDrive, makeJob, makeRecruiter, makeStudent } from './factories.js';
import { FULL_ACCESS } from '../src/modules/company/memberAccess.js';
import { extendOffers, offerSchema, respondToOffer, sendOffer, withdrawOffer } from '../src/modules/companyApp/offers.js';
import { listInvitesForStudent, recordRoundFeedback, respondToInvite, scheduleRound, sendInterviewInvite } from '../src/modules/companyApp/interviewInvite.service.js';
import { hiringToday } from '../src/modules/companyApp/students.js';

/** Offers that answer an application, and interviews that use the job's own rounds and have a time. */

const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

async function setUp() {
  const college = await makeCollege();
  const batch = await makeBatch(college.id);
  const drive = await makeDrive(college.id, batch.id);
  const { candidate, user } = await makeStudent(batch.id, { collegeId: college.id });
  const company = await makeCompany('Demo Hiring Co');
  const recruiter = await makeRecruiter(company.id);
  const job = await makeJob(company.id, recruiter.id);
  await db.round.deleteMany({ where: { jobId: job.id } });
  await db.round.createMany({
    data: [
      { jobId: job.id, order: 1, name: 'First conversation', type: 'LIVE_INTERVIEW', isOnline: true, meetingLink: 'https://meet.example/usual' },
      { jobId: job.id, order: 2, name: 'Recorded answers', type: 'VIDEO_INTERVIEW', config: { answerTimeSec: 60, prepTimeSec: 15, questions: [{ text: 'Why this role?', type: 'motivation' }] } },
    ],
  });
  const application = await makeApplication(candidate.id, job.id, drive.id);
  const body = (over: Record<string, unknown> = {}) =>
    offerSchema.parse({
      candidateId: candidate.id,
      applicationId: application.id,
      kind: 'JOB',
      role: job.title,
      about: 'You will look after the weekly sales report and answer questions about it.',
      workMode: 'REMOTE',
      ctc: 600000,
      fixedCtc: 540000,
      startsOn: day(40),
      respondBy: day(7),
      noFee: true,
      ...over,
    });
  const statusNow = async () => (await db.application.findUniqueOrThrow({ where: { id: application.id } })).status;
  return { candidate, user, company, recruiter, job, application, body, statusNow };
}

describe('a job offer', () => {
  it('needs pay and a joining date, and no length', async () => {
    const { body } = await setUp();
    expect(body().months).toBeUndefined();
    expect(() => body({ ctc: null })).toThrow('Say what it pays');
    expect(() => body({ startsOn: null })).toThrow('joining date');
    expect(() => body({ fixedCtc: 700000 })).toThrow('fixed part');
    expect(() => body({ kind: 'INTERNSHIP' })).toThrow('how many months');
  });

  it('takes the application to offered, and the answer closes it, with one notice', async () => {
    const { candidate, user, company, recruiter, body, statusNow } = await setUp();
    const [offer] = await sendOffer(company.id, recruiter.id, body());
    expect(offer).toMatchObject({ kind: 'JOB', ctc: 600000, months: null, status: 'SENT' });
    expect(await statusNow()).toBe('OFFERED');
    const told = await db.notification.findMany({ where: { userId: user.id } });
    expect(told.map((n) => n.title)).toEqual([expect.stringContaining('offered you a job')]);

    await respondToOffer(candidate.id, offer!.id, { decision: 'accept' }, user.id);
    expect(await statusNow()).toBe('ACCEPTED');
  });

  it('puts the application back when the company takes the offer back, and can be made again', async () => {
    const { company, recruiter, body, statusNow } = await setUp();
    const [offer] = await sendOffer(company.id, recruiter.id, body());
    await withdrawOffer(company.id, offer!.id, recruiter.id);
    expect(await statusNow()).toBe('IN_ROUND');
    await sendOffer(company.id, recruiter.id, body());
    expect(await statusNow()).toBe('OFFERED');
  });

  it('refuses another company’s application, a closed one, and a stranger', async () => {
    const { candidate, company, recruiter, application, body } = await setUp();
    const other = await makeCompany('Demo Other Co');
    await expect(sendOffer(other.id, recruiter.id, body())).rejects.toThrow('not for one of your jobs');
    await expect(sendOffer(other.id, recruiter.id, body({ applicationId: null }))).rejects.toThrow('shown you their work or applied');
    await db.application.update({ where: { id: application.id }, data: { status: 'WITHDRAWN' } });
    await expect(sendOffer(company.id, recruiter.id, body())).rejects.toThrow('already closed');
    expect(await db.internshipOffer.count({ where: { candidateId: candidate.id } })).toBe(0);
  });
});

describe('more time to answer, for several offers at once', () => {
  it('moves a waiting offer later and tells the student; skips the rest and says why', async () => {
    const { candidate, user, company, recruiter, body } = await setUp();
    const [offer] = await sendOffer(company.id, recruiter.id, body());
    const later = new Date(day(14));
    const r = await extendOffers(company.id, [offer!.id], later);
    expect(r.done).toBe(1);
    expect((await db.internshipOffer.findUniqueOrThrow({ where: { id: offer!.id } })).respondBy.toISOString().slice(0, 10)).toBe(day(14));
    const told = await db.notification.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'asc' } });
    expect(told.at(-1)!.title).toMatch(/More time to answer/);

    // Not earlier, not past the joining date, not once answered.
    expect((await extendOffers(company.id, [offer!.id], new Date(day(10)))).skipped[0]!.reason).toMatch(/already has that long/);
    expect((await extendOffers(company.id, [offer!.id], new Date(day(60)))).skipped[0]!.reason).toMatch(/joining date/);
    await respondToOffer(candidate.id, offer!.id, { decision: 'decline' }, user.id);
    expect((await extendOffers(company.id, [offer!.id], new Date(day(20)))).skipped[0]!.reason).toMatch(/already answered/);
  });

  it('never reaches another company’s offers', async () => {
    const { company, recruiter, body } = await setUp();
    const [offer] = await sendOffer(company.id, recruiter.id, body());
    const other = await makeCompany('Demo Other Co');
    await expect(extendOffers(other.id, [offer!.id], new Date(day(14)))).rejects.toThrow('None of those offers are yours');
  });
});

describe("a job's own rounds", () => {
  it('are used for its applicants, and made into a plan only once', async () => {
    const { candidate, company, recruiter, job } = await setUp();
    const invite = await sendInterviewInvite(company.id, recruiter.id, { candidateId: candidate.id, jobId: job.id, role: job.title });
    expect(invite.process.rounds.map((r) => r.name)).toEqual(['First conversation', 'Recorded answers']);
    expect(invite.process.rounds[1]!.questions.map((q) => q.text)).toEqual(['Why this role?']);
    expect(invite.application).toMatchObject({ jobId: job.id });
    await expect(
      sendInterviewInvite(company.id, recruiter.id, { candidateId: candidate.id, jobId: job.id, role: job.title }),
    ).rejects.toThrow('already has an open invite');
    expect(await db.interviewProcess.count({ where: { jobId: job.id } })).toBe(1);

    const other = await makeCompany('Demo Other Co');
    await expect(
      sendInterviewInvite(other.id, recruiter.id, { candidateId: candidate.id, jobId: job.id, role: job.title }),
    ).rejects.toThrow('not one of yours');
  });
});

describe('the time of a round', () => {
  it('reaches the student, who sees the place only after accepting', async () => {
    const { candidate, user, company, recruiter, job } = await setUp();
    const invite = await sendInterviewInvite(company.id, recruiter.id, { candidateId: candidate.id, jobId: job.id, role: job.title });
    const startsAt = new Date(Date.now() + 3 * 86_400_000);
    const set = { roundOrder: 1, startsAt, isOnline: true, place: 'https://meet.example/one' };
    await scheduleRound(company.id, invite.id, set);
    const before = (await listInvitesForStudent(candidate.id))[0]!.process.rounds[0]!.slot;
    expect(before).toMatchObject({ startsAt, place: null });
    await respondToInvite(candidate.id, invite.id, 'ACCEPTED');
    expect((await listInvitesForStudent(candidate.id))[0]!.process.rounds[0]!.slot).toMatchObject({ place: 'https://meet.example/one' });
    expect(await db.notification.count({ where: { userId: user.id, type: 'interview.scheduled' } })).toBe(1);

    await expect(scheduleRound(company.id, invite.id, { ...set, startsAt: new Date(Date.now() - 1000) })).rejects.toThrow('not passed');
    const other = await makeCompany('Demo Other Co');
    await expect(scheduleRound(other.id, invite.id, set)).rejects.toThrow('another company');
  });

  it('decides what today asks for: a time, then nothing, then a verdict', async () => {
    const { candidate, company, recruiter, job } = await setUp();
    const invite = await sendInterviewInvite(company.id, recruiter.id, { candidateId: candidate.id, jobId: job.id, role: job.title });
    await respondToInvite(candidate.id, invite.id, 'ACCEPTED');
    let t = await hiringToday(company.id, FULL_ACCESS);
    expect([t.toSchedule.length, t.verdicts.length]).toEqual([1, 0]);

    await scheduleRound(company.id, invite.id, { roundOrder: 1, startsAt: new Date(Date.now() + 5 * 86_400_000), isOnline: true });
    t = await hiringToday(company.id, FULL_ACCESS);
    expect([t.toSchedule.length, t.verdicts.length, t.interviewsToday.length]).toEqual([0, 0, 0]);

    await db.interviewSlot.updateMany({ where: { inviteId: invite.id }, data: { startsAt: new Date(Date.now() - 60_000) } });
    t = await hiringToday(company.id, FULL_ACCESS);
    expect(t.verdicts).toHaveLength(1);

    await recordRoundFeedback(company.id, invite.id, { roundOrder: 1, outcome: 'PASSED' });
    await expect(
      scheduleRound(company.id, invite.id, { roundOrder: 1, startsAt: new Date(Date.now() + 86_400_000), isOnline: true }),
    ).rejects.toThrow('already done');
  });
});
