import { describe, expect, it } from 'vitest';
import { db } from './setup.js';
import { makeApplication, makeBatch, makeCollege, makeCompany, makeDrive, makeJob, makeRecruiter, makeStudent } from './factories.js';
import { checkSimulation, createSimulation, submitSimulation } from '../src/modules/companyApp/companyApp.service.js';
import { companyStudent, hiringToday, workByStudent } from '../src/modules/companyApp/students.js';
import { sendInterviewInvite } from '../src/modules/companyApp/interviewInvite.service.js';
import { FULL_ACCESS, NO_ACCESS, refusal } from '../src/modules/company/memberAccess.js';
import { explainWork, review, startSimulation, submitTask } from '../src/modules/studentApp/studentApp.service.js';

/** One student's page at a company, and what is waiting for the company today. */

async function setUp() {
  const college = await makeCollege();
  const batch = await makeBatch(college.id);
  const drive = await makeDrive(college.id, batch.id);
  const { candidate } = await makeStudent(batch.id, { collegeId: college.id });
  const company = await makeCompany('Demo Hiring Co');
  const recruiter = await makeRecruiter(company.id);
  const job = await makeJob(company.id, recruiter.id);
  const sim = await createSimulation(company.id, recruiter.id, {
    title: 'Sample pricing check',
    summary: 'Work out whether a small shop should raise its prices, using a month of sample sales.',
    field: 'Finance',
    level: 'BEGINNER',
    hours: 3,
    skills: ['Pricing'],
    tasks: [{ title: 'Read the sales', brief: 'Find the ten best-selling items and their margins.', minutes: 45 }],
  });
  await submitSimulation(company.id, sim.id);
  await checkSimulation(sim.id, { decision: 'approve' });
  const apply = () => makeApplication(candidate.id, job.id, drive.id);
  const handIn = async () => {
    const started = await startSimulation(candidate.id, sim.slug);
    for (const t of started.tasks) await submitTask(candidate.id, sim.slug, t.id, { answer: 'Ten items, ranked.' });
    await explainWork(candidate.id, sim.slug, {
      how: 'I read the sales first, then worked out each margin before picking an item.',
      change: 'I would compare prices with the shop next door.',
    });
    return started.run!.id;
  };
  return { candidate, company, recruiter, job, sim, apply, handIn };
}

describe("one student's page", () => {
  it('opens only for a company they came to, and names nothing they have not shown', async () => {
    const { candidate, company, sim, apply } = await setUp();
    await expect(companyStudent(company.id, candidate.id, FULL_ACCESS)).rejects.toThrow('No such student');

    // Part way through a simulation is still theirs to keep quiet about, even once they apply.
    await startSimulation(candidate.id, sim.slug);
    await expect(companyStudent(company.id, candidate.id, FULL_ACCESS)).rejects.toThrow('No such student');
    await apply();
    const s = await companyStudent(company.id, candidate.id, FULL_ACCESS);
    expect(s.applications).toHaveLength(1);
    expect(s.work).toEqual([]);
    expect(await workByStudent(company.id)).toEqual([]);

    const other = await makeCompany('Demo Other Co');
    await expect(companyStudent(other.id, candidate.id, FULL_ACCESS)).rejects.toThrow('No such student');
  });

  it('shows what they handed in, and stops while they change it', async () => {
    const { candidate, company, recruiter, handIn } = await setUp();
    const runId = await handIn();
    expect(await workByStudent(company.id)).toMatchObject([{ runId, candidateId: candidate.id, status: 'IN_REVIEW', company: null }]);

    const before = await companyStudent(company.id, candidate.id, FULL_ACCESS);
    expect(before.work[0]!.item!.tasks[0]).toMatchObject({ answer: 'Ten items, ranked.' });
    // Marks come with an application or shared work, not with a hand-in.
    expect(before.student.cgpa).toBeNull();

    await review(recruiter.id, runId, { decision: 'changes', note: 'Show the margins.' });
    const after = await companyStudent(company.id, candidate.id, FULL_ACCESS);
    expect(after.work[0]).toMatchObject({ status: 'NEEDS_WORK', item: null, reviewNote: 'Show the margins.' });
  });

  it('leaves out the parts a person cannot open', async () => {
    const { candidate, company, apply, handIn } = await setUp();
    await apply();
    await handIn();
    const jobsOnly = await companyStudent(company.id, candidate.id, { ...NO_ACCESS, jobs: 'view' });
    expect(jobsOnly.applications).toHaveLength(1);
    expect(jobsOnly.work).toEqual([]);
    // No offers or interviews, so to somebody with only those there is nobody here.
    await expect(companyStudent(company.id, candidate.id, { ...NO_ACCESS, offers: 'full' })).rejects.toThrow('No such student');

    expect(refusal({ ...NO_ACCESS, jobs: 'view' }, 'GET', '/company-app/students/c1')).toBeNull();
    expect(refusal({ ...NO_ACCESS, jobs: 'view' }, 'GET', '/company-app/students')).toMatch(/do not have access/);
    expect(refusal({ ...NO_ACCESS, page: 'full' }, 'GET', '/company-app/students/c1')).toMatch(/do not have access/);
  });
});

describe('what needs doing today', () => {
  it('moves from a new applicant, to a verdict, to a decision, and then is done', async () => {
    const { candidate, company, recruiter, job, apply } = await setUp();
    const today = () => hiringToday(company.id, FULL_ACCESS);
    expect(await today()).toMatchObject({ applicants: [], verdicts: [], cleared: [], interviewing: 0 });

    const application = await apply();
    expect((await today()).applicants).toEqual([{ jobId: job.id, title: job.title, count: 1 }]);
    expect((await hiringToday(company.id, { ...NO_ACCESS, interviews: 'full' })).applicants).toEqual([]);

    const process = await db.interviewProcess.create({
      data: {
        companyId: company.id,
        createdById: recruiter.id,
        title: job.title,
        rounds: { create: [{ order: 1, name: 'Recorded answers', type: 'VIDEO_INTERVIEW', questions: { create: [{ order: 1, text: 'Why this role?' }] } }] },
      },
      include: { rounds: { include: { questions: true } } },
    });
    const invite = await sendInterviewInvite(company.id, recruiter.id, { candidateId: candidate.id, processId: process.id, role: job.title });
    expect(await today()).toMatchObject({ applicants: [], verdicts: [], invited: 1 });

    // Accepted, but the recording is still the student's to do.
    await db.interviewInvite.update({ where: { id: invite.id }, data: { status: 'ACCEPTED' } });
    expect(await today()).toMatchObject({ verdicts: [], interviewing: 1 });
    await db.interviewVideoAnswer.create({
      data: { inviteId: invite.id, questionId: process.rounds[0]!.questions[0]!.id, fileUrl: '/uploads/demo.webm' },
    });
    expect((await today()).verdicts).toMatchObject([{ inviteId: invite.id, round: 'Round 1 of 1: Recorded answers' }]);

    await db.interviewInvite.update({ where: { id: invite.id }, data: { status: 'OFFERED' } });
    expect(await today()).toMatchObject({ verdicts: [], cleared: [{ inviteId: invite.id, role: job.title }] });
    await db.application.update({ where: { id: application.id }, data: { status: 'OFFERED' } });
    expect((await today()).cleared).toEqual([]);
  });
});
