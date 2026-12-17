import { prisma } from '../../lib/prisma.js';

/**
 * The admin dashboard's figures: one read of what an admin - above all the
 * super admin - needs to see on signing in.
 *
 * Students, runs, applications and offers are counted inside the university
 * (through the student's college). Companies and simulations are
 * platform-wide: a company is verified once and then reaches every college.
 */

const DAY = 86_400_000;
const WEEKS = 8;

/** Monday of the week `d` falls in, as a local yyyy-mm-dd key. */
function weekKey(d: Date): string {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}

/** The last `WEEKS` week keys, oldest first. */
function lastWeeks(now: Date): string[] {
  const out: string[] = [];
  for (let i = WEEKS - 1; i >= 0; i--) out.push(weekKey(new Date(now.getTime() - i * 7 * DAY)));
  return out;
}

function bucket(weeks: string[], dates: (Date | null)[]): number[] {
  const counts = new Map(weeks.map((w) => [w, 0]));
  for (const d of dates) {
    if (!d) continue;
    const k = weekKey(d);
    if (counts.has(k)) counts.set(k, counts.get(k)! + 1);
  }
  return weeks.map((w) => counts.get(w)!);
}

type Counted = { _count: number };
function byKey<R extends Counted>(rows: R[], key: (r: R) => string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of rows) out[key(r)] = r._count;
  return out;
}
const sum = (o: Record<string, number>, keys?: string[]) => (keys ?? Object.keys(o)).reduce((n, k) => n + (o[k] ?? 0), 0);

