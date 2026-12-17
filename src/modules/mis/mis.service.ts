import { z } from 'zod';
import { READINESS_PURPOSE, grantedAmong } from '../consent/consent.service.js';
import { prisma } from '../../lib/prisma.js';
import { badRequest, notFound } from '../../lib/errors.js';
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

/** Readiness for the whole institution, each college, and each batch. */
export async function readinessReport(tenantId: string, filter: z.infer<typeof readinessFilter>) {
  const batches = await prisma.batch.findMany({
    where: { tenantId, ...(filter.collegeId ? { collegeId: filter.collegeId } : {}), ...(filter.batchId ? { id: filter.batchId } : {}) },
    select: {
      id: true,
      name: true,
      graduationYear: true,
      college: { select: { id: true, name: true } },
      memberships: { select: { candidateId: true } },
    },
    orderBy: [{ college: { name: 'asc' } }, { name: 'asc' }],
  });
  const ids = [...new Set(batches.flatMap((b) => b.memberships.map((m) => m.candidateId)))];
  const measured = await measure(ids);
  const of = (cids: string[]) => [...new Set(cids)].map((id) => measured.get(id)!);

  const colleges = new Map<string, { id: string; name: string; ids: string[] }>();
  for (const b of batches) {
    if (!b.college) continue;
    const c = colleges.get(b.college.id) ?? { id: b.college.id, name: b.college.name, ids: [] };
    c.ids.push(...b.memberships.map((m) => m.candidateId));
    colleges.set(b.college.id, c);
  }

  return {
    readyAt: READY_AT,
    nearlyAt: NEARLY_AT,
    areaLabels: MEASURED_LABELS,
    total: summarise(of(ids)),
    colleges: [...colleges.values()].map((c) => ({ id: c.id, name: c.name, ...summarise(of(c.ids)) })),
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

/** Mock tests this institution's students can take: the platform's live ones and its own. */
export async function schedulableTests(tenantId: string) {
  return prisma.baselineTest.findMany({
    where: { kind: 'MOCK', isActive: true, OR: [{ tenantId: null }, { tenantId }] },
    select: { id: true, title: true, stream: true, minutes: true, proctored: true },
    orderBy: [{ stream: 'asc' }, { title: 'asc' }],
  });
}

export async function createSchedules(tenantId: string, userId: string, input: z.infer<typeof scheduleSchema>) {
  const test = await prisma.baselineTest.findFirst({
    where: { id: input.testId, kind: 'MOCK', isActive: true, OR: [{ tenantId: null }, { tenantId }] },
    select: { id: true, title: true },
  });
  if (!test) throw notFound('No such live mock test.');
  const batches = await prisma.batch.findMany({
    where: { id: { in: input.batchIds }, tenantId },
    select: { id: true, memberships: { select: { candidate: { select: { userId: true } } } } },
  });
  if (batches.length !== new Set(input.batchIds).size) throw badRequest('One of those batches is not at your institution.');

  const due = input.closesAt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
  for (const b of batches) {
    // Setting it again for the same batch moves the window rather than adding a second one.
    await prisma.testSchedule.upsert({
      where: { testId_batchId: { testId: test.id, batchId: b.id } },
      create: { tenantId, testId: test.id, batchId: b.id, opensAt: input.opensAt, closesAt: input.closesAt, note: input.note || null, createdById: userId },
      update: { opensAt: input.opensAt, closesAt: input.closesAt, note: input.note || null },
    });
    const users = [...new Set(b.memberships.map((m) => m.candidate.userId))];
    if (users.length) {
      await prisma.notification.createMany({
        data: users.map((u) => ({
          userId: u,
          type: 'test.scheduled',
          title: `Mock test set for you: ${test.title}`,
          body: `Your institution has set this test for your batch. Take it by ${due}.`,
          link: `/student/mock-tests/${test.id}`,
          payload: {},
        })),
      });
    }
  }
  return listSchedules(tenantId);
}

export async function removeSchedule(tenantId: string, id: string) {
  const { count } = await prisma.testSchedule.deleteMany({ where: { id, tenantId } });
  if (!count) throw notFound('No such schedule.');
}

/**
 * Every scheduled test with who took it: in the window, after it closed,
 * started and not finished, or not started.
 */
export async function listSchedules(tenantId: string) {
  const rows = await prisma.testSchedule.findMany({
    where: { tenantId },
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
    const goes = ids.length
      ? await prisma.baselineAttempt.findMany({
          where: { testId: r.testId, candidateId: { in: ids }, OR: [{ finishedAt: { gte: r.opensAt } }, { status: 'STARTED', startedAt: { gte: r.opensAt } }] },
          select: { candidateId: true, status: true, finishedAt: true, score: true, total: true },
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
    const students = new Set(ids).size;
    out.push({
      id: r.id,
      test: r.test,
      batch: { id: r.batch.id, name: r.batch.name, college: r.batch.college?.name ?? null },
      opensAt: r.opensAt,
      closesAt: r.closesAt,
      note: r.note,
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

/** Drives at this institution that have roles to measure against. */
export async function drivesFor(tenantId: string) {
  const drives = await prisma.campusDrive.findMany({
    where: { college: { tenantId }, status: { notIn: ['DRAFT', 'DECLINED'] } },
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

/**
 * Who is ready for one drive. Eligible means clearing at least one of its
 * roles' criteria, read from the record (verified or not - the column says
 * which). Ready is measured readiness for what the drive's rounds test,
 * plus the skills its roles ask for.
 */
export async function driveReadiness(tenantId: string, driveId: string) {
  const drive = await prisma.campusDrive.findFirst({
    where: { id: driveId, college: { tenantId } },
    include: {
      company: { select: { name: true } },
      jobs: {
        select: {
          job: {
            include: {
              courses: true,
              specialisations: true,
              gradYears: true,
              rounds: { select: { type: true } },
              skills: { select: { skill: { select: { name: true } } } },
            },
          },
        },
      },
      placement: { select: { batches: { select: { id: true } } } },
    },
  });
  if (!drive) throw notFound('No such drive.');
  const bars = barsOf(drive.jobs);
  const memberships = await prisma.batchMembership.findMany({
    where: { batchId: { in: drive.placement.batches.map((b) => b.id) } },
    select: {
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
    },
  });
  // One row per student, even when they sit in two of the season's batches.
  const students = [...new Map(memberships.map((m) => [m.candidate.id, m])).values()];
  const eligibleOnes = students.filter((m) => bars.length > 0 && bars.some((b) => missedBy(m.candidate, b).length === 0));
  const measured = await measure(eligibleOnes.map((m) => m.candidate.id));

  const roundTypes = [...new Set(drive.jobs.flatMap((j) => j.job.rounds.map((r) => r.type)))];
  const skills = [...new Set(drive.jobs.flatMap((j) => j.job.skills.map((s) => s.skill.name)))];

  const rows = eligibleOnes.map((m) => {
    const me = measured.get(m.candidate.id)!;
    const fit = companyReadiness(me.areas, {
      jobId: drive.jobs[0]?.job.id ?? '',
      company: drive.company.name,
      role: drive.title,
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
    drive: { id: drive.id, title: drive.title, company: drive.company.name, scheduledAt: drive.scheduledAt },
    tests: roundTypes,
    skills,
    inSeason: students.length,
    eligible: rows.length,
    ready: rows.filter((r) => r.band === 'READY').length,
    nearly: rows.filter((r) => r.band === 'NEARLY').length,
    notYet: rows.filter((r) => r.band === 'NOT_YET').length,
    notMeasured: rows.filter((r) => r.band === 'NOT_MEASURED').length,
    note: bars.length === 0 ? 'No roles are on this drive yet, so nobody can be counted as eligible.' : null,
    shared: sharing.size,
    notShared: rows.length - sharing.size,
    students: rows.filter((r) => sharing.has(r.candidateId)),
  };
}
