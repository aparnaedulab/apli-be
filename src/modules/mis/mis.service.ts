import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { isRight, readGiven, sectionName, type MarkableQuestion } from '../baseline/baseline.score.js';
import { READINESS_PURPOSE, grantedAmong } from '../consent/consent.service.js';
import { prisma } from '../../lib/prisma.js';
import { isUniversityUnit, UNIT_SELECT } from '../../lib/universityUnit.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { barsOf, missedBy } from '../campusDrives/drive.service.js';
import {
  MEASURED_AREAS,
  MEASURED_LABELS,
  companyReadiness,
  loadEvidenceMany,
  measureAreas,
  overall,
  type AreaResult,
  type MeasuredArea,
} from '../practice/measured.js';

/**
 * The MIS console: an institution's numbers in one place.
 *
 *   - readiness, by college and by batch, from the same measured readiness a
 *     student sees on their own dashboard;
 *   - tests scheduled for a batch, and who took them in time;
 *   - students ready for a campus drive: eligible for its roles, and how
 *     ready they are for what its rounds test.
 *
 * Every number is scoped to one institution (tenant). Readiness is never
 * self-reported here: a student with too little measured is "not measured",
 * not guessed.
 */

/** Overall readiness at or above this is "ready"; at or above NEARLY_AT, "nearly". */
export const READY_AT = 70;
export const NEARLY_AT = 50;

export type Band = 'READY' | 'NEARLY' | 'NOT_YET' | 'NOT_MEASURED';
export const bandOf = (score: number | null): Band =>
  score === null ? 'NOT_MEASURED' : score >= READY_AT ? 'READY' : score >= NEARLY_AT ? 'NEARLY' : 'NOT_YET';

const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null);

interface Measured {
  candidateId: string;
  areas: AreaResult[];
  overall: number | null;
}

async function measure(candidateIds: string[]): Promise<Map<string, Measured>> {
  const evidence = await loadEvidenceMany(candidateIds);
  const out = new Map<string, Measured>();
  for (const [id, e] of evidence) {
    const areas = measureAreas(e);
    out.set(id, { candidateId: id, areas, overall: overall(areas) });
  }
  return out;
}

/** Counts and averages for a group of students. */
function summarise(group: Measured[]) {
  const bands = { READY: 0, NEARLY: 0, NOT_YET: 0, NOT_MEASURED: 0 } as Record<Band, number>;
  for (const m of group) bands[bandOf(m.overall)] += 1;
  const areas = Object.fromEntries(
    MEASURED_AREAS.map((k) => {
      const scores = group.map((m) => m.areas.find((a) => a.key === k)!.score).filter((s): s is number => s !== null);
      return [k, { average: avg(scores), measured: scores.length }];
    }),
  ) as Record<MeasuredArea, { average: number | null; measured: number }>;
  const overalls = group.map((m) => m.overall).filter((s): s is number => s !== null);
  return {
    students: group.length,
    measured: overalls.length,
    average: avg(overalls),
    ready: bands.READY,
    nearly: bands.NEARLY,
    notYet: bands.NOT_YET,
    notMeasured: bands.NOT_MEASURED,
    areas,
  };
}

export const readinessFilter = z.object({
  collegeId: z.string().trim().min(1).optional(),
  batchId: z.string().trim().min(1).optional(),
});

/** Readiness by department - a course and its branch, read from each student's own record. */
async function byDepartment(ids: string[], of: (cids: string[]) => Measured[]) {
  const records = await prisma.candidate.findMany({ where: { id: { in: ids } }, select: { id: true, course: true, specialisation: true } });
  const groups = new Map<string, { course: string | null; branch: string | null; ids: string[] }>();
  for (const r of records) {
    const course = r.course?.trim() || null;
    const branch = r.specialisation?.trim() || null;
    const key = `${course ?? ''}|${branch ?? ''}`.toLowerCase();
    const g = groups.get(key) ?? { course, branch, ids: [] };
    g.ids.push(r.id);
    groups.set(key, g);
  }
  return [...groups.values()]
    .map((g) => ({ course: g.course, branch: g.branch, ...summarise(of(g.ids)) }))
    // Students who never filled in a course go last, the rest by name.
    .sort((a, b) => Number(!a.course) - Number(!b.course) || `${a.course} ${a.branch ?? ''}`.localeCompare(`${b.course} ${b.branch ?? ''}`));
}

