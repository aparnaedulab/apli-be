import { z } from 'zod';
import { ApplicationStatus, CompanyStatus, PlacementType, RunStatus, WorkSimulationStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';

/**
 * Outcome targets: where the university stands against what it set out to
 * reach - the RFP's numbers unless it changed them. Each figure is counted
 * from the records, never typed in.
 *
 *   modules      live learning courses its students can take (the platform's and its own)
 *   completions  courses its students finished, plus work simulations they completed
 *   placed       its students with an accepted final-placement offer
 *   companies    verified companies on Apli.ai
 *   simulations  live virtual internships (work simulations) on Apli.ai
 */

export const TARGET_KEYS = ['modules', 'completions', 'placed', 'companies', 'simulations'] as const;
export type TargetKey = (typeof TARGET_KEYS)[number];

/** From the RFP: within two years of going live. */
export const RFP_TARGETS: Record<TargetKey, number> = { modules: 500, completions: 2000, placed: 200, companies: 100, simulations: 50 };

const count = z.number().int().min(1).max(1_000_000);
export const targetsSchema = z
  .object({
    modules: count,
    completions: count,
    placed: count,
    companies: count,
    simulations: count,
    /** When counting started, and when the targets are due. Both or neither. */
    startsOn: z.coerce.date().nullable().optional().default(null),
    dueBy: z.coerce.date().nullable().optional().default(null),
  })
  .refine((t) => !t.startsOn || !t.dueBy || t.dueBy > t.startsOn, { message: 'The due date must come after the start.', path: ['dueBy'] });
export type Targets = z.infer<typeof targetsSchema>;

const key = (tenantId: string) => `outcome.targets:${tenantId}`;

export async function targetsFor(tenantId: string): Promise<Targets & { isDefault: boolean }> {
  const row = await prisma.platformSetting.findUnique({ where: { key: key(tenantId) } });
  const parsed = targetsSchema.safeParse(row?.value ?? null);
  return parsed.success ? { ...parsed.data, isDefault: false } : { ...RFP_TARGETS, startsOn: null, dueBy: null, isDefault: true };
}

export async function saveTargets(tenantId: string, t: Targets, userId: string) {
  const value = { ...t, startsOn: t.startsOn?.toISOString() ?? null, dueBy: t.dueBy?.toISOString() ?? null };
  await prisma.platformSetting.upsert({ where: { key: key(tenantId) }, create: { key: key(tenantId), value, updatedById: userId }, update: { value, updatedById: userId } });
}

export async function resetTargets(tenantId: string) {
  await prisma.platformSetting.deleteMany({ where: { key: key(tenantId) } });
}

/** This university's students: by their college, or a batch of its. */
const studentsOf = (tenantId: string) => ({ OR: [{ college: { tenantId } }, { batchMemberships: { some: { batch: { tenantId } } } }] });

async function actuals(tenantId: string) {
  const students = studentsOf(tenantId);
  const courseWhere = { isActive: true, OR: [{ tenantId: null }, { tenantId }] };
  const [modules, lessons, done, simsDone, placed, companies, companiesHere, simulations] = await Promise.all([
    prisma.learnCourse.count({ where: courseWhere }),
    prisma.learnLesson.groupBy({ by: ['courseId'], where: { course: courseWhere }, _count: { _all: true } }),
    prisma.learnProgress.findMany({
      where: { completedAt: { not: null }, candidate: students, lesson: { course: courseWhere } },
      select: { candidateId: true, lesson: { select: { courseId: true } } },
    }),
    prisma.workSimulationRun.count({ where: { status: RunStatus.COMPLETED, candidate: students } }),
    prisma.application.findMany({
      where: { status: { in: [ApplicationStatus.ACCEPTED, ApplicationStatus.HIRED] }, placement: { type: PlacementType.FINAL }, candidate: students },
      distinct: ['candidateId'],
      select: { candidateId: true },
    }),
    prisma.company.count({ where: { status: CompanyStatus.VERIFIED } }),
    prisma.company.count({ where: { status: CompanyStatus.VERIFIED, jobs: { some: { postings: { some: { status: 'ACCEPTED', placement: { college: { tenantId } } } } } } } }),
    prisma.workSimulation.count({ where: { status: WorkSimulationStatus.LIVE, company: { status: CompanyStatus.VERIFIED } } }),
  ]);

  // A course is finished when every one of its lessons is.
  const size = new Map(lessons.map((l) => [l.courseId, l._count._all]));
  const perStudentCourse = new Map<string, number>();
  for (const p of done) {
    const k = `${p.candidateId}|${p.lesson.courseId}`;
    perStudentCourse.set(k, (perStudentCourse.get(k) ?? 0) + 1);
  }
  let coursesDone = 0;
  for (const [k, n] of perStudentCourse) if (n >= (size.get(k.split('|')[1]!) ?? Infinity)) coursesDone++;

  return {
    modules: { value: modules, note: `${lessons.reduce((a, l) => a + l._count._all, 0)} lessons in all` },
    completions: { value: coursesDone + simsDone, note: `${coursesDone} courses finished, ${simsDone} work simulations completed` },
    placed: { value: placed.length, note: 'with an accepted final-placement offer' },
    companies: { value: companies, note: `${companiesHere} with a role accepted at your colleges` },
    simulations: { value: simulations, note: 'live on Apli.ai now' },
  } satisfies Record<TargetKey, { value: number; note: string }>;
}

const LABELS: Record<TargetKey, string> = {
  modules: 'Training modules',
  completions: 'Completions',
  placed: 'Students in jobs',
  companies: 'Verified companies',
  simulations: 'Virtual internships',
};

/** Each target with where it stands, and - given dates - whether it is on pace. */
export async function targetReport(tenantId: string, now = new Date()) {
  const [t, a] = await Promise.all([targetsFor(tenantId), actuals(tenantId)]);
  const span = t.startsOn && t.dueBy ? t.dueBy.getTime() - t.startsOn.getTime() : null;
  const elapsed = span && t.startsOn ? Math.min(1, Math.max(0, (now.getTime() - t.startsOn.getTime()) / span)) : null;
  return {
    targets: t,
    elapsedPct: elapsed === null ? null : Math.round(elapsed * 100),
    rows: TARGET_KEYS.map((k) => {
      const target = t[k];
      const value = a[k].value;
      const pct = Math.min(100, Math.round((value / target) * 100));
      // Expected by now, on a straight line from start to due date.
      const expected = elapsed === null ? null : Math.round(target * elapsed);
      return {
        key: k,
        label: LABELS[k],
        value,
        target,
        pct,
        note: a[k].note,
        expected,
        pace: value >= target ? 'DONE' : expected === null ? null : value >= expected ? 'ON_PACE' : 'BEHIND',
        platformWide: k === 'companies' || k === 'simulations',
      };
    }),
  };
}
