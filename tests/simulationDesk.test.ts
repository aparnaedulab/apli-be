import { describe, expect, it } from 'vitest';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeCompany, makeRecruiter, makeStudent } from './factories.js';
import { checkSimulation, createSimulation, listSimulations, submitSimulation } from '../src/modules/companyApp/companyApp.service.js';
import { noteSimulationOpened, workDesk } from '../src/modules/companyApp/simulationDesk.js';
import { simulationAnalytics } from '../src/modules/companyApp/analytics.js';
import { explainWork, review, startSimulation, submitTask } from '../src/modules/studentApp/studentApp.service.js';

/** How students take to a simulation, and the work the company reads. */

const SAME = 'I sorted the items by margin, then looked at the three that sold most and raised only those by five rupees each.';

async function setUp() {
  const college = await makeCollege();
  const batch = await makeBatch(college.id);
  const company = await makeCompany('Demo Hiring Co');
  const recruiter = await makeRecruiter(company.id);
  const made = await createSimulation(company.id, recruiter.id, {
    title: 'Sample pricing check',
    summary: 'Work out whether a small shop should raise its prices, using a month of sample sales.',
    field: 'Finance',
    level: 'BEGINNER',
    hours: 3,
    skills: ['Pricing'],
    tasks: [
      { title: 'Read the sales', brief: 'Find the ten best-selling items and their margins.', minutes: 45 },
      { title: 'Set the price', brief: 'Choose which prices to raise and by how much.', minutes: 45 },
    ],
  });
  await submitSimulation(company.id, made.id);
  await checkSimulation(made.id, { decision: 'approve' });
  const sim = await db.workSimulation.findUniqueOrThrow({ where: { id: made.id } });
  const student = async () => (await makeStudent(batch.id, { collegeId: college.id })).candidate.id;
  const handIn = async (id: string, answer: string) => {
    const { tasks } = await startSimulation(id, sim.slug);
    for (const t of tasks) await submitTask(id, sim.slug, t.id, { answer: t === tasks[0] ? answer : `Only for ${id}.` });
    await explainWork(id, sim.slug, { how: 'I read the margins first, then compared the items one by one.', change: 'I would ask the shop next door as well.' });
    return (await db.workSimulationRun.findFirstOrThrow({ where: { candidateId: id } })).id;
  };
  return { company, recruiter, sim, student, handIn };
}

describe('how students take to a simulation', () => {
  it('counts each student who opened it once, and says at which task the others stopped', async () => {
    const { company, sim, student } = await setUp();
    const [looked, working, quiet, left] = [await student(), await student(), await student(), await student()];
    await noteSimulationOpened(sim.slug, looked);
    await noteSimulationOpened(sim.slug, looked);
    await noteSimulationOpened(sim.slug, working);
    await startSimulation(working, sim.slug);
    for (const id of [quiet, left]) {
      const { tasks } = await startSimulation(id, sim.slug);
      await submitTask(id, sim.slug, tasks[0]!.id, { answer: 'The bread sells most.' });
    }
    await db.workSimulationRun.updateMany({ where: { candidateId: quiet }, data: { lastActiveAt: new Date(Date.now() - 20 * 86_400_000) } });
    await db.workSimulationRun.updateMany({ where: { candidateId: left }, data: { status: 'LEFT' } });

    const stoppedAt = { position: 2, title: 'Set the price', count: 2 };
    expect((await listSimulations(company.id))[0]).toMatchObject({
      opened: 4,
      openedThisWeek: 2,
      started: 3,
      students: { working: 1, toReview: 0, verified: 0, stopped: 2 },
      stoppedAt,
      waitingSince: null,
      rating: null,
    });
    expect((await simulationAnalytics(company.id, sim.id)).status).toMatchObject({ opened: 4, started: 3, stoppedAt });
  });
});

describe('the work a company reads', () => {
  it('notices the same words from two students, without saying whose they were', async () => {
    const { company, student, handIn } = await setUp();
    const [a, b, c] = [await student(), await student(), await student()];
    await handIn(a, SAME);
    await handIn(b, `  ${SAME.toUpperCase()} `);
    await handIn(c, 'Short and shared.');
    const desk = await workDesk(company.id);
    const of = (id: string) => desk.find((r) => r.student.id === id)!;
    expect(of(a).sameAsAnother).toEqual(['Read the sales']);
    expect(of(c).sameAsAnother).toEqual([]);
    expect(JSON.stringify(of(a))).not.toContain(b);
    expect(of(a)).toMatchObject({ status: 'IN_REVIEW', days: 0, usualDays: null, sawAnswers: 0 });
  });

  it('keeps what was asked for with the new version, and hides the old one meanwhile', async () => {
    const { company, recruiter, sim, student, handIn } = await setUp();
    const id = await student();
    const runId = await handIn(id, 'Bread, milk, eggs.');
    await review(recruiter.id, runId, { decision: 'changes', note: 'Show the margins.' });
    expect((await workDesk(company.id))[0]).toMatchObject({ status: 'NEEDS_WORK', reviewNote: 'Show the margins.', work: null });

    await explainWork(id, sim.slug, { how: 'I added the margin of each item beside its sales.', change: 'I would start with the margins next time.' });
    const again = (await workDesk(company.id))[0]!;
    expect(again).toMatchObject({ status: 'IN_REVIEW', reviewNote: 'Show the margins.' });
    expect(again.work!.tasks[0]!.answer).toBe('Bread, milk, eggs.');

    await review(recruiter.id, runId, { decision: 'approve' });
    expect((await workDesk(company.id))[0]).toMatchObject({ status: 'COMPLETED', certificateCode: expect.any(String) });
    const other = await makeCompany('Demo Other Co');
    expect(await workDesk(other.id)).toEqual([]);
  });
});