/** Readiness for the whole institution, each college, each department, and each batch. */
export async function readinessReport(tenantId: string, filter: z.infer<typeof readinessFilter>) {
  const batches = await prisma.batch.findMany({
    where: { tenantId, ...(filter.collegeId ? { collegeId: filter.collegeId } : {}), ...(filter.batchId ? { id: filter.batchId } : {}) },
    select: {
      id: true,
      name: true,
      graduationYear: true,
      college: { select: { id: true, name: true, ...UNIT_SELECT } },
      memberships: { select: { candidateId: true } },
    },
    orderBy: [{ college: { name: 'asc' } }, { name: 'asc' }],
  });
  const ids = [...new Set(batches.flatMap((b) => b.memberships.map((m) => m.candidateId)))];
  const measured = await measure(ids);
  const of = (cids: string[]) => [...new Set(cids)].map((id) => measured.get(id)!);

  const colleges = new Map<string, { id: string; name: string; unit: boolean; ids: string[] }>();
  for (const b of batches) {
    if (!b.college) continue;
    const c = colleges.get(b.college.id) ?? { id: b.college.id, name: b.college.name, unit: isUniversityUnit(b.college), ids: [] };
    c.ids.push(...b.memberships.map((m) => m.candidateId));
    colleges.set(b.college.id, c);
  }

  return {
    readyAt: READY_AT,
    nearlyAt: NEARLY_AT,
    areaLabels: MEASURED_LABELS,
    total: summarise(of(ids)),
    // The university's own departments first, then the affiliated colleges.
    colleges: [...colleges.values()]
      .sort((a, b) => Number(b.unit) - Number(a.unit))
      .map((c) => ({ id: c.id, name: c.name, unit: c.unit, ...summarise(of(c.ids)) })),
    departments: await byDepartment(ids, of),
    batches: batches.map((b) => ({
      id: b.id,
      name: b.name,
      graduationYear: b.graduationYear,
      college: b.college?.name ?? null,
      ...summarise(of(b.memberships.map((m) => m.candidateId))),
    })),
  };
}

/* --- tests scheduled for a batch ---------------------------------------- */

export const scheduleSchema = z
  .object({
    testId: z.string().trim().min(1),
    batchIds: z.array(z.string().trim().min(1)).min(1, 'Pick at least one batch.').max(200),
    opensAt: z.coerce.date(),
    closesAt: z.coerce.date(),
    note: z.string().trim().max(500).optional().or(z.literal('')),
  })
  .refine((d) => d.closesAt > d.opensAt, { message: 'It must close after it opens.', path: ['closesAt'] });

/**
 * Who is setting tests: the university (all its batches) or one college's
 * placement cell (only that college's batches, and only the tests it set).
 */
export interface ScheduleScope {
  tenantId: string;
  collegeId?: string | null;
}

/** The tests this scope may set: the platform's live ones, the university's, and for a college its own. */
function testsFor(scope: ScheduleScope): Prisma.BaselineTestWhereInput {
  const or: Prisma.BaselineTestWhereInput[] = [{ tenantId: null }, { tenantId: scope.tenantId, collegeId: null }];
  if (scope.collegeId) or.push({ collegeId: scope.collegeId });
  return { kind: 'MOCK', isActive: true, OR: or };
}

/** Batches this scope may set a test for. */
const batchesFor = (scope: ScheduleScope): Prisma.BatchWhereInput =>
  scope.collegeId ? { tenantId: scope.tenantId, collegeId: scope.collegeId } : { tenantId: scope.tenantId };

/** Mock tests this institution's (or college's) students can take. */
export async function schedulableTests(scope: ScheduleScope | string) {
  const sc = typeof scope === 'string' ? { tenantId: scope } : scope;
  const tests = await prisma.baselineTest.findMany({
    where: testsFor(sc),
    select: { id: true, title: true, stream: true, minutes: true, proctored: true, collegeId: true },
    orderBy: [{ stream: 'asc' }, { title: 'asc' }],
  });
  return tests.map(({ collegeId, ...t }) => ({ ...t, ours: Boolean(sc.collegeId && collegeId === sc.collegeId) }));
}

