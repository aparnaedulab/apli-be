import { ApplicationStatus, JobStatus, PostingStatus, type Job, type Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { publishReadiness } from './job.service.js';
import { reachOf } from './reach.js';

/**
 * The company's list of jobs, read as "which of these needs me": how far the
 * applicants of each have got, which colleges have let their students see it,
 * and what can be done to it from the list - copy it, or leave it open longer.
 */

/** Where an applicant stands, in the four steps the list shows. Left and turned-down applicants are in none. */
const STAGE: Partial<Record<ApplicationStatus, 'fresh' | 'interviewing' | 'offered' | 'hired'>> = {
  APPLIED: 'fresh',
  UNDER_REVIEW: 'fresh',
  SHORTLISTED: 'interviewing',
  IN_ROUND: 'interviewing',
  WAITLISTED: 'interviewing',
  OFFERED: 'offered',
  ACCEPTED: 'hired',
  HIRED: 'hired',
};

const WEEK = 7 * 86_400_000;

/** Keeps that a student opened a job. Once each: coming back does not make it two people. */
export async function noteOpened(jobId: string, candidateId: string): Promise<void> {
  await prisma.jobOpen.createMany({ data: [{ jobId, candidateId }], skipDuplicates: true });
}

/**
 * How many students opened each job. Everyone who applied is counted too:
 * they opened it, whether or not that was being kept at the time.
 */
async function openedBy(ids: string[]) {
  const [opens, applied] = await Promise.all([
    prisma.jobOpen.findMany({ where: { jobId: { in: ids } }, select: { jobId: true, candidateId: true, firstAt: true } }),
    prisma.application.findMany({ where: { jobId: { in: ids } }, select: { jobId: true, candidateId: true } }),
  ]);
  const since = new Date(Date.now() - WEEK);
  return new Map(
    ids.map((id) => {
      const mine = opens.filter((o) => o.jobId === id);
      const everyone = new Set([...mine, ...applied.filter((a) => a.jobId === id)].map((o) => o.candidateId));
      return [id, { opened: everyone.size, thisWeek: mine.filter((o) => o.firstAt >= since).length }] as const;
    }),
  );
}

/**
 * How one job is doing: who it can reach, how many opened it, how many
 * applied, and what stands out about the people who did. Counts only - a
 * student who looked and did not apply is never named.
 */
export async function pulseOf(jobId: string) {
  const [reach, interest, asked, applicants] = await Promise.all([
    reachOf(jobId),
    openedBy([jobId]),
    prisma.jobSkill.findMany({ where: { jobId, isRequired: true }, select: { skillId: true, skill: { select: { name: true } } } }),
    prisma.application.findMany({
      where: { jobId },
      select: { candidate: { select: { college: { select: { name: true } }, skills: { select: { skillId: true } } } } },
    }),
  ]);
  const { opened, thisWeek } = interest.get(jobId)!;

  const colleges = new Map<string, number>();
  for (const { candidate: c } of applicants) if (c.college) colleges.set(c.college.name, (colleges.get(c.college.name) ?? 0) + 1);
  const most = (list: { name: string; count: number }[]) => list.sort((a, b) => b.count - a.count)[0] ?? null;

  return {
    // The two come from different places; a reach smaller than who already opened it is no use to anybody.
    qualify: reach.eligible >= opened && reach.eligible > 0 ? reach.eligible : null,
    narrowest: reach.narrowest,
    opened,
    openedThisWeek: thisWeek,
    applied: applicants.length,
    topCollege: most([...colleges].map(([name, count]) => ({ name, count }))),
    /** The skill the job asks for that fewest applicants list. */
    scarceSkill: most(
      asked
        .map((k) => ({ name: k.skill.name, count: applicants.filter((a) => !a.candidate.skills.some((s) => s.skillId === k.skillId)).length }))
        .filter((k) => k.count > 0),
    ),
  };
}

/** What the list adds to each of these jobs, by job id. */
export async function boardOf(jobs: { id: string; status: JobStatus }[]) {
  const ids = jobs.map((j) => j.id);
  const [counts, postings, interest, waiting, gaps] = await Promise.all([
    prisma.application.groupBy({ by: ['jobId', 'status'], where: { jobId: { in: ids } }, _count: { _all: true } }),
    prisma.jobPosting.findMany({
      where: { jobId: { in: ids } },
      select: { jobId: true, status: true, placement: { select: { college: { select: { id: true, name: true } } } } },
    }),
    openedBy(ids),
    prisma.application.groupBy({
      by: ['jobId'],
      where: { jobId: { in: ids }, status: { in: [ApplicationStatus.APPLIED, ApplicationStatus.UNDER_REVIEW] } },
      _min: { appliedAt: true },
    }),
    // Only a draft has anything left to fill in.
    Promise.all(
      jobs
        .filter((j) => j.status === JobStatus.DRAFT)
        .map(async (j) => [j.id, (await publishReadiness(j.id)).problems] as const),
    ).then((x) => new Map(x)),
  ]);

  return new Map(
    ids.map((id) => {
      const stages = { fresh: 0, interviewing: 0, offered: 0, hired: 0 };
      for (const c of counts) {
        const stage = c.jobId === id ? STAGE[c.status] : undefined;
        if (stage) stages[stage] += c._count._all;
      }
      // A college can hold the job in two of its drives: one yes is enough for its students to see it.
      const colleges = new Map<string, { name: string; status: PostingStatus }>();
      const rank = [PostingStatus.DECLINED, PostingStatus.PENDING, PostingStatus.ACCEPTED] as PostingStatus[];
      for (const p of postings.filter((x) => x.jobId === id)) {
        const { id: collegeId, name } = p.placement.college;
        const had = colleges.get(collegeId);
        if (!had || rank.indexOf(p.status) > rank.indexOf(had.status)) colleges.set(collegeId, { name, status: p.status });
      }
      const card = {
        stages,
        colleges: [...colleges.values()],
        toFinish: gaps.get(id) ?? [],
        /** How many students have opened it, and how many of those for the first time this week. */
        opened: interest.get(id)!.opened,
        openedThisWeek: interest.get(id)!.thisWeek,
        /** When the new applicant who has waited longest applied. */
        waitingSince: waiting.find((w) => w.jobId === id)?._min.appliedAt ?? null,
      };
      return [id, card] as const;
    }),
  );
}

/**
 * Leaves a published job open longer. Only ever later: students plan around
 * the date they were shown, so it never comes closer. The colleges that have
 * the job are told.
 */
export async function extendDeadline(job: Job, deadline: Date): Promise<Job> {
  if (job.status !== JobStatus.PUBLISHED) {
    throw conflict(job.status === JobStatus.DRAFT ? 'Change the date in the draft itself.' : 'This job is closed.');
  }
  if (deadline <= job.deadline) throw badRequest('Pick a later date. Students were promised the one it has now.');
  if (deadline <= new Date()) throw badRequest('Pick a date that has not passed.');
  if (deadline.getTime() > Date.now() + 366 * 86_400_000) throw badRequest('Pick a date within a year.');

  const updated = await prisma.job.update({ where: { id: job.id }, data: { deadline } });

  const staff = await prisma.campusMember.findMany({
    where: {
      user: { isActive: true },
      college: { placements: { some: { jobPostings: { some: { jobId: job.id, status: { not: PostingStatus.DECLINED } } } } } },
    },
    select: { userId: true },
  });
  const company = await prisma.company.findUniqueOrThrow({ where: { id: job.companyId }, select: { name: true } });
  const when = deadline.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  if (staff.length) {
    await prisma.notification.createMany({
      data: staff.map((s) => ({
        userId: s.userId,
        type: 'job.extended',
        title: `${company.name} is taking applications for longer`,
        body: `${job.title}: students can now apply until ${when}.`,
        link: '/campus/requests',
      })),
    });
  }
  return updated;
}

const json = (v: Prisma.JsonValue) => (v === null ? undefined : (v as Prisma.InputJsonValue));
const ahead = (d: Date | null) => (d && d > new Date() ? d : null);

/**
 * A new draft with everything the old job said. Not carried over: its
 * applicants, the colleges (each season is chosen afresh), dates that have
 * passed, and the no-fee promise, which somebody has to make each time.
 */
export async function copyJob(job: Job, userId: string): Promise<Job> {
  const { rounds, courses, terms, specialisations, gradYears, skills, team } = await prisma.job.findUniqueOrThrow({
    where: { id: job.id },
    select: {
      rounds: { orderBy: { order: 'asc' } },
      courses: true,
      terms: true,
      specialisations: true,
      gradYears: true,
      skills: true,
      team: true,
    },
  });
  // The same rows under the new job, without their old ids.
  const own = <T extends { jobId: string }>(rows: T[]) =>
    rows.map((r) => {
      const { jobId: _job, ...rest } = r;
      delete (rest as { id?: string }).id;
      return rest;
    });

  const { id: _id, createdAt: _c, updatedAt: _u, publishedAt: _p, status: _s, noFeeDeclaredAt: _n, noFeeDeclaredById: _b, ...said } = job;
  const data = {
    ...said,
    createdById: userId,
    deadline: ahead(job.deadline) ?? new Date(Date.now() + 30 * 86_400_000),
    joiningFrom: ahead(job.joiningFrom),
    screeningTestDeadline: ahead(job.screeningTestDeadline),
    pwdCategories: json(job.pwdCategories),
    accommodations: json(job.accommodations),
    ctcIncludes: json(job.ctcIncludes),
    offerConditions: json(job.offerConditions),
    rounds: { create: own(rounds).map((r) => ({ ...r, scheduledAt: null })) },
    courses: { create: own(courses) },
    terms: { create: own(terms) },
    specialisations: { create: own(specialisations) },
    gradYears: { create: own(gradYears) },
    skills: { create: own(skills) },
    team: { create: own(team) },
  };
  return prisma.job.create({ data: data as unknown as Prisma.JobUncheckedCreateInput });
}
