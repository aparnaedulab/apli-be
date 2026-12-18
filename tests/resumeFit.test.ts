import { describe, expect, it } from 'vitest';
import { db } from './setup.js';
import { makeBatch, makeCollege, makeCompany, makeDrive, makeRecruiter, makeStudent } from './factories.js';
import { fitFor, keywordsOf, mentions, printed } from '../src/modules/candidates/resumeFit.js';
import { loadProfile } from '../src/modules/candidates/candidate.service.js';
import { JobStatus, PostingStatus } from '@prisma/client';

/** A resume version read against one role: skills and words it carries, and whether hiring software can read it. */

describe('reading a role', () => {
  it('finds the words a role leans on, and matches whole words only', () => {
    expect(keywordsOf('Analyst for reporting. Reporting in Excel and SQL; dashboards and reporting.')[0]).toBe('reporting');
    expect(keywordsOf('The candidate must have good experience')).toEqual([]);
    expect(mentions('Built dashboards in Power BI', 'power bi')).toBe(true);
    expect(mentions('JavaScript developer', 'java')).toBe(false);
    expect(mentions('C++ and C#', 'c++')).toBe(true);
  });
});

describe('fit of a version to a role', () => {
  it('reads what the version prints, ranks entries, suggests a tuned version, and flags two columns', async () => {
    const college = await makeCollege();
    const batch = await makeBatch(college.id);
    await makeDrive(college.id, batch.id);
    const { candidate } = await makeStudent(batch.id, { collegeId: college.id });
    for (const name of ['Excel', 'Python', 'Tally']) {
      const skill = await db.skill.upsert({ where: { name }, update: {}, create: { name } });
      await db.candidateSkill.create({ data: { candidateId: candidate.id, skillId: skill.id } });
    }
    const p1 = await db.project.create({ data: { candidateId: candidate.id, title: 'Sales dashboard', description: 'Monthly sales reporting in Excel with pivot tables.' } });
    await db.project.create({ data: { candidateId: candidate.id, title: 'Chess game', description: 'A two-player game in Python.' } });
    const profile = await loadProfile(candidate.id);

    const role = {
      title: 'Reporting Analyst',
      company: 'Demo Co',
      description: 'Prepare monthly reporting packs. Reporting accuracy matters; work with SQL and Excel.',
      skills: [
        { name: 'Excel', required: true },
        { name: 'SQL', required: true },
      ],
    };

    // Python first and Excel left out of this version: Excel still shows through the project's wording.
    const v = printed(profile, { skills: ['Python', 'Tally'], layout: 'sidebar' });
    const fit = fitFor(v, role, ['Excel', 'Python', 'Tally']);
    expect(fit.skills).toEqual([
      { name: 'Excel', required: true, onResume: true, onProfile: true },
      { name: 'SQL', required: true, onResume: false, onProfile: false },
    ]);
    expect(fit.keywords.find((k) => k.word === 'reporting')?.onResume).toBe(true);
    expect(fit.entries[0]!.id).toBe(p1.id);
    expect(fit.checks.find((c) => c.label === 'One column')!.ok).toBe(false);
    expect(fit.suggested).toMatchObject({ headline: 'Reporting Analyst', skills: ['Excel', 'Python', 'Tally'], layout: 'classic' });
    expect(fit.score).toBeGreaterThan(0);
    expect(fit.score).toBeLessThan(100);

    // Hiding the project drops what it carried.
    const hidden = fitFor(printed(profile, { hide: [p1.id], skills: ['Python'] }), role, ['Excel', 'Python', 'Tally']);
    expect(hidden.skills[0]!.onResume).toBe(false);
  });

  it('is only for a role the student can see', async () => {
    const { default: express } = await import('express');
    const { candidateRouter } = await import('../src/modules/candidates/candidate.routes.js');
    const { errorHandler } = await import('../src/middleware/errorHandler.js');
    const college = await makeCollege();
    const batch = await makeBatch(college.id);
    const drive = await makeDrive(college.id, batch.id);
    const { user, candidate } = await makeStudent(batch.id, { collegeId: college.id });
    const company = await makeCompany();
    const rec = await makeRecruiter(company.id);
    const mk = (title: string) =>
      db.job.create({ data: { companyId: company.id, createdById: rec.id, title, description: 'A role.', deadline: new Date(Date.now() + 9e8), status: JobStatus.PUBLISHED, publishedAt: new Date(), openToAll: true } });
    const open = await mk('Open one');
    await db.jobPosting.create({ data: { jobId: open.id, placementId: drive.id, status: PostingStatus.ACCEPTED, decidedAt: new Date() } });
    const elsewhere = await mk('Elsewhere');

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as unknown as { session: unknown }).session = { userId: user.id, role: 'CANDIDATE', candidateId: candidate.id };
      next();
    });
    app.use('/candidate', candidateRouter);
    app.use(errorHandler);
    const server = app.listen(0);
    try {
      const port = (server.address() as { port: number }).port;
      const post = (jobId: string) =>
        fetch(`http://127.0.0.1:${port}/candidate/resume/fit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jobId, build: {} }) });
      expect((await post(open.id)).status).toBe(200);
      expect((await post(elsewhere.id)).status).toBe(404);
    } finally {
      server.close();
    }
  });
});
