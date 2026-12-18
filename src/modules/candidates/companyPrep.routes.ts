import { Router } from 'express';
import { ApplicationStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { notFound } from '../../lib/errors.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireCandidateId, requireRole } from '../../middleware/auth.js';
import { loadCandidateContext, visibleJobWhere } from '../jobs/visibility.js';
import { labelsFor } from '../jobs/job.options.js';
import { answersSchema, forStudent, mark, testAsCheck } from '../companyApp/pages.js';
import { companyReadiness, DISCLAIMER, loadEvidence, measureAreas, MEASURED_LABELS, ROUND_AREAS } from '../practice/measured.js';

/**
 * Company preparation hubs: one page per company a student can apply to, or
 * has applied to. What its rounds are and what each one tests, how ready the
 * student is for them, the company's simulations, and practice from the
 * company's own past tests, which the company chose to share.
 *
 * Practice here is the student's alone: nothing is stored, so the company
 * never learns who practised, let alone how they did.
 */
export const companyPrepRouter = Router();
companyPrepRouter.use(requireRole('CANDIDATE'));

const ACTIVE: ApplicationStatus[] = [
  ApplicationStatus.APPLIED,
  ApplicationStatus.UNDER_REVIEW,
  ApplicationStatus.SHORTLISTED,
  ApplicationStatus.IN_ROUND,
  ApplicationStatus.WAITLISTED,
];

/** What each kind of round is about, in a line, for a student preparing for it. */
const ROUND_ABOUT: Record<string, string> = {
  RESUME_SCREEN: 'They read your profile and resume. Keep both up to date and specific.',
  MCQ_TEST: 'A timed test, usually aptitude and your subject. Practise against the clock.',
  VIDEO_INTERVIEW: 'You record answers to set questions. Practise answering out loud.',
  LIVE_INTERVIEW: 'A conversation with their team, on video or in person.',
  GROUP_DISCUSSION: 'A topic discussed in a group: they watch how you listen and build on others.',
  ASSIGNMENT: 'A piece of work to hand in by a date.',
  WORK_SIMULATION: 'Real tasks from their work, done on Apli.ai.',
};

/** Where to practise for each kind of round. */
const ROUND_PRACTICE: Record<string, { label: string; to: string }> = {
  RESUME_SCREEN: { label: 'Work on your resume', to: '/student/resume' },
  MCQ_TEST: { label: 'Take a timed aptitude test', to: '/student/practice?mode=MIXED' },
  VIDEO_INTERVIEW: { label: 'Practise a mock interview', to: '/student/interview' },
  LIVE_INTERVIEW: { label: 'Practise a mock interview', to: '/student/interview' },
  GROUP_DISCUSSION: { label: 'Practise a group discussion', to: '/student/gd' },
  ASSIGNMENT: { label: 'Take a mock test in your stream', to: '/student/mock-tests' },
  WORK_SIMULATION: { label: 'Browse simulations', to: '/student/simulations' },
};

const jobSelect = {
  id: true,
  title: true,
  deadline: true,
  companyId: true,
  rounds: { orderBy: { order: 'asc' as const }, select: { order: true, name: true, type: true } },
  skills: { select: { skill: { select: { name: true } } } },
} as const;

/** The roles a student can see or has applied to, by company. */
async function rolesByCompany(candidateId: string, companyId?: string) {
  const ctx = await loadCandidateContext(candidateId);
  const [open, applied] = await Promise.all([
    prisma.job.findMany({ where: { AND: [visibleJobWhere(ctx), companyId ? { companyId } : {}] }, select: jobSelect, orderBy: { deadline: 'asc' } }),
    prisma.application.findMany({
      where: { candidateId, status: { in: ACTIVE }, ...(companyId ? { job: { companyId } } : {}) },
      select: { job: { select: jobSelect } },
    }),
  ]);
  const appliedIds = new Set(applied.map((a) => a.job.id));
  const all = [...applied.map((a) => a.job), ...open.filter((j) => !appliedIds.has(j.id))];
  const out = new Map<string, { job: (typeof all)[number]; applied: boolean }[]>();
  for (const job of all) {
    const list = out.get(job.companyId) ?? [];
    list.push({ job, applied: appliedIds.has(job.id) });
    out.set(job.companyId, list);
  }
  return out;
}

async function practiceCounts(companyIds: string[]) {
  const sets = await prisma.assessment.findMany({
    where: { companyId: { in: companyIds }, practiceSharedAt: { not: null } },
    select: { companyId: true },
  });
  const n = new Map<string, number>();
  for (const s of sets) n.set(s.companyId!, (n.get(s.companyId!) ?? 0) + 1);
  return n;
}

/** GET /api/candidate/companies - every company the student can prepare for. */
companyPrepRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const candidateId = requireCandidateId(req);
    const [byCompany, evidence, mySkills] = await Promise.all([
      rolesByCompany(candidateId),
      loadEvidence(candidateId),
      prisma.candidateSkill.findMany({ where: { candidateId }, select: { skill: { select: { name: true } } } }),
    ]);
    const ids = [...byCompany.keys()];
    const [companies, practice, sims] = await Promise.all([
      prisma.company.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, logoUrl: true, headline: true } }),
      practiceCounts(ids),
      prisma.workSimulation.groupBy({ by: ['companyId'], where: { companyId: { in: ids }, status: 'LIVE' }, _count: { _all: true } }),
    ]);
    const simCount = new Map(sims.map((s) => [s.companyId, s._count._all]));
    const areas = measureAreas(evidence);
    const mine = new Set(mySkills.map((s) => s.skill.name.toLowerCase()));

    const out = companies.map((c) => {
      const roles = byCompany.get(c.id)!;
      // The best of its roles: the one they are most ready for.
      const scores = roles
        .map(({ job, applied }) =>
          companyReadiness(areas, {
            jobId: job.id,
            company: c.name,
            role: job.title,
            applied,
            roundTypes: job.rounds.map((r) => r.type),
            skills: job.skills.map((s) => s.skill.name),
            mySkills: mine,
          }).score,
        )
        .filter((s): s is number => s !== null);
      return {
        ...c,
        roles: roles.length,
        applied: roles.some((r) => r.applied),
        readiness: scores.length ? Math.max(...scores) : null,
        practiceSets: practice.get(c.id) ?? 0,
        simulations: simCount.get(c.id) ?? 0,
      };
    });
    out.sort((a, b) => Number(b.applied) - Number(a.applied) || a.name.localeCompare(b.name));
    res.json({ companies: out, disclaimer: DISCLAIMER });
  }),
);

