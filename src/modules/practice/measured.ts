import { ApplicationStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { loadCandidateContext, visibleJobWhere } from '../jobs/visibility.js';

/**
 * Readiness built from what a student has actually done on Apli - practice
 * answers, mock tests, the starting test, group discussions, Learn checks and
 * simulation quick checks - not from how they rate themselves.
 *
 * Every number says what it rests on, and an area with too little evidence is
 * left unmeasured rather than guessed. It is a guide to what to practise, not a
 * prediction of who gets selected, and the screen says so.
 */

export const MEASURED_AREAS = ['aptitude', 'subject', 'communication', 'work', 'interview'] as const;
export type MeasuredArea = (typeof MEASURED_AREAS)[number];

export const MEASURED_LABELS: Record<MeasuredArea, string> = {
  aptitude: 'Aptitude',
  subject: 'Subject knowledge',
  communication: 'Communication',
  work: 'Work skills',
  interview: 'Interview',
};

/** Practice answers before aptitude counts as measured. */
export const MIN_APTITUDE_ANSWERS = 10;
/** Only the latest answers count, so the score follows improvement. */
export const RECENT_ANSWERS = 50;

export interface Evidence {
  /** Practice answers, newest first. */
  practice: { section: string; correct: boolean }[];
  /** Latest go at each mock test, as a percent. */
  mocks: number[];
  /** The latest completed starting test, as a percent. */
  starting: number | null;
  /** Finished group discussions' scores, newest first. */
  gd: number[];
  /** Each Learn check's latest result, as a percent. */
  learn: number[];
  /** Each simulation quick check's latest try, as a percent. */
  simChecks: number[];
}

export interface AreaResult {
  key: MeasuredArea;
  label: string;
  /** Null when there is not enough to go on yet. */
  score: number | null;
  /** What the score rests on, in words. */
  basis: string;
  /** How to get it measured, or to raise it. */
  step: Step;
}

export interface Step {
  title: string;
  why: string;
  to: string;
  action: string;
}

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
const pct = (n: number, d: number) => (d ? Math.round((100 * n) / d) : 0);
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Pure: evidence in, one result per area out. */
export function measureAreas(e: Evidence): AreaResult[] {
  const recent = e.practice.slice(0, RECENT_ANSWERS * 2);
  const apt = recent.filter((p) => p.section !== 'TECHNICAL').slice(0, RECENT_ANSWERS);
  const tech = recent.filter((p) => p.section === 'TECHNICAL').slice(0, RECENT_ANSWERS);

  const aptitude: AreaResult = {
    key: 'aptitude',
    label: MEASURED_LABELS.aptitude,
    score: apt.length >= MIN_APTITUDE_ANSWERS ? pct(apt.filter((p) => p.correct).length, apt.length) : null,
    basis:
      apt.length >= MIN_APTITUDE_ANSWERS
        ? `Your latest ${plural(apt.length, 'practice answer')} in quantitative, reasoning and verbal`
        : `${plural(apt.length, 'practice answer')} so far - ${MIN_APTITUDE_ANSWERS} are needed to measure this`,
    step: { title: 'Take a timed aptitude test', why: 'Twenty questions in twenty minutes, like a real first round.', to: '/student/practice?mode=MIXED', action: 'Start' },
  };

  // Subject knowledge: each source counts once, so one long test does not drown out the rest.
  const parts: number[] = [];
  const said: string[] = [];
  if (e.mocks.length) {
    parts.push(avg(e.mocks)!);
    said.push(plural(e.mocks.length, 'mock test'));
  }
  if (e.starting !== null) {
    parts.push(e.starting);
    said.push('your starting test');
  }
  if (tech.length >= 5) {
    parts.push(pct(tech.filter((p) => p.correct).length, tech.length));
    said.push(plural(tech.length, 'technical practice answer'));
  }
  const subject: AreaResult = {
    key: 'subject',
    label: MEASURED_LABELS.subject,
    score: avg(parts),
    basis: parts.length ? `Your latest go at ${said.join(', ')}` : 'No mock test or starting test yet',
    step: { title: 'Take a mock test in your stream', why: 'It shows which sections you lose marks in.', to: '/student/mock-tests', action: 'Find one' },
  };

  const comm: number[] = [];
  const commSaid: string[] = [];
  const gd = e.gd.slice(0, 3);
  if (gd.length) {
    comm.push(avg(gd)!);
    commSaid.push(`${plural(gd.length, 'group discussion')}`);
  }
  if (e.learn.length) {
    comm.push(avg(e.learn)!);
    commSaid.push(plural(e.learn.length, 'Learn check'));
  }
  const communication: AreaResult = {
    key: 'communication',
    label: MEASURED_LABELS.communication,
    score: avg(comm),
    basis: comm.length ? `Your latest ${commSaid.join(' and ')}` : 'No group discussion or Learn check yet',
    step: { title: 'Practise a group discussion', why: 'Come in early, build on others, and sum up.', to: '/student/gd', action: 'Start' },
  };

  const work: AreaResult = {
    key: 'work',
    label: MEASURED_LABELS.work,
    score: avg(e.simChecks),
    basis: e.simChecks.length
      ? `${plural(e.simChecks.length, 'quick check')} inside your simulations`
      : 'No simulation quick check yet',
    step: { title: 'Work through a simulation', why: 'Real tasks from companies, with quick checks along the way.', to: '/student/simulations', action: 'Browse' },
  };

  const interview: AreaResult = {
    key: 'interview',
    label: MEASURED_LABELS.interview,
    score: null,
    basis: 'Measured once the AI mock interview opens',
    step: { title: 'Practise a group discussion meanwhile', why: 'Speaking up in a group is close to an interview.', to: '/student/gd', action: 'Start' },
  };

  return [aptitude, subject, communication, work, interview];
}

/** Areas that must be measured before one overall number means anything. */
export const MIN_AREAS_FOR_OVERALL = 2;

/** The single number: the average of the measured areas, once there are enough of them. */
export function overall(areas: AreaResult[]): number | null {
  const measured = areas.filter((a) => a.score !== null).map((a) => a.score!);
  return measured.length >= MIN_AREAS_FOR_OVERALL ? avg(measured) : null;
}

/** Which areas each kind of round tests. A resume screen is about skills, handled apart. */
export const ROUND_AREAS: Record<string, MeasuredArea[]> = {
  MCQ_TEST: ['aptitude', 'subject'],
  ASSIGNMENT: ['subject', 'work'],
  WORK_SIMULATION: ['work', 'subject'],
  VIDEO_INTERVIEW: ['interview', 'communication'],
  LIVE_INTERVIEW: ['interview', 'communication'],
  GROUP_DISCUSSION: ['communication'],
};

export interface CompanyInput {
  jobId: string;
  company: string;
  role: string;
  applied: boolean;
  roundTypes: string[];
  skills: string[];
  mySkills: Set<string>;
}

/** Pure: how ready a student is for one company's process, from what its rounds test. */
export function companyReadiness(areas: AreaResult[], c: CompanyInput) {
  const byKey = new Map(areas.map((a) => [a.key, a]));
  const needed = [...new Set(c.roundTypes.flatMap((t) => ROUND_AREAS[t] ?? []))];
  const tested = needed.length ? needed : (['aptitude', 'subject', 'communication'] as MeasuredArea[]);
  const parts: { label: string; score: number | null }[] = tested.map((k) => ({ label: MEASURED_LABELS[k], score: byKey.get(k)!.score }));

  const have = c.skills.filter((s) => c.mySkills.has(s.toLowerCase()));
  if (c.skills.length) parts.push({ label: 'Skills they ask for', score: pct(have.length, c.skills.length) });

  const measured = parts.filter((p) => p.score !== null);
  const score = avg(measured.map((p) => p.score!));
  const weakest = tested
    .map((k) => byKey.get(k)!)
    .sort((a, b) => (a.score ?? -1) - (b.score ?? -1))[0]!;
  const missingSkills = c.skills.filter((s) => !c.mySkills.has(s.toLowerCase()));

  return {
    jobId: c.jobId,
    company: c.company,
    role: c.role,
    applied: c.applied,
    score,
    parts,
    unmeasured: parts.filter((p) => p.score === null).map((p) => p.label),
    missingSkills,
    next:
      weakest.score === null || (weakest.score < 60 && missingSkills.length === 0)
        ? weakest.step
        : missingSkills.length
          ? {
              title: `Add or learn: ${missingSkills.slice(0, 3).join(', ')}`,
              why: `${c.company} asks for ${missingSkills.length === 1 ? 'this skill' : 'these skills'}, and your profile does not show ${missingSkills.length === 1 ? 'it' : 'them'} yet.`,
              to: '/student/profile',
              action: 'Update profile',
            }
          : weakest.step,
  };
}

/**
 * The one thing to do next: a round in the coming week first, then getting
 * measured at all, then the weakest area.
 */
export function nextStep(areas: AreaResult[], soonRound: { company: string; to: string } | null): Step {
  if (soonRound)
    return {
      title: `Prepare for ${soonRound.company}`,
      why: 'You have a round in the coming week - the steps for it are below.',
      to: soonRound.to,
      action: 'Prepare',
    };
  const measured = areas.filter((a) => a.score !== null);
  if (measured.length === 0)
    return {
      title: 'Take a timed aptitude test',
      why: 'Twenty questions are enough to give you your first measured score.',
      to: '/student/practice?mode=MIXED',
      action: 'Start',
    };
  // An unmeasured area matters more than a few points on a measured one - but not Interview, which cannot be measured yet.
  const gap = areas.find((a) => a.score === null && a.key !== 'interview');
  if (gap) return gap.step;
  const weakest = [...measured].sort((a, b) => a.score! - b.score!)[0]!;
  return weakest.step;
}

/* -------------------------------------------------------------------------- */
/* Over the database                                                           */
/* -------------------------------------------------------------------------- */

export async function loadEvidence(candidateId: string): Promise<Evidence> {
  return (await loadEvidenceMany([candidateId])).get(candidateId)!;
}

const noEvidence = (): Evidence => ({ practice: [], mocks: [], starting: null, gd: [], learn: [], simChecks: [] });

/**
 * The evidence for many students at once - five queries however many there
 * are - for the MIS console's readiness by batch and by college. Each
 * student's evidence is exactly what loadEvidence gives for them alone.
 */
export async function loadEvidenceMany(candidateIds: string[]): Promise<Map<string, Evidence>> {
  const out = new Map(candidateIds.map((id) => [id, noEvidence()]));
  if (candidateIds.length === 0) return out;
  const ids = { in: candidateIds };
  const [practice, goes, gd, learn, sim] = await Promise.all([
    prisma.aptitudeAttempt.findMany({
      where: { candidateId: ids },
      orderBy: { createdAt: 'desc' },
      select: { candidateId: true, correct: true, question: { select: { section: true } } },
    }),
    prisma.baselineAttempt.findMany({
      where: { candidateId: ids, status: 'COMPLETED' },
      orderBy: { finishedAt: 'desc' },
      select: { candidateId: true, testId: true, score: true, total: true, test: { select: { kind: true } } },
    }),
    prisma.gdSession.findMany({
      where: { candidateId: ids, endedAt: { not: null } },
      orderBy: { endedAt: 'desc' },
      select: { candidateId: true, feedback: true },
    }),
    prisma.learnProgress.findMany({
      where: { candidateId: ids, total: { gt: 0 } },
      select: { candidateId: true, score: true, total: true },
    }),
    prisma.workSimulationCheckAttempt.findMany({
      where: { run: { candidateId: ids } },
      orderBy: { createdAt: 'desc' },
      select: { run: { select: { candidateId: true } }, taskId: true, pageId: true, score: true, total: true },
    }),
  ]);

  for (const p of practice) {
    const e = out.get(p.candidateId)!;
    if (e.practice.length < RECENT_ANSWERS * 4) e.practice.push({ section: p.question.section, correct: p.correct });
  }

  const seen = new Set<string>();
  const startingSeen = new Set<string>();
  for (const g of goes) {
    const e = out.get(g.candidateId)!;
    const p = pct(g.score ?? 0, g.total ?? 0);
    if (g.test.kind === 'STARTING') {
      if (!startingSeen.has(g.candidateId) && g.total) {
        startingSeen.add(g.candidateId);
        e.starting = p;
      }
    } else if (!seen.has(`${g.candidateId}:${g.testId}`) && g.total) {
      seen.add(`${g.candidateId}:${g.testId}`);
      e.mocks.push(p);
    }
  }

  for (const g of gd) {
    const e = out.get(g.candidateId)!;
    const score = (g.feedback as { score?: unknown } | null)?.score;
    if (e.gd.length < 10 && typeof score === 'number') e.gd.push(score);
  }

  for (const l of learn) out.get(l.candidateId)!.learn.push(pct(l.score ?? 0, l.total ?? 0));

  const checks = new Set<string>();
  for (const s of sim) {
    const k = `${s.run.candidateId}:${s.taskId}:${s.pageId}`;
    if (!checks.has(k) && s.total) {
      checks.add(k);
      out.get(s.run.candidateId)!.simChecks.push(pct(s.score, s.total));
    }
  }
  return out;
}

const ACTIVE = [ApplicationStatus.APPLIED, ApplicationStatus.UNDER_REVIEW, ApplicationStatus.IN_ROUND];

/** Companies to show readiness for: the ones applied to, then open ones the student can apply to. */
/**
 * Readiness for one role, for its page before applying: what its rounds test,
 * the skills it asks for, and the one thing to do next. Never stops anyone
 * applying - it is a guide, not a gate.
 */
export async function readinessForJob(candidateId: string, jobId: string) {
  const [job, mySkills, evidence, applied] = await Promise.all([
    prisma.job.findUniqueOrThrow({
      where: { id: jobId },
      select: { id: true, title: true, company: { select: { name: true } }, rounds: { select: { type: true } }, skills: { select: { skill: { select: { name: true } } } } },
    }),
    prisma.candidateSkill.findMany({ where: { candidateId }, select: { skill: { select: { name: true } } } }),
    loadEvidence(candidateId),
    prisma.application.count({ where: { candidateId, jobId } }),
  ]);
  return {
    ...companyReadiness(measureAreas(evidence), {
      jobId: job.id,
      company: job.company.name,
      role: job.title,
      applied: applied > 0,
      roundTypes: job.rounds.map((r) => r.type),
      skills: job.skills.map((s) => s.skill.name),
      mySkills: new Set(mySkills.map((s) => s.skill.name.toLowerCase())),
    }),
    disclaimer: DISCLAIMER,
  };
}

export async function companiesFor(candidateId: string, areas: AreaResult[], limit = 8) {
  const ctx = await loadCandidateContext(candidateId);
  const jobSelect = {
    id: true,
    title: true,
    company: { select: { name: true } },
    rounds: { select: { type: true } },
    skills: { select: { skill: { select: { name: true } } } },
  } as const;
  const [applied, mySkills] = await Promise.all([
    prisma.application.findMany({
      where: { candidateId, status: { in: ACTIVE } },
      orderBy: { appliedAt: 'desc' },
      take: limit,
      select: { job: { select: jobSelect } },
    }),
    prisma.candidateSkill.findMany({ where: { candidateId }, select: { skill: { select: { name: true } } } }),
  ]);
  const appliedIds = applied.map((a) => a.job.id);
  const open =
    applied.length < limit
      ? await prisma.job.findMany({
          where: { AND: [visibleJobWhere(ctx), { id: { notIn: appliedIds } }] },
          orderBy: { deadline: 'asc' },
          take: limit - applied.length,
          select: jobSelect,
        })
      : [];
  const mine = new Set(mySkills.map((s) => s.skill.name.toLowerCase()));
  return [...applied.map((a) => ({ job: a.job, applied: true })), ...open.map((job) => ({ job, applied: false }))].map(
    ({ job, applied: isApplied }) =>
      companyReadiness(areas, {
        jobId: job.id,
        company: job.company.name,
        role: job.title,
        applied: isApplied,
        roundTypes: job.rounds.map((r) => r.type),
        skills: job.skills.map((s) => s.skill.name),
        mySkills: mine,
      }),
  );
}

/** What the screens say under every readiness number. */
export const DISCLAIMER =
  'This is based only on the tests and practice you have done on Apli. It is a guide to help you prepare - not a prediction of whether a company will select you.';