export async function createSchedules(scope: ScheduleScope | string, userId: string, input: z.infer<typeof scheduleSchema>) {
  const sc = typeof scope === 'string' ? { tenantId: scope } : scope;
  const test = await prisma.baselineTest.findFirst({
    where: { id: input.testId, ...testsFor(sc) },
    select: { id: true, title: true },
  });
  if (!test) throw notFound('No such live mock test.');
  const batches = await prisma.batch.findMany({
    where: { id: { in: input.batchIds }, ...batchesFor(sc) },
    select: { id: true, memberships: { select: { candidate: { select: { userId: true } } } } },
  });
  if (batches.length !== new Set(input.batchIds).size) {
    throw badRequest(sc.collegeId ? 'One of those batches is not at your college.' : 'One of those batches is not at your institution.');
  }

  const due = input.closesAt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  for (const b of batches) {
    const had = await prisma.testSchedule.findUnique({ where: { testId_batchId: { testId: test.id, batchId: b.id } } });
    // A college moves only the windows it set; the university's stay as the university set them.
    if (had && sc.collegeId && had.collegeId !== sc.collegeId) {
      throw conflict('The university has already set this test for one of those batches.');
    }
    // Setting it again for the same batch moves the window rather than adding a second one.
    await prisma.testSchedule.upsert({
      where: { testId_batchId: { testId: test.id, batchId: b.id } },
      create: {
        tenantId: sc.tenantId,
        collegeId: sc.collegeId ?? null,
        testId: test.id,
        batchId: b.id,
        opensAt: input.opensAt,
        closesAt: input.closesAt,
        note: input.note || null,
        createdById: userId,
      },
      update: { opensAt: input.opensAt, closesAt: input.closesAt, note: input.note || null },
    });
    const users = [...new Set(b.memberships.map((m) => m.candidate.userId))];
    if (users.length) {
      await prisma.notification.createMany({
        data: users.map((u) => ({
          userId: u,
          type: 'test.scheduled',
          title: `Mock test set for you: ${test.title}`,
          body: sc.collegeId
            ? `Your placement cell has set this test for your batch. Take it by ${due}. Your placement cell sees your score on it.`
            : `Your institution has set this test for your batch. Take it by ${due}.`,
          link: `/student/mock-tests/${test.id}`,
          payload: {},
        })),
      });
    }
  }
  return listSchedules(sc);
}

export async function removeSchedule(scope: ScheduleScope | string, id: string) {
  const sc = typeof scope === 'string' ? { tenantId: scope } : scope;
  const { count } = await prisma.testSchedule.deleteMany({
    where: { id, tenantId: sc.tenantId, ...(sc.collegeId ? { collegeId: sc.collegeId } : {}) },
  });
  if (!count) throw notFound('No such schedule.');
}

/** Each student's best finished go in a window, and whether it was in time. */
async function goesIn(r: { testId: string; opensAt: Date; closesAt: Date }, ids: string[]) {
  const goes = ids.length
    ? await prisma.baselineAttempt.findMany({
        where: { testId: r.testId, candidateId: { in: ids }, OR: [{ finishedAt: { gte: r.opensAt } }, { status: 'STARTED', startedAt: { gte: r.opensAt } }] },
        select: { candidateId: true, status: true, finishedAt: true, score: true, total: true, answers: true, sections: true },
      })
    : [];
  const onTime = new Map<string, number>();
  const late = new Set<string>();
  const started = new Set<string>();
  for (const g of goes) {
    if (g.status === 'COMPLETED' && g.finishedAt) {
      const pctOf = g.total ? Math.round((100 * (g.score ?? 0)) / g.total) : 0;
      if (g.finishedAt <= r.closesAt) onTime.set(g.candidateId, Math.max(onTime.get(g.candidateId) ?? 0, pctOf));
      else late.add(g.candidateId);
    } else if (g.status === 'STARTED') started.add(g.candidateId);
  }
  for (const id of onTime.keys()) late.delete(id);
  for (const id of [...onTime.keys(), ...late]) started.delete(id);
  return { goes, onTime, late, started };
}

/**
 * Every scheduled test with who took it: in the window, after it closed,
 * started and not finished, or not started.
 */
