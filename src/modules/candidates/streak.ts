import { prisma } from '../../lib/prisma.js';

/**
 * Private streaks: the days a student practised, from rows that already exist.
 *
 * The same two rules as badges. Nothing is stored that the record does not
 * already say: a "day practised" is a day with an answered question, a lesson
 * finished, a mock-interview answer, a simulation task handed in or the
 * starting test finished. And nothing is comparative: no points, no ranking,
 * and nobody but the student sees it. A company never does.
 *
 * Days are counted in India Standard Time, so an answer at 11:30 pm counts for
 * that evening and not, by the server's clock, the next morning.
 */

const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

/** The IST calendar day of a moment, as YYYY-MM-DD. */
export function dayOf(d: Date): string {
  return new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
}

function shift(day: string, by: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + by * DAY_MS).toISOString().slice(0, 10);
}

export interface StreakView {
  /** Days in a row up to today, or up to yesterday while today is still open. */
  current: number;
  longest: number;
  practisedToday: boolean;
  /** Practised yesterday but not yet today: today keeps the run going. */
  keepGoing: boolean;
  totalDays: number;
  /** Monday to Sunday of this week. */
  week: { date: string; label: string; practised: boolean; future: boolean }[];
  weekDone: number;
  goal: number | null;
}

/** Pure: the streak from a set of practised days and today's date. */
export function streakFrom(days: Set<string>, today: string, goal: number | null): StreakView {
  const practisedToday = days.has(today);
  let current = 0;
  for (let d = practisedToday ? today : shift(today, -1); days.has(d); d = shift(d, -1)) current++;

  let longest = 0;
  for (const d of days) {
    if (days.has(shift(d, -1))) continue; // not the start of a run
    let n = 0;
    for (let x = d; days.has(x); x = shift(x, 1)) n++;
    longest = Math.max(longest, n);
  }

  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
  const monday = shift(today, -weekday);
  const LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const week = LABELS.map((label, i) => {
    const date = shift(monday, i);
    return { date, label, practised: days.has(date), future: date > today };
  });

  return {
    current,
    longest,
    practisedToday,
    keepGoing: !practisedToday && current > 0,
    totalDays: days.size,
    week,
    weekDone: week.filter((d) => d.practised).length,
    goal,
  };
}

/** Every day this student did some practice, from what is already recorded. */
async function practisedDays(candidateId: string): Promise<Set<string>> {
  const [aptitude, soft, mock, lessons, baseline, sims, checks] = await Promise.all([
    prisma.aptitudeAttempt.findMany({ where: { candidateId }, select: { createdAt: true } }),
    prisma.softSkillAttempt.findMany({ where: { candidateId }, select: { createdAt: true } }),
    prisma.mockAnswer.findMany({ where: { session: { candidateId } }, select: { createdAt: true } }),
    prisma.learnProgress.findMany({ where: { candidateId, completedAt: { not: null } }, select: { completedAt: true } }),
    prisma.baselineAttempt.findMany({ where: { candidateId, finishedAt: { not: null } }, select: { finishedAt: true } }),
    prisma.simulationSubmission.findMany({ where: { enrolment: { candidateId } }, select: { submittedAt: true } }),
    prisma.workSimulationCheckAttempt.findMany({ where: { run: { candidateId } }, select: { createdAt: true } }),
  ]);
  const all: (Date | null)[] = [
    ...aptitude.map((r) => r.createdAt),
    ...soft.map((r) => r.createdAt),
    ...mock.map((r) => r.createdAt),
    ...lessons.map((r) => r.completedAt),
    ...baseline.map((r) => r.finishedAt),
    ...sims.map((r) => r.submittedAt),
    ...checks.map((r) => r.createdAt),
  ];
  return new Set(all.filter((d): d is Date => d !== null).map(dayOf));
}

/**
 * The days each of many students practised since a moment, from the same
 * rows. For a college's engagement view, which shows groups and never a
 * student's own days.
 */
export async function practisedDaysMany(candidateIds: string[], since: Date): Promise<Map<string, Set<string>>> {
  const out = new Map(candidateIds.map((id) => [id, new Set<string>()]));
  if (candidateIds.length === 0) return out;
  const ids = { in: candidateIds };
  const [aptitude, soft, mock, lessons, baseline, sims, checks] = await Promise.all([
    prisma.aptitudeAttempt.findMany({ where: { candidateId: ids, createdAt: { gte: since } }, select: { candidateId: true, createdAt: true } }),
    prisma.softSkillAttempt.findMany({ where: { candidateId: ids, createdAt: { gte: since } }, select: { candidateId: true, createdAt: true } }),
    prisma.mockAnswer.findMany({ where: { session: { candidateId: ids }, createdAt: { gte: since } }, select: { createdAt: true, session: { select: { candidateId: true } } } }),
    prisma.learnProgress.findMany({ where: { candidateId: ids, completedAt: { gte: since } }, select: { candidateId: true, completedAt: true } }),
    prisma.baselineAttempt.findMany({ where: { candidateId: ids, finishedAt: { gte: since } }, select: { candidateId: true, finishedAt: true } }),
    prisma.simulationSubmission.findMany({ where: { enrolment: { candidateId: ids }, submittedAt: { gte: since } }, select: { submittedAt: true, enrolment: { select: { candidateId: true } } } }),
    prisma.workSimulationCheckAttempt.findMany({ where: { run: { candidateId: ids }, createdAt: { gte: since } }, select: { createdAt: true, run: { select: { candidateId: true } } } }),
  ]);
  const add = (id: string, d: Date | null) => d && out.get(id)?.add(dayOf(d));
  for (const r of aptitude) add(r.candidateId, r.createdAt);
  for (const r of soft) add(r.candidateId, r.createdAt);
  for (const r of mock) add(r.session.candidateId, r.createdAt);
  for (const r of lessons) add(r.candidateId, r.completedAt);
  for (const r of baseline) add(r.candidateId, r.finishedAt);
  for (const r of sims) add(r.enrolment.candidateId, r.submittedAt);
  for (const r of checks) add(r.run.candidateId, r.createdAt);
  return out;
}

export async function streakFor(candidateId: string, now = new Date()): Promise<StreakView> {
  const [days, c] = await Promise.all([
    practisedDays(candidateId),
    prisma.candidate.findUnique({ where: { id: candidateId }, select: { practiceGoalDays: true } }),
  ]);
  return streakFrom(days, dayOf(now), c?.practiceGoalDays ?? null);
}

export async function setGoal(candidateId: string, days: number | null): Promise<void> {
  await prisma.candidate.update({ where: { id: candidateId }, data: { practiceGoalDays: days } });
}
