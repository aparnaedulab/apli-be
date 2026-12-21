import { Router } from 'express';
import { CompanyStatus, RunStatus, WorkSimulationStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { homeText } from './homeAdmin.js';

/**
 * Everything the public home page shows about what is on Apli.ai, straight
 * from the database: the companies with live simulations, the simulations
 * themselves, what students said, and a few honest totals.
 *
 * Nothing here can identify a student. Reviews appear only when the student
 * ticked "show this on the home page" and the platform team approved them, and are signed with a course and year,
 * never a name. Totals are counts across the whole platform.
 */

const LIVE = { status: WorkSimulationStatus.LIVE, company: { status: CompanyStatus.VERIFIED } } as const;
const LEVEL = { BEGINNER: 'Beginner', INTERMEDIATE: 'Intermediate', ADVANCED: 'Advanced' } as const;
const FINISHED: RunStatus[] = [RunStatus.COMPLETED];
const GOING: RunStatus[] = [RunStatus.ACTIVE, RunStatus.IN_REVIEW, RunStatus.NEEDS_WORK];

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** The letters on a company's tile when it has no logo: "Tata Group" -> "TG", "Infosys" -> "IN". */
export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s&]/gu, ' ').split(/\s+/).filter((w) => w && w !== '&');
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

/** One of the page's four tile colours, the same for a company every time. */
export function toneOf(name: string): 'blue' | 'green' | 'orange' | 'violet' {
  let h = 0;
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (['blue', 'green', 'orange', 'violet'] as const)[h % 4]!;
}

/** "B.Tech Computer · class of 2027", from what the student gave. */
function signedAs(c: { course: string | null; specialisation: string | null; graduationYear: number | null }): string {
  const course = [c.course, c.specialisation].filter(Boolean).join(' ');
  return [course || 'Student', c.graduationYear ? `class of ${c.graduationYear}` : null].filter(Boolean).join(' · ');
}

export async function landing() {
  const sims = await prisma.workSimulation.findMany({
    where: LIVE,
    orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
    select: {
      id: true,
      slug: true,
      title: true,
      summary: true,
      field: true,
      level: true,
      hours: true,
      skills: true,
      company: { select: { id: true, name: true, logoUrl: true, industry: { select: { name: true } }, industryOther: true } },
      tasks: { select: { title: true }, orderBy: { position: 'asc' } },
      _count: { select: { runs: true } },
    },
  });

  const simulations = sims.map((s) => ({
    slug: s.slug,
    title: s.title,
    field: s.field,
    level: LEVEL[s.level],
    hours: s.hours,
    tasks: s.tasks.length,
    skills: strings(s.skills).slice(0, 3),
    company: s.company.name,
    logoUrl: s.company.logoUrl,
    tile: initials(s.company.name),
    tone: toneOf(s.company.name),
  }));

  // One card per company, in the order its newest simulation went live.
  const companies = new Map<string, {
    name: string; logoUrl: string | null; tile: string; tone: ReturnType<typeof toneOf>;
    sector: string | null; simulations: number; fields: string[]; line: string;
  }>();
  for (const s of sims) {
    const c = s.company;
    const seen = companies.get(c.id);
    if (seen) {
      seen.simulations += 1;
      if (!seen.fields.includes(s.field)) seen.fields.push(s.field);
      continue;
    }
    companies.set(c.id, {
      name: c.name,
      logoUrl: c.logoUrl,
      tile: initials(c.name),
      tone: toneOf(c.name),
      sector: c.industry?.name ?? c.industryOther ?? null,
      simulations: 1,
      fields: [s.field],
      line: s.summary.split(/(?<=[.!?])\s/)[0]!.slice(0, 160),
    });
  }

  // The hero plays through the simulation most students have started.
  const top = [...sims].sort((a, b) => b._count.runs - a._count.runs)[0];
  const hero = top
    ? {
        title: top.title,
        company: top.company.name,
        tile: initials(top.company.name),
        tone: toneOf(top.company.name),
        field: top.field,
        hours: top.hours,
        tasks: top.tasks.slice(0, 3).map((t) => t.title),
        taskCount: top.tasks.length,
      }
    : null;

  const liveIds = sims.map((s) => s.id);
  const [reviews, started, finished, shared, students, finishedBy, goingBy, finishedByField] = await Promise.all([
    prisma.workSimulationReview.findMany({
      where: { onHomePage: true, homeStatus: 'APPROVED', stars: { gte: 4 }, comment: { not: null }, run: { simulationId: { in: liveIds } } },
      orderBy: { createdAt: 'desc' },
      take: 12,
      select: {
        stars: true,
        comment: true,
        run: {
          select: {
            simulation: { select: { title: true } },
            candidate: { select: { course: true, specialisation: true, graduationYear: true } },
          },
        },
      },
    }),
    prisma.workSimulationRun.count(),
    prisma.workSimulationRun.count({ where: { status: { in: FINISHED } } }),
    prisma.workSimulationShare.count(),
    prisma.candidate.count(),
    prisma.workSimulationRun.findMany({ where: { status: { in: FINISHED } }, distinct: ['candidateId'], select: { candidateId: true } }),
    prisma.workSimulationRun.findMany({ where: { status: { in: GOING } }, distinct: ['candidateId'], select: { candidateId: true } }),
    prisma.workSimulationRun.groupBy({ by: ['simulationId'], where: { status: { in: FINISHED } }, _count: true }),
  ]);

  const done = new Set(finishedBy.map((r) => r.candidateId));
  const going = new Set(goingBy.map((r) => r.candidateId).filter((id) => !done.has(id)));
  const fieldOf = new Map(sims.map((s) => [s.id, s.field]));
  const byField = new Map<string, number>();
  for (const g of finishedByField) {
    const f = fieldOf.get(g.simulationId);
    if (f) byField.set(f, (byField.get(f) ?? 0) + g._count);
  }
  const topField = [...byField.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? simulations[0]?.field ?? null;
  const hours = simulations.map((s) => s.hours);

  return {
    companies: [...companies.values()],
    simulations,
    hero,
    reviews: reviews.map((r) => ({
      stars: r.stars,
      quote: r.comment!,
      who: signedAs(r.run.candidate),
      on: r.run.simulation.title,
    })),
    hours: hours.length ? { min: Math.min(...hours), max: Math.max(...hours) } : null,
    totals: {
      started,
      finished,
      shared,
      students,
      studentsFinished: done.size,
      studentsGoing: going.size,
      studentsNotStarted: Math.max(0, students - done.size - going.size),
      topField,
    },
  };
}

export const landingRouter = Router();

/** GET /api/public/landing - what the home page shows. Public, and cached briefly. */
landingRouter.get(
  '/landing',
  asyncHandler(async (_req, res) => {
    res.set('Cache-Control', 'public, max-age=120');
    const [data, text] = await Promise.all([landing(), homeText()]);
    res.json({ ...data, text });
  }),
);
