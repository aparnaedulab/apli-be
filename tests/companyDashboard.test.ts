import { describe, expect, it } from 'vitest';
import { db } from './setup.js';
import { makeApplication, makeBatch, makeCollege, makeCompany, makeDrive, makeJob, makeRecruiter, makeStudent } from './factories.js';
import { dashboard } from '../src/modules/companyApp/dashboard.js';
import { FULL_ACCESS, NO_ACCESS, refusal } from '../src/modules/company/memberAccess.js';

/** The overview's pictures: weeks of activity, where applicants stand, and the week ahead. */

const DAY = 86_400_000;

async function setUp() {
  const college = await makeCollege();
  const batch = await makeBatch(college.id);
  const drive = await makeDrive(college.id, batch.id);
  const company = await makeCompany('Demo Hiring Co');
  const recruiter = await makeRecruiter(company.id);
  const job = await makeJob(company.id, recruiter.id);
  const applyAs = async (status: string, daysAgo: number) => {
    const { candidate } = await makeStudent(batch.id, { collegeId: college.id });
    const a = await makeApplication(candidate.id, job.id, drive.id);
    await db.application.update({ where: { id: a.id }, data: { status: status as never, appliedAt: new Date(Date.now() - daysAgo * DAY) } });
  };
  return { company, job, applyAs };
}

describe('the company overview', () => {
  it('counts each week, sorts every applicant into one stage, and lists what falls due', async () => {
    const { company, job, applyAs } = await setUp();
    await applyAs('APPLIED', 1);
    await applyAs('SHORTLISTED', 2);
    await applyAs('IN_ROUND', 10);
    await applyAs('HIRED', 20);
    await applyAs('REJECTED', 100);
    await db.job.update({ where: { id: job.id }, data: { status: 'PUBLISHED', deadline: new Date(Date.now() + 2 * DAY) } });

    const d = await dashboard(company.id, FULL_ACCESS);
    expect(d.weeks).toHaveLength(8);
    expect(d.weeks.map((w) => w.applied)).toEqual([0, 0, 0, 0, 0, 1, 1, 2]);
    expect(d.stages).toEqual({ fresh: 1, shortlisted: 1, interviewing: 1, offered: 0, joined: 1, out: 1 });
    expect(d.applicants).toBe(5);
    expect(d.comingUp).toMatchObject([{ kind: 'deadline', title: job.title, line: '5 applied so far' }]);
  });

  it('leaves out what this person cannot open, and opens for anyone on the team', async () => {
    const { company, applyAs } = await setUp();
    await applyAs('APPLIED', 1);
    const d = await dashboard(company.id, { ...NO_ACCESS, simulations: 'view' });
    expect(d.stages).toBeNull();
    expect(d.applicants).toBe(0);
    expect(d.weeks.every((w) => w.applied === 0)).toBe(true);
    expect(refusal(NO_ACCESS, 'GET', '/company-app/dashboard')).toBeNull();
  });
});