/** GET /api/candidate/companies/:id - one company's hub. */
companyPrepRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const candidateId = requireCandidateId(req);
    const companyId = req.params.id!;
    const roles = (await rolesByCompany(candidateId, companyId)).get(companyId);
    // Only a company the student can apply to, or has applied to.
    if (!roles?.length) throw notFound('This company has no roles open to you.');

    const [company, evidence, mySkills, sets, simulations, label] = await Promise.all([
      prisma.company.findUniqueOrThrow({
        where: { id: companyId },
        select: { id: true, name: true, logoUrl: true, headline: true, about: true, website: true },
      }),
      loadEvidence(candidateId),
      prisma.candidateSkill.findMany({ where: { candidateId }, select: { skill: { select: { name: true } } } }),
      prisma.assessment.findMany({
        where: { companyId, practiceSharedAt: { not: null } },
        orderBy: { practiceSharedAt: 'desc' },
        select: { id: true, title: true, durationMin: true, questions: true, practiceSharedAt: true },
      }),
      prisma.workSimulation.findMany({
        where: { companyId, status: 'LIVE' },
        select: { slug: true, title: true },
        orderBy: { publishedAt: 'desc' },
        take: 6,
      }),
      labelsFor(companyId),
    ]);
    const areas = measureAreas(evidence);
    const mine = new Set(mySkills.map((s) => s.skill.name.toLowerCase()));

    // Every kind of round across its roles, in the order they usually come.
    const kinds = [...new Set(roles.flatMap(({ job }) => job.rounds.map((r) => r.type)))];

    res.json({
      company,
      process: kinds.map((type) => ({
        type,
        label: label('ROUND_TYPE', type) ?? type,
        about: ROUND_ABOUT[type] ?? null,
        tests: (ROUND_AREAS[type] ?? []).map((a) => MEASURED_LABELS[a]),
        practice: ROUND_PRACTICE[type] ?? null,
      })),
      roles: roles.map(({ job, applied }) => ({
        id: job.id,
        title: job.title,
        deadline: job.deadline,
        applied,
        rounds: job.rounds.map((r) => ({ order: r.order, name: r.name, type: label('ROUND_TYPE', r.type) ?? r.type })),
        readiness: companyReadiness(areas, {
          jobId: job.id,
          company: company.name,
          role: job.title,
          applied,
          roundTypes: job.rounds.map((r) => r.type),
          skills: job.skills.map((s) => s.skill.name),
          mySkills: mine,
        }),
      })),
      practice: sets.map((s) => ({
        id: s.id,
        title: s.title,
        durationMin: s.durationMin,
        questionCount: (testAsCheck(s.questions)?.questions ?? []).filter((q) => q.kind !== 'text').length,
        sharedAt: s.practiceSharedAt,
      })),
      simulations,
      disclaimer: DISCLAIMER,
    });
  }),
);

/** A shared practice set of a company the student can prepare for, marked questions only. */
async function practiceSet(candidateId: string, companyId: string, setId: string) {
  const roles = (await rolesByCompany(candidateId, companyId)).get(companyId);
  if (!roles?.length) throw notFound('This company has no roles open to you.');
  const set = await prisma.assessment.findFirst({
    where: { id: setId, companyId, practiceSharedAt: { not: null } },
    select: { id: true, title: true, durationMin: true, instructions: true, questions: true, company: { select: { name: true } } },
  });
  const check = set && testAsCheck(set.questions);
  if (!set || !check) throw notFound('This practice set is not shared.');
  // Written answers need a person to read them, so practice leaves them out.
  return { set, check: { ...check, questions: check.questions.filter((q) => q.kind !== 'text') } };
}

/** GET /api/candidate/companies/:id/practice/:setId - the questions, without answers. */
companyPrepRouter.get(
  '/:id/practice/:setId',
  asyncHandler(async (req, res) => {
    const { set, check } = await practiceSet(requireCandidateId(req), req.params.id!, req.params.setId!);
    const [page] = forStudent([check]);
    res.json({
      id: set.id,
      title: set.title,
      company: set.company?.name ?? '',
      durationMin: set.durationMin,
      instructions: set.instructions,
      questions: page && page.kind === 'check' ? page.questions : [],
    });
  }),
);

/** POST /api/candidate/companies/:id/practice/:setId/check - marked at once, and not kept. */
companyPrepRouter.post(
  '/:id/practice/:setId/check',
  asyncHandler(async (req, res) => {
    const { check } = await practiceSet(requireCandidateId(req), req.params.id!, req.params.setId!);
    const answers = answersSchema.parse(req.body?.answers ?? {});
    res.json(mark(check, answers));
  }),
);
