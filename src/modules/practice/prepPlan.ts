import { prisma } from '../../lib/prisma.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { percent, sectionName, type SectionTally } from '../baseline/baseline.score.js';

/**
 * A student's own 60 to 90-day plan, built from their starting test.
 *
 * Three phases: first the foundations in their two weakest sections, then
 * timed practice and mock tests, then interviews and applying. Each week has
 * a few tasks, each linked to the page where it is done, and the student
 * ticks them off. The plan is theirs alone: nobody else sees it or how far
 * along they are.
 *
 * Built by rules, not by AI, so the same test always gives the same plan and
 * it works with no network.
 */

export const PLAN_LENGTHS = [60, 75, 90] as const;
export type PlanLength = (typeof PLAN_LENGTHS)[number];

export interface Basis {
  /** The starting test's sections, weakest first. Empty when it was not taken. */
  sections: { section: string; percent: number }[];
  /** The starting test's overall percent, if taken. */
  overall: number | null;
}

export interface PlanTask {
  key: string;
  title: string;
  why: string;
  to: string;
}

export interface PlanWeek {
  week: number;
  phase: 'foundations' | 'practice' | 'interviews';
  focus: string;
  tasks: PlanTask[];
}

export const PHASE_LABELS: Record<PlanWeek['phase'], string> = {
  foundations: 'Foundations',
  practice: 'Timed practice',
  interviews: 'Interviews and applying',
};

type Area = 'quant' | 'reasoning' | 'verbal' | 'subject';

/** What a section of the starting test is about, from its name. */
export function areaOf(section: string): Area {
  const s = section.toLowerCase();
  if (/quant|math|numer|arith|data interp/.test(s)) return 'quant';
  if (/reason|logic|puzzle|analytical/.test(s)) return 'reasoning';
  if (/verbal|english|language|grammar|reading|comprehension|communication/.test(s)) return 'verbal';
  return 'subject';
}

const AREA_WORDS: Record<Area, string> = {
  quant: 'quantitative aptitude',
  reasoning: 'logical reasoning',
  verbal: 'verbal ability',
  subject: 'your subject',
};

/** A task to build up one area, varied by how far into the foundations it is. */
function buildTask(area: Area, section: string, round: number): Omit<PlanTask, 'key'> {
  const name = section || AREA_WORDS[area];
  if (area === 'subject') {
    return round === 0
      ? { title: `Revise the basics of ${name}`, why: 'Go through one Learn course or your notes on the topics the test caught you on.', to: '/student/learn' }
      : { title: `Take a mock test covering ${name}`, why: 'See which topics still lose you marks, and revise those next.', to: '/student/mock-tests' };
  }
  return round === 0
    ? { title: `Practise ${name}: 20 questions, topic by topic`, why: 'Start with the topics you got wrong in the starting test. Accuracy first, speed later.', to: '/student/practice' }
    : { title: `Practise ${name}: 30 questions on your weak topics`, why: 'Your practice page lists your weakest topics. Clear one or two.', to: '/student/practice' };
}

/** Pure: the weeks of a plan of this many days, from what the starting test showed. */
export function buildPlan(days: PlanLength, basis: Basis): PlanWeek[] {
  const weeks = Math.ceil(days / 7);
  const foundations = Math.max(2, Math.round(weeks * 0.4));
  const interviews = Math.max(2, Math.round(weeks * 0.25));
  const practice = weeks - foundations - interviews;

  // The two weakest sections; with no test, the usual three aptitude areas in turn.
  const weak = basis.sections.length
    ? basis.sections.slice(0, 2).map((s) => ({ section: s.section, area: areaOf(s.section) }))
    : [
        { section: '', area: 'quant' as Area },
        { section: '', area: 'reasoning' as Area },
        { section: '', area: 'verbal' as Area },
      ];

  const out: PlanWeek[] = [];
  for (let w = 1; w <= weeks; w++) {
    const tasks: Omit<PlanTask, 'key'>[] = [];
    let phase: PlanWeek['phase'];
    let focus: string;

    if (w <= foundations) {
      phase = 'foundations';
      const target = weak[(w - 1) % weak.length]!;
      const round = Math.floor((w - 1) / weak.length) % 2;
      focus = target.section || AREA_WORDS[target.area];
      tasks.push(buildTask(target.area, target.section, round));
      tasks.push({ title: 'Redo the questions you got wrong', why: 'Review mode brings back each wrong answer until you get it right.', to: '/student/practice?mode=REVIEW' });
      if (w === 1) tasks.push({ title: 'Fill in your profile and skills', why: 'Companies see it when you apply, and your readiness for each role uses your skills.', to: '/student/profile' });
      else if (w === 2) tasks.push({ title: 'Start one Learn course on communication', why: 'Every round after the first test is about how you explain yourself.', to: '/student/learn' });
      else tasks.push({ title: 'Read one company simulation brief', why: 'Pick a company you want to work for and see what its work is like.', to: '/student/simulations' });
    } else if (w <= foundations + practice) {
      phase = 'practice';
      const n = w - foundations;
      focus = n % 2 === 1 ? 'Timed tests' : 'Real work';
      tasks.push({ title: 'Take a timed aptitude test', why: 'Twenty questions in twenty minutes, like a real first round.', to: '/student/practice?mode=MIXED' });
      if (n % 2 === 1) tasks.push({ title: 'Take a mock test in your stream', why: 'Compare it with your last one on your progress page.', to: '/student/mock-tests' });
      else tasks.push({ title: 'Work through a simulation task', why: 'Real tasks from companies; finishing one earns a certificate.', to: '/student/simulations' });
      tasks.push({ title: 'Redo the questions you got wrong', why: 'Clear your review list before the week ends.', to: '/student/practice?mode=REVIEW' });
      if (n === 1) tasks.push({ title: 'Build your resume', why: 'One page, your best work first. You will tune it for each role later.', to: '/student/resume' });
    } else {
      phase = 'interviews';
      const n = w - foundations - practice;
      focus = n === 1 ? 'Speaking up' : n === interviews ? 'Applying' : 'Interviews';
      tasks.push({ title: 'Practise a group discussion', why: 'Come in early, build on what others say, and sum up.', to: '/student/gd' });
      tasks.push({ title: 'Practise a mock interview', why: 'Answer out loud. The second go is always better than the first.', to: '/student/interview' });
      if (n === 1) tasks.push({ title: 'Check your readiness', why: 'See which areas are still weakest, and spend your last weeks there.', to: '/student/prepare' });
      else tasks.push({ title: 'Apply to two roles you are ready for', why: 'Each job page shows how ready you are for its rounds before you apply.', to: '/student/jobs' });
      if (n === interviews) tasks.push({ title: 'Take the timed aptitude test once more', why: 'Compare it with where you started.', to: '/student/practice?mode=MIXED' });
    }

    out.push({ week: w, phase, focus, tasks: tasks.map((t, i) => ({ ...t, key: `w${w}-${i + 1}` })) });
  }
  return out;
}