export async function listSchedules(scope: ScheduleScope | string) {
  const sc = typeof scope === 'string' ? { tenantId: scope } : scope;
  const rows = await prisma.testSchedule.findMany({
    where: { tenantId: sc.tenantId, ...(sc.collegeId ? { batch: { collegeId: sc.collegeId } } : {}) },
    orderBy: [{ closesAt: 'desc' }],
    include: {
      test: { select: { id: true, title: true, stream: true, minutes: true } },
      batch: { select: { id: true, name: true, college: { select: { name: true } }, memberships: { select: { candidateId: true } } } },
    },
  });
  const now = Date.now();
  const out = [];
  for (const r of rows) {
    const ids = r.batch.memberships.map((m) => m.candidateId);
    const { onTime, late, started } = await goesIn(r, ids);
    const students = new Set(ids).size;
    out.push({
      id: r.id,
      test: r.test,
      batch: { id: r.batch.id, name: r.batch.name, college: r.batch.college?.name ?? null },
      opensAt: r.opensAt,
      closesAt: r.closesAt,
      note: r.note,
      setBy: r.collegeId ? ('COLLEGE' as const) : ('UNIVERSITY' as const),
      /** Whether this scope set it, and so may move or remove it. */
      mine: sc.collegeId ? r.collegeId === sc.collegeId : true,
      state: now < r.opensAt.getTime() ? 'UPCOMING' : now <= r.closesAt.getTime() ? 'OPEN' : 'CLOSED',
      students,
      onTime: onTime.size,
      late: late.size,
      started: started.size,
      notStarted: students - onTime.size - late.size - started.size,
      averagePercent: avg([...onTime.values()]),
    });
  }
  return out;
}

/**
 * One scheduled test in full: each student in the batch with how they did,
 * each section's average, and the questions most got wrong - what to teach
 * next. For whoever set the test for the batch.
 */
export async function scheduleDetail(scope: ScheduleScope, id: string) {
  const r = await prisma.testSchedule.findFirst({
    where: { id, tenantId: scope.tenantId, ...(scope.collegeId ? { batch: { collegeId: scope.collegeId } } : {}) },
    include: {
      test: { select: { id: true, title: true, minutes: true, questions: { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }] } } },
      batch: {
        select: {
          id: true,
          name: true,
          memberships: { select: { rollNo: true, candidate: { select: { id: true, user: { select: { fullName: true } } } } } },
        },
      },
    },
  });
  if (!r) throw notFound('No such schedule.');
  const members = [...new Map(r.batch.memberships.map((m) => [m.candidate.id, m])).values()];
  const { goes, onTime, late, started } = await goesIn(r, members.map((m) => m.candidate.id));

  // The best finished go in the window for each student: what the analysis reads.
  const best = new Map<string, (typeof goes)[number]>();
  for (const g of goes) {
    if (g.status !== 'COMPLETED' || !g.finishedAt || g.finishedAt > r.closesAt) continue;
    const had = best.get(g.candidateId);
    if (!had || (g.score ?? 0) > (had.score ?? 0)) best.set(g.candidateId, g);
  }

  const sections: Record<string, { correct: number; total: number }> = {};
  for (const g of best.values()) {
    for (const [key, t] of Object.entries((g.sections ?? {}) as Record<string, { correct: number; total: number }>)) {
      const name = sectionName(key);
      const s = (sections[name] ??= { correct: 0, total: 0 });
      s.correct += t.correct;
      s.total += t.total;
    }
  }

  const questions = r.test.questions.map((q) => {
    let right = 0;
    let answered = 0;
    for (const g of best.values()) {
      const raw = ((g.answers ?? {}) as Record<string, unknown>)[q.id];
      const given = readGiven(q as MarkableQuestion, raw);
      if (given === undefined) continue;
      answered++;
      if (isRight(q as MarkableQuestion, given)) right++;
    }
    return { id: q.id, section: sectionName(q.section), stem: q.stem, answered, right, percent: answered ? Math.round((100 * right) / answered) : null };
  });

  const status = (cid: string) =>
    onTime.has(cid) ? ('ON_TIME' as const) : late.has(cid) ? ('LATE' as const) : started.has(cid) ? ('STARTED' as const) : ('NOT_STARTED' as const);

  return {
    id: r.id,
    test: { id: r.test.id, title: r.test.title, minutes: r.test.minutes, questions: r.test.questions.length },
    batch: { id: r.batch.id, name: r.batch.name },
    opensAt: r.opensAt,
    closesAt: r.closesAt,
    students: members
      .map((m) => ({
        candidateId: m.candidate.id,
        name: m.candidate.user.fullName,
        rollNo: m.rollNo,
        status: status(m.candidate.id),
        percent: onTime.get(m.candidate.id) ?? null,
      }))
      .sort((a, b) => (b.percent ?? -1) - (a.percent ?? -1) || a.name.localeCompare(b.name)),
    averagePercent: avg([...onTime.values()]),
    sections: Object.entries(sections)
      .map(([name, t]) => ({ name, percent: t.total ? Math.round((100 * t.correct) / t.total) : null }))
      .sort((a, b) => (a.percent ?? 101) - (b.percent ?? 101)),
    hardest: questions
      .filter((q) => q.answered > 0)
      .sort((a, b) => (a.percent ?? 0) - (b.percent ?? 0))
      .slice(0, 5),
  };
}

