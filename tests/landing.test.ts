import { describe, expect, it } from 'vitest';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeCompany, makeRecruiter, makeStudent } from './factories.js';
import { checkSimulation, createSimulation, submitSimulation } from '../src/modules/companyApp/companyApp.service.js';
import { initials, landing } from '../src/modules/landing/landing.js';

/** The public home page: only what is live, and nothing that names a student. */

const TASKS = [
  { title: 'Read the sales', brief: 'Find the ten best-selling items and their margins.', minutes: 45 },
  { title: 'Set the price', brief: 'Choose which prices to raise and by how much.', minutes: 45 },
];

describe('the home page data', () => {
  it('shows live simulations, their companies, and only the reviews students chose to show, without names', async () => {
    const college = await makeCollege();
    const batch = await makeBatch(college.id);
    const company = await makeCompany('Demo Pricing Works');
    const rec = await makeRecruiter(company.id);
    const base = { summary: 'Work out whether a shop should raise its prices. Use a month of sample sales.', field: 'Finance', level: 'BEGINNER' as const, hours: 3, skills: ['Pricing', 'Excel'], tasks: TASKS };
    const live = await createSimulation(company.id, rec.id, { ...base, title: 'Demo pricing check' });
    await submitSimulation(company.id, live.id);
    await checkSimulation(live.id, { decision: 'approve' });
    await createSimulation(company.id, rec.id, { ...base, title: 'Demo draft only' });

    const review = async (stars: number, comment: string | null, onHomePage: boolean, name: string, homeStatus: 'APPROVED' | 'PENDING' = 'APPROVED') => {
      const s = await makeStudent(batch.id, { collegeId: college.id });
      await db.user.update({ where: { id: s.user.id }, data: { fullName: name } });
      await db.candidate.update({ where: { id: s.candidate.id }, data: { course: 'B.Tech', specialisation: 'Computer', graduationYear: 2027 } });
      const run = await db.workSimulationRun.create({ data: { simulationId: live.id, candidateId: s.candidate.id, status: 'COMPLETED', completedAt: new Date() } });
      await db.workSimulationReview.create({ data: { runId: run.id, stars, comment, onHomePage, homeStatus } });
    };
    await review(5, 'The brief read like a real ticket from the team.', true, 'Demo Asha Kulkarni');
    await review(5, 'Clear and useful, but keep this one to myself.', false, 'Demo Bina Rao');
    await review(3, 'It was fine.', true, 'Demo Chetan Shah');
    // Offered, but the platform team has not approved it yet.
    await review(5, 'Waiting for a look from the team.', true, 'Demo Divya Nair', 'PENDING');

    const d = await landing();
    expect(d.simulations.map((s) => s.title)).toEqual(['Demo pricing check']);
    expect(d.simulations[0]).toMatchObject({ company: 'Demo Pricing Works', tile: 'DP', hours: 3, tasks: 2, level: 'Beginner' });
    expect(d.companies).toEqual([expect.objectContaining({ name: 'Demo Pricing Works', simulations: 1, fields: ['Finance'], line: 'Work out whether a shop should raise its prices.' })]);
    expect(d.hero).toMatchObject({ title: 'Demo pricing check', tasks: ['Read the sales', 'Set the price'] });

    expect(d.reviews).toEqual([{ stars: 5, quote: 'The brief read like a real ticket from the team.', who: 'B.Tech Computer · class of 2027', on: 'Demo pricing check' }]);
    expect(JSON.stringify(d)).not.toMatch(/Asha|Bina|Chetan|Kulkarni|Divya/);
    expect(d.totals).toMatchObject({ started: 4, finished: 4, studentsFinished: 4 });
  });

  it('is empty, not invented, when nothing is live', async () => {
    const d = await landing();
    expect(d).toMatchObject({ companies: [], simulations: [], hero: null, reviews: [], hours: null });
  });

  it('makes a tile from a company name', () => {
    expect(initials('Tata Group')).toBe('TG');
    expect(initials('Infosys')).toBe('IN');
    expect(initials('Johnson & Johnson')).toBe('JJ');
  });
});
