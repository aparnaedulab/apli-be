import { describe, expect, it } from 'vitest';
import { db } from './setup.js';
import { makeApplication, makeBatch, makeCollege, makeCompany, makeDrive, makeJob, makeRecruiter, makeStudent } from './factories.js';
import { boardOf, copyJob, extendDeadline, noteOpened, pulseOf } from '../src/modules/jobs/jobBoard.js';

/** The company's list of jobs: counts by stage, colleges, a later date, and a copy. */

const days = (n: number) => new Date(Date.now() + n * 86_400_000);

async function setUp() {
  const college = await makeCollege();
  const batch = await makeBatch(college.id);
  const drive = await makeDrive(college.id, batch.id);
  const second = await makeDrive(college.id, batch.id);
  const company = await makeCompany('Demo Hiring Co');
  const recruiter = await makeRecruiter(company.id);
  const made = await makeJob(company.id, recruiter.id);
  await db.jobPosting.deleteMany({ where: { jobId: made.id } });
  const job = await db.job.update({ where: { id: made.id }, data: { status: 'PUBLISHED', deadline: days(10) } });
  return { college, batch, drive, second, company, recruiter, job };
}

describe('the list of jobs', () => {
  it('counts applicants by stage, and a college once however many drives have the job', async () => {
    const { college, batch, drive, second, job } = await setUp();
    for (const status of ['APPLIED', 'UNDER_REVIEW', 'SHORTLISTED', 'OFFERED', 'ACCEPTED', 'REJECTED'] as const) {
      const { candidate } = await makeStudent(batch.id, { collegeId: college.id });
      const a = await makeApplication(candidate.id, job.id, drive.id);
      await db.application.update({ where: { id: a.id }, data: { status } });
    }
    await db.jobPosting.deleteMany({ where: { jobId: job.id } });
    await db.jobPosting.createMany({
      data: [
        { jobId: job.id, placementId: drive.id, status: 'DECLINED' },
        { jobId: job.id, placementId: second.id, status: 'ACCEPTED' },
      ],
    });
    const b = (await boardOf([job])).get(job.id)!;
    expect(b.stages).toEqual({ fresh: 2, interviewing: 1, offered: 1, hired: 1 });
    expect(b.colleges).toEqual([{ name: expect.any(String), status: 'ACCEPTED' }]);
    expect(b.toFinish).toEqual([]);
  });
});

describe('keeping a job open longer', () => {
  it('moves the date later only, and only for a published job', async () => {
    const { job } = await setUp();
    await expect(extendDeadline(job, days(5))).rejects.toThrow('later date');
    await expect(extendDeadline(job, days(500))).rejects.toThrow('within a year');
    await expect(extendDeadline({ ...job, status: 'CLOSED' }, days(20))).rejects.toThrow('closed');
    expect((await extendDeadline(job, days(20))).deadline.getTime()).toBeGreaterThan(job.deadline.getTime());
  });
});

describe('copying a job', () => {
  it('makes a draft with its rounds, and none of its applicants, colleges or promises', async () => {
    const { college, batch, drive, recruiter, job } = await setUp();
    await db.round.deleteMany({ where: { jobId: job.id } });
    await db.round.create({ data: { jobId: job.id, order: 1, name: 'Talk', type: 'LIVE_INTERVIEW', scheduledAt: days(3) } });
    await db.jobCourse.deleteMany({ where: { jobId: job.id } });
    await db.jobCourse.create({ data: { jobId: job.id, course: 'B.Com' } });
    const { candidate } = await makeStudent(batch.id, { collegeId: college.id });
    await makeApplication(candidate.id, job.id, drive.id);
    const old = await db.job.update({
      where: { id: job.id },
      data: { noFeeDeclaredAt: new Date(), noFeeDeclaredById: recruiter.id, deadline: days(-2), ctcIncludes: ['FIXED'] },
    });

    const made = await copyJob(old, recruiter.id);
    const copy = await db.job.findUniqueOrThrow({
      where: { id: made.id },
      include: { rounds: true, courses: true, postings: true, applications: true },
    });
    expect(copy).toMatchObject({ title: job.title, status: 'DRAFT', publishedAt: null, noFeeDeclaredAt: null, postings: [], applications: [], ctcIncludes: ['FIXED'] });
    expect(copy.deadline.getTime()).toBeGreaterThan(Date.now());
    expect(copy.rounds).toMatchObject([{ name: 'Talk', scheduledAt: null }]);
    expect(copy.courses.map((c) => c.course)).toEqual(['B.Com']);
    expect(await db.round.count({ where: { jobId: job.id } })).toBe(1);
  });
});

describe('how a job is doing', () => {
  it('counts each student who opened it once, applicants included, and says what stands out', async () => {
    const { college, batch, drive, job } = await setUp();
    const people: string[] = [];
    for (let i = 0; i < 3; i += 1) people.push((await makeStudent(batch.id, { collegeId: college.id })).candidate.id);
    const sql = await db.skill.create({ data: { name: 'SQL' } });
    await db.jobSkill.create({ data: { jobId: job.id, skillId: sql.id, isRequired: true } });
    await db.candidateSkill.create({ data: { candidateId: people[2]!, skillId: sql.id } });

    // One only looked, twice. One applied before opens were kept. One did both.
    await noteOpened(job.id, people[0]!);
    await noteOpened(job.id, people[0]!);
    await noteOpened(job.id, people[2]!);
    await makeApplication(people[1]!, job.id, drive.id);
    await makeApplication(people[2]!, job.id, drive.id);

    const b = (await boardOf([job])).get(job.id)!;
    expect(b).toMatchObject({ opened: 3, openedThisWeek: 2 });
    expect(b.waitingSince).toBeInstanceOf(Date);

    const p = await pulseOf(job.id);
    expect(p).toMatchObject({ opened: 3, applied: 2, topCollege: { name: college.name, count: 2 }, scarceSkill: { name: 'SQL', count: 1 } });
    // Counts only: nobody who looked is named or identified.
    expect(JSON.stringify(p)).not.toContain(people[0]);
  });
});