/** For a student: the open or upcoming windows set for their batches, by test. */
export async function schedulesForCandidate(candidateId: string) {
  const rows = await prisma.testSchedule.findMany({
    where: { batch: { memberships: { some: { candidateId } } }, closesAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) } },
    select: { testId: true, opensAt: true, closesAt: true, note: true },
    orderBy: { closesAt: 'asc' },
  });
  const byTest = new Map<string, { opensAt: Date; closesAt: Date; note: string | null }>();
  for (const r of rows) if (!byTest.has(r.testId)) byTest.set(r.testId, r);
  return byTest;
}

/* --- students ready for a drive ----------------------------------------- */

const scopeOf = (scope: ScheduleScope | string): ScheduleScope => (typeof scope === 'string' ? { tenantId: scope } : scope);
const collegeWhere = (sc: ScheduleScope) => (sc.collegeId ? { id: sc.collegeId, tenantId: sc.tenantId } : { tenantId: sc.tenantId });

/** Drives at this institution (or one college) that have roles to measure against. */
export async function drivesFor(scope: ScheduleScope | string) {
  const sc = scopeOf(scope);
  const drives = await prisma.campusDrive.findMany({
    where: { college: collegeWhere(sc), status: { notIn: ['DRAFT', 'DECLINED'] } },
    select: { id: true, title: true, status: true, scheduledAt: true, company: { select: { name: true } }, college: { select: { name: true } }, _count: { select: { jobs: true } } },
    orderBy: [{ scheduledAt: 'desc' }],
  });
  return drives.map((d) => ({
    id: d.id,
    title: d.title,
    status: d.status,
    scheduledAt: d.scheduledAt,
    company: d.company.name,
    college: d.college.name,
    roles: d._count.jobs,
  }));
}

const jobInclude = {
  courses: true,
  specialisations: true,
  gradYears: true,
  rounds: { select: { type: true } },
  skills: { select: { skill: { select: { name: true } } } },
} satisfies Prisma.JobInclude;
type RankJob = { job: Prisma.JobGetPayload<{ include: typeof jobInclude }> };

const memberSelect = {
  isFrozen: true,
  rollNo: true,
  batch: { select: { name: true } },
  candidate: {
    select: {
      id: true,
      course: true,
      specialisation: true,
      graduationYear: true,
      cgpa: true,
      degreePct: true,
      backlogs: true,
      activeBacklogs: true,
      user: { select: { fullName: true, email: true } },
      skills: { select: { skill: { select: { name: true } } } },
    },
  },
} satisfies Prisma.BatchMembershipSelect;

/**
 * Who is eligible for a set of roles, and how ready. Eligible means clearing
 * at least one role's criteria, read from the record (verified or not - the
 * column says which). Ready is measured readiness for what the rounds test,
 * plus the skills the roles ask for. Students are named only where they chose
 * to share their readiness with their college; everyone else is counted.
 */
async function rank(jobs: RankJob[], batchIds: string[], company: string, title: string) {
  const bars = barsOf(jobs);
  const memberships = await prisma.batchMembership.findMany({ where: { batchId: { in: batchIds } }, select: memberSelect });
  // One row per student, even when they sit in two of the season's batches.
  const students = [...new Map(memberships.map((m) => [m.candidate.id, m])).values()];
  const eligibleOnes = students.filter((m) => bars.length > 0 && bars.some((b) => missedBy(m.candidate, b).length === 0));
  const measured = await measure(eligibleOnes.map((m) => m.candidate.id));

  const roundTypes = [...new Set(jobs.flatMap((j) => j.job.rounds.map((r) => r.type)))];
  const skills = [...new Set(jobs.flatMap((j) => j.job.skills.map((s) => s.skill.name)))];

  const rows = eligibleOnes.map((m) => {
    const me = measured.get(m.candidate.id)!;
    const fit = companyReadiness(me.areas, {
      jobId: jobs[0]?.job.id ?? '',
      company,
      role: title,
      applied: false,
      roundTypes,
      skills,
      mySkills: new Set(m.candidate.skills.map((s) => s.skill.name.toLowerCase())),
    });
    return {
      candidateId: m.candidate.id,
      name: m.candidate.user.fullName,
      email: m.candidate.user.email,
      rollNo: m.rollNo,
      batch: m.batch.name,
      branch: m.candidate.specialisation ?? m.candidate.course,
      verified: m.isFrozen,
      overall: me.overall,
      score: fit.score,
      band: bandOf(fit.score),
      unmeasured: fit.unmeasured,
      missingSkills: fit.missingSkills,
      roles: bars.filter((b) => missedBy(m.candidate, b).length === 0).map((b) => b.title),
    };
  });
  rows.sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || a.name.localeCompare(b.name));
  // Practice is the student's own: named here only for those who chose to share it.
  const sharing = await grantedAmong(rows.map((r) => r.candidateId), READINESS_PURPOSE);

  return {
    tests: roundTypes,
    skills,
    inSeason: students.length,
    eligible: rows.length,
    ready: rows.filter((r) => r.band === 'READY').length,
    nearly: rows.filter((r) => r.band === 'NEARLY').length,
    notYet: rows.filter((r) => r.band === 'NOT_YET').length,
    notMeasured: rows.filter((r) => r.band === 'NOT_MEASURED').length,
    note: bars.length === 0 ? 'No roles are on this yet, so nobody can be counted as eligible.' : null,
    shared: sharing.size,
    notShared: rows.length - sharing.size,
    students: rows.filter((r) => sharing.has(r.candidateId)),
  };
}