export async function adminDashboard(tenantId: string) {
  const now = new Date();
  const since = new Date(now.getTime() - WEEKS * 7 * DAY);
  const d7 = new Date(now.getTime() - 7 * DAY);
  const d30 = new Date(now.getTime() - 30 * DAY);
  const inTenant = { college: { tenantId } };
  const candidateInTenant = { candidate: inTenant };
  const open = { in: ['OPEN', 'IN_PROGRESS'] as ('OPEN' | 'IN_PROGRESS')[] };

  const [
    colleges,
    students,
    studentsSignedIn,
    studentsActive7,
    studentsNew30,
    verified,
    companiesByStatus,
    companiesNew30,
    simsByStatus,
    runsByStatus,
    jobsByStatus,
    appsByStatus,
    offersByStatus,
    testsDone,
    lessonsDone,
    grievancesOpen,
    grievancesOverdue,
    partnerNew,
    staffActive7,
    signupDates,
    runDates,
    appDates,
    doneDates,
  ] = await Promise.all([
    prisma.college.findMany({ where: { tenantId }, select: { id: true, name: true, code: true } }),
    prisma.candidate.count({ where: inTenant }),
    prisma.candidate.count({ where: { ...inTenant, user: { lastLoginAt: { not: null } } } }),
    prisma.candidate.count({ where: { ...inTenant, user: { lastLoginAt: { gte: d7 } } } }),
    prisma.candidate.count({ where: { ...inTenant, createdAt: { gte: d30 } } }),
    prisma.batchMembership
      .findMany({ where: { verifiedAt: { not: null }, candidate: inTenant }, select: { candidateId: true }, distinct: ['candidateId'] })
      .then((r) => r.length),
    prisma.company.groupBy({ by: ['status'], _count: true }),
    prisma.company.count({ where: { createdAt: { gte: d30 } } }),
    prisma.workSimulation.groupBy({ by: ['status'], _count: true }),
    prisma.workSimulationRun.groupBy({ by: ['status'], where: candidateInTenant, _count: true }),
    prisma.job.groupBy({ by: ['status'], _count: true }),
    prisma.application.groupBy({ by: ['status'], where: candidateInTenant, _count: true }),
    prisma.internshipOffer.groupBy({ by: ['status'], where: candidateInTenant, _count: true }),
    prisma.baselineAttempt.count({ where: { status: 'COMPLETED', ...candidateInTenant } }),
    prisma.learnProgress.count({ where: { completedAt: { not: null }, ...candidateInTenant } }),
    prisma.grievance.count({ where: { tenantId, status: open } }),
    prisma.grievance.count({ where: { tenantId, status: open, resolveBy: { lt: now } } }),
    prisma.partnerRequest.count({ where: { status: 'NEW' } }),
    prisma.user.groupBy({ by: ['role'], where: { lastLoginAt: { gte: d7 }, role: { not: 'CANDIDATE' } }, _count: true }),
    prisma.candidate.findMany({ where: { ...inTenant, createdAt: { gte: since } }, select: { createdAt: true } }),
    prisma.workSimulationRun.findMany({ where: { ...candidateInTenant, startedAt: { gte: since } }, select: { startedAt: true } }),
    prisma.application.findMany({ where: { ...candidateInTenant, appliedAt: { gte: since } }, select: { appliedAt: true } }),
    prisma.workSimulationRun.findMany({
      where: { ...candidateInTenant, status: 'COMPLETED', completedAt: { gte: since } },
      select: { completedAt: true },
    }),
  ]);

  const companies = byKey(companiesByStatus, (r) => r.status);
  const sims = byKey(simsByStatus, (r) => r.status);
  const runs = byKey(runsByStatus, (r) => r.status);
  const jobs = byKey(jobsByStatus, (r) => r.status);
  const apps = byKey(appsByStatus, (r) => r.status);
  const offers = byKey(offersByStatus, (r) => r.status);
  const staff = byKey(staffActive7, (r) => r.role);

  // Per college: who is there, who has signed in, what they did.
  const collegeIds = colleges.map((c) => c.id);
  const [perStudents, perSignedIn, perRuns, perDone, perApps, perPlaced] = await Promise.all([
    prisma.candidate.groupBy({ by: ['collegeId'], where: { collegeId: { in: collegeIds } }, _count: true }),
    prisma.candidate.groupBy({
      by: ['collegeId'],
      where: { collegeId: { in: collegeIds }, user: { lastLoginAt: { not: null } } },
      _count: true,
    }),
    prisma.workSimulationRun.findMany({ where: candidateInTenant, select: { candidate: { select: { collegeId: true } } } }),
    prisma.workSimulationRun.findMany({
      where: { ...candidateInTenant, status: 'COMPLETED' },
      select: { candidate: { select: { collegeId: true } } },
    }),
    prisma.application.findMany({ where: candidateInTenant, select: { candidate: { select: { collegeId: true } } } }),
    prisma.application.findMany({
      where: { ...candidateInTenant, status: { in: ['ACCEPTED', 'HIRED'] } },
      select: { candidate: { select: { collegeId: true } } },
    }),
  ]);
  const grouped = (rows: { collegeId: string | null; _count: number }[]) => new Map(rows.map((r) => [r.collegeId, r._count]));
  const tally = (rows: { candidate: { collegeId: string | null } }[]) => {
    const m = new Map<string | null, number>();
    for (const r of rows) m.set(r.candidate.collegeId, (m.get(r.candidate.collegeId) ?? 0) + 1);
    return m;
  };
  const [s, si, ru, dn, ap, pl] = [grouped(perStudents), grouped(perSignedIn), tally(perRuns), tally(perDone), tally(perApps), tally(perPlaced)];
  const collegeRows = colleges
    .map((c) => ({
      id: c.id,
      name: c.code || c.name,
      fullName: c.name,
      students: s.get(c.id) ?? 0,
      signedIn: si.get(c.id) ?? 0,
      simulationsStarted: ru.get(c.id) ?? 0,
      certificates: dn.get(c.id) ?? 0,
      applications: ap.get(c.id) ?? 0,
      placed: pl.get(c.id) ?? 0,
    }))
    .sort((a, b) => b.students - a.students);

  // The simulations students pick most.
  const topRuns = await prisma.workSimulationRun.groupBy({
    by: ['simulationId'],
    where: candidateInTenant,
    _count: true,
    orderBy: { _count: { simulationId: 'desc' } },
    take: 5,
  });
  const ids = topRuns.map((r) => r.simulationId);
  const [topSims, topDone] = ids.length
    ? await Promise.all([
        prisma.workSimulation.findMany({
          where: { id: { in: ids } },
          select: { id: true, title: true, company: { select: { name: true } } },
        }),
        prisma.workSimulationRun.groupBy({
          by: ['simulationId'],
          where: { ...candidateInTenant, status: 'COMPLETED', simulationId: { in: ids } },
          _count: true,
        }),
      ])
    : [[], []];
  const doneOf = new Map(topDone.map((r) => [r.simulationId, r._count]));
  const popular = topRuns.map((r) => {
    const sim = topSims.find((x) => x.id === r.simulationId);
    return {
      id: r.simulationId,
      title: sim?.title ?? 'Removed simulation',
      company: sim?.company.name ?? '',
      started: r._count,
      completed: doneOf.get(r.simulationId) ?? 0,
    };
  });

  const weeks = lastWeeks(now);

  return {
    generatedAt: now.toISOString(),
    todo: {
      companiesToVerify: companies.PENDING ?? 0,
      simulationsToCheck: sims.SUBMITTED ?? 0,
      workToReview: runs.IN_REVIEW ?? 0,
      partnerRequests: partnerNew,
      grievancesOverdue,
    },
    students: { total: students, signedIn: studentsSignedIn, active7: studentsActive7, new30: studentsNew30, verified },
    colleges: { total: colleges.length, withStudents: collegeRows.filter((c) => c.students > 0).length },
    companies: {
      total: sum(companies),
      verified: companies.VERIFIED ?? 0,
      pending: companies.PENDING ?? 0,
      onHold: companies.ON_HOLD ?? 0,
      rejected: companies.REJECTED ?? 0,
      suspended: companies.SUSPENDED ?? 0,
      new30: companiesNew30,
    },
    simulations: {
      live: sims.LIVE ?? 0,
      draft: sims.DRAFT ?? 0,
      toCheck: sims.SUBMITTED ?? 0,
      changesAsked: sims.CHANGES_ASKED ?? 0,
      runs: sum(runs),
      inProgress: (runs.ACTIVE ?? 0) + (runs.NEEDS_WORK ?? 0),
      inReview: runs.IN_REVIEW ?? 0,
      certificates: runs.COMPLETED ?? 0,
      left: runs.LEFT ?? 0,
      popular,
    },
    hiring: {
      jobsOpen: jobs.PUBLISHED ?? 0,
      applications: sum(apps),
      funnel: {
        applied: sum(apps),
        shortlisted: sum(apps, ['SHORTLISTED', 'IN_ROUND', 'WAITLISTED', 'OFFERED', 'ACCEPTED', 'DECLINED', 'HIRED']),
        offered: sum(apps, ['OFFERED', 'ACCEPTED', 'DECLINED', 'HIRED']),
        accepted: sum(apps, ['ACCEPTED', 'HIRED']),
      },
      internshipOffers: sum(offers),
      internshipAccepted: offers.ACCEPTED ?? 0,
    },
    learning: { testsCompleted: testsDone, lessonsCompleted: lessonsDone },
    support: { grievancesOpen, grievancesOverdue },
    staffActive7: { university: staff.ADMIN ?? 0, college: staff.CAMPUS ?? 0, company: staff.COMPANY ?? 0 },
    trend: {
      weeks,
      signups: bucket(weeks, signupDates.map((r) => r.createdAt)),
      simulationsStarted: bucket(weeks, runDates.map((r) => r.startedAt)),
      certificates: bucket(weeks, doneDates.map((r) => r.completedAt)),
      applications: bucket(weeks, appDates.map((r) => r.appliedAt)),
    },
    collegeRows,
  };
}

export type AdminDashboard = Awaited<ReturnType<typeof adminDashboard>>;
