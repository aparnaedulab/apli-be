import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { badRequest } from '../../lib/errors.js';
import { readinessReport } from './mis.service.js';
import { placementReport } from '../reports/reports.service.js';
import { skillHeatmap } from '../insights/heatmap.service.js';

/** Rounds where the student faces an interviewer, live or recorded. */
const INTERVIEW_ROUNDS = ['LIVE_INTERVIEW', 'VIDEO_INTERVIEW'];
/** Colleges side by side - past this a table stops being a comparison. */
export const MAX_COMPARE = 4;

export const compareQuery = z.object({
  colleges: z
    .string()
    .trim()
    .min(1, 'Pick colleges to compare.')
    .transform((s) => [...new Set(s.split(',').map((x) => x.trim()).filter(Boolean))]),
  year: z.coerce.number().int().min(2000).max(2100).optional(),
});

const pct = (part: number, whole: number) => (whole === 0 ? null : Math.round((part / whole) * 1000) / 10);

/** Real interviews these students sat, and the mock interviews they practised. Counts only. */
async function interviews(candidateIds: string[]) {
  if (candidateIds.length === 0) return { sat: 0, cleared: 0, clearedPct: null, practised: 0, practisedPct: null, sessions: 0 };
  const [results, mocks] = await Promise.all([
    prisma.roundResult.findMany({
      where: { application: { candidateId: { in: candidateIds } }, round: { type: { in: INTERVIEW_ROUNDS } }, outcome: { in: ['PASSED', 'FAILED'] } },
      select: { outcome: true },
    }),
    prisma.mockInterviewSession.groupBy({ by: ['candidateId'], where: { candidateId: { in: candidateIds }, answers: { some: {} } }, _count: { _all: true } }),
  ]);
  const cleared = results.filter((r) => r.outcome === 'PASSED').length;
  return {
    /** Interview rounds decided (passed or not). */
    sat: results.length,
    cleared,
    clearedPct: pct(cleared, results.length),
    /** Students who answered at least one mock interview. */
    practised: mocks.length,
    practisedPct: pct(mocks.length, candidateIds.length),
    sessions: mocks.reduce((n, m) => n + m._count._all, 0),
  };
}

/** The three skills roles ask for most that fewest students list. */
const topGaps = (h: Awaited<ReturnType<typeof skillHeatmap>>) =>
  h.skills
    .filter((s) => s.coveragePct !== null)
    .sort((a, b) => b.gap - a.gap)
    .slice(0, 3)
    .map((s) => ({ skill: s.skill, demandPct: s.demandPct, coveragePct: s.coveragePct }));

/** Students of a college, the same way readiness counts them: members of its batches. */
async function studentsOf(where: { collegeId: string } | { tenantId: string }) {
  const rows = await prisma.batchMembership.findMany({ where: { batch: where }, select: { candidateId: true }, distinct: ['candidateId'] });
  return rows.map((r) => r.candidateId);
}

/**
 * Up to four colleges side by side, against the university as a whole:
 * measured readiness by area, placement results, interviews, and the skills
 * their roles ask for that fewest students have. Counts and averages only.
 */
export async function compareColleges(tenantId: string, q: z.infer<typeof compareQuery>) {
  if (q.colleges.length > MAX_COMPARE) throw badRequest(`Compare at most ${MAX_COMPARE} colleges at a time.`);
  const colleges = await prisma.college.findMany({ where: { id: { in: q.colleges }, tenantId }, select: { id: true, name: true, code: true } });
  if (colleges.length !== q.colleges.length) throw badRequest('One of those colleges is not part of this university.');
  const filter = q.year ? { year: q.year } : {};

  const rows = await Promise.all(
    colleges.map(async (c) => {
      const [readiness, placement, skills, ids] = await Promise.all([
        readinessReport(tenantId, { collegeId: c.id }),
        placementReport({ kind: 'college', collegeId: c.id }, filter),
        skillHeatmap({ kind: 'college', collegeId: c.id }, q.year),
        studentsOf({ collegeId: c.id }),
      ]);
      return {
        id: c.id,
        name: c.name,
        code: c.code,
        readiness: readiness.total,
        placement: {
          pool: placement.pool,
          placed: placement.final.placed,
          placedPct: placement.final.placedPct,
          medianCtc: placement.final.pay.median,
          recruiters: placement.final.recruiters,
          internships: placement.internship.placed,
        },
        interviews: await interviews(ids),
        gaps: topGaps(skills),
      };
    }),
  );
  // Kept in the order picked, so the columns stay where the reader put them.
  rows.sort((a, b) => q.colleges.indexOf(a.id) - q.colleges.indexOf(b.id));

  const [uniReadiness, uniPlacement, uniSkills, uniIds] = await Promise.all([
    readinessReport(tenantId, {}),
    placementReport({ kind: 'tenant', tenantId }, filter),
    skillHeatmap({ kind: 'tenant', tenantId }, q.year),
    studentsOf({ tenantId }),
  ]);
  return {
    year: q.year ?? null,
    colleges: rows,
    university: {
      readiness: uniReadiness.total,
      placement: {
        pool: uniPlacement.pool,
        placed: uniPlacement.final.placed,
        placedPct: uniPlacement.final.placedPct,
        medianCtc: uniPlacement.final.pay.median,
        recruiters: uniPlacement.final.recruiters,
        internships: uniPlacement.internship.placed,
      },
      interviews: await interviews(uniIds),
      gaps: topGaps(uniSkills),
    },
    areaLabels: uniReadiness.areaLabels,
    readyAt: uniReadiness.readyAt,
  };
}