/** Who is ready for one drive. */
export async function driveReadiness(scope: ScheduleScope | string, driveId: string) {
  const sc = scopeOf(scope);
  const drive = await prisma.campusDrive.findFirst({
    where: { id: driveId, college: collegeWhere(sc) },
    include: {
      company: { select: { name: true } },
      jobs: { select: { job: { include: jobInclude } } },
      placement: { select: { batches: { select: { id: true } } } },
    },
  });
  if (!drive) throw notFound('No such drive.');
  const r = await rank(drive.jobs, drive.placement.batches.map((b) => b.id), drive.company.name, drive.title);
  return {
    drive: { id: drive.id, title: drive.title, company: drive.company.name, scheduledAt: drive.scheduledAt },
    ...r,
    note: r.note && 'No roles are on this drive yet, so nobody can be counted as eligible.',
  };
}

/** Where a company's roles reach this institution (or college): accepted postings, and drives. */
async function companyReach(sc: ScheduleScope) {
  const [postings, drives] = await Promise.all([
    prisma.jobPosting.findMany({
      where: { status: 'ACCEPTED', placement: { college: collegeWhere(sc) }, job: { status: { not: 'DRAFT' } } },
      select: { job: { select: { id: true, companyId: true } }, placement: { select: { batches: { select: { id: true } } } } },
    }),
    prisma.campusDrive.findMany({
      where: { college: collegeWhere(sc), status: { notIn: ['DRAFT', 'DECLINED'] } },
      select: { companyId: true, jobs: { select: { jobId: true } }, placement: { select: { batches: { select: { id: true } } } } },
    }),
  ]);
  const reach = new Map<string, { jobs: Set<string>; batches: Set<string> }>();
  const add = (companyId: string, jobIds: string[], batchIds: string[]) => {
    const r = reach.get(companyId) ?? { jobs: new Set<string>(), batches: new Set<string>() };
    jobIds.forEach((j) => r.jobs.add(j));
    batchIds.forEach((b) => r.batches.add(b));
    reach.set(companyId, r);
  };
  for (const p of postings) add(p.job.companyId, [p.job.id], p.placement.batches.map((b) => b.id));
  for (const d of drives) add(d.companyId, d.jobs.map((j) => j.jobId), d.placement.batches.map((b) => b.id));
  return reach;
}

/** Companies with roles open to these students, for the picker. */
export async function companiesFor(scope: ScheduleScope | string) {
  const reach = await companyReach(scopeOf(scope));
  const companies = await prisma.company.findMany({ where: { id: { in: [...reach.keys()] } }, select: { id: true, name: true }, orderBy: { name: 'asc' } });
  return companies.map((c) => ({ ...c, roles: reach.get(c.id)!.jobs.size }));
}

/** Who is ready for a company: every role it has open to these students, across its postings and drives. */
export async function readyForCompany(scope: ScheduleScope | string, companyId: string) {
  const sc = scopeOf(scope);
  const r = (await companyReach(sc)).get(companyId);
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { id: true, name: true } });
  if (!r || !company) throw notFound('That company has no roles open to your students.');
  const jobs = await prisma.job.findMany({ where: { id: { in: [...r.jobs] } }, include: jobInclude });
  const ranked = await rank(jobs.map((job) => ({ job })), [...r.batches], company.name, jobs.map((j) => j.title).join(', '));
  return { company, roles: jobs.map((j) => j.title), ...ranked };
}