/** The starting test's result, weakest section first, for building a plan. */
export async function basisFor(candidateId: string): Promise<Basis> {
  const go = await prisma.baselineAttempt.findFirst({
    where: { candidateId, status: 'COMPLETED', test: { kind: 'STARTING' } },
    orderBy: { number: 'asc' },
    select: { score: true, total: true, sections: true },
  });
  if (!go) return { sections: [], overall: null };
  const sections = Object.entries((go.sections ?? {}) as SectionTally)
    .filter(([, t]) => t.total > 0)
    .map(([key, t]) => ({ section: sectionName(key), percent: percent(t.correct, t.total) ?? 0 }))
    .sort((a, b) => a.percent - b.percent || a.section.localeCompare(b.section));
  return { sections, overall: percent(go.score ?? 0, go.total ?? 0) };
}

const strings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** The plan as the student sees it: every week, which one they are in, and what is ticked. */
export async function planView(candidateId: string, now = new Date()) {
  const [plan, starting] = await Promise.all([
    prisma.prepPlan.findUnique({ where: { candidateId } }),
    basisFor(candidateId),
  ]);
  if (!plan) return { plan: null, startingTaken: starting.sections.length > 0 };

  const basis = plan.basis as unknown as Basis;
  const weeks = buildPlan(plan.days as PlanLength, basis);
  const done = new Set(strings(plan.done));
  const day = Math.floor((now.getTime() - plan.startedAt.getTime()) / 86_400_000);
  const current = Math.min(weeks.length, Math.max(1, Math.floor(day / 7) + 1));
  const all = weeks.flatMap((w) => w.tasks);

  return {
    startingTaken: starting.sections.length > 0,
    plan: {
      days: plan.days,
      startedAt: plan.startedAt,
      endsAt: new Date(plan.startedAt.getTime() + plan.days * 86_400_000),
      basis,
      currentWeek: current,
      over: day >= plan.days,
      doneCount: all.filter((t) => done.has(t.key)).length,
      taskCount: all.length,
      weeks: weeks.map((w) => ({
        ...w,
        phaseLabel: PHASE_LABELS[w.phase],
        tasks: w.tasks.map((t) => ({ ...t, done: done.has(t.key) })),
      })),
    },
  };
}

/** Start a plan, or start again: a new plan replaces the old one and its ticks. */
export async function startPlan(candidateId: string, days: number) {
  if (!(PLAN_LENGTHS as readonly number[]).includes(days)) throw badRequest('A plan is 60, 75 or 90 days.');
  const basis = await basisFor(candidateId);
  const data = { days, basis: basis as unknown as object, done: [], startedAt: new Date() };
  await prisma.prepPlan.upsert({ where: { candidateId }, create: { candidateId, ...data }, update: data });
  return planView(candidateId);
}

/** Tick a task, or untick it. */
export async function tickTask(candidateId: string, key: string, on: boolean) {
  const plan = await prisma.prepPlan.findUnique({ where: { candidateId } });
  if (!plan) throw notFound('You have no plan yet.');
  const keys = new Set(buildPlan(plan.days as PlanLength, plan.basis as unknown as Basis).flatMap((w) => w.tasks.map((t) => t.key)));
  if (!keys.has(key)) throw notFound('There is no such task in your plan.');
  const done = new Set(strings(plan.done));
  if (on) done.add(key);
  else done.delete(key);
  await prisma.prepPlan.update({ where: { candidateId }, data: { done: [...done] } });
  return planView(candidateId);
}

export async function dropPlan(candidateId: string) {
  await prisma.prepPlan.deleteMany({ where: { candidateId } });
  return planView(candidateId);
}
