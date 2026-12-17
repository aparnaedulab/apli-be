import { RunStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { reviewItems } from '../studentApp/studentApp.service.js';

/**
 * What a company wants to know about its simulations at a glance: who looks,
 * who starts, where they stop, and the work each student handed in with the
 * facts that help decide on it.
 */

const DAY = 86_400_000;
/** Working, but nothing done for this long: probably stopped. The analytics use the same. */
export const QUIET_AFTER = 14 * DAY;

/** Keeps that a student opened a simulation. Once each: coming back does not make it two people. */
export async function noteSimulationOpened(slug: string, candidateId: string): Promise<void> {
  const sim = await prisma.workSimulation.findUnique({ where: { slug }, select: { id: true } });
  if (sim) await prisma.workSimulationOpen.createMany({ data: [{ simulationId: sim.id, candidateId }], skipDuplicates: true });
}

/** How many opened each simulation. Everyone who started is counted too: they opened it, kept at the time or not. */
export async function simulationOpens(ids: string[]) {
  const [opens, runs] = await Promise.all([
    prisma.workSimulationOpen.findMany({ where: { simulationId: { in: ids } }, select: { simulationId: true, candidateId: true, firstAt: true } }),
    prisma.workSimulationRun.findMany({ where: { simulationId: { in: ids } }, select: { simulationId: true, candidateId: true } }),
  ]);
  const since = new Date(Date.now() - 7 * DAY);
  return new Map(
    ids.map((id) => {
      const mine = opens.filter((o) => o.simulationId === id);
      const everyone = new Set([...mine, ...runs.filter((r) => r.simulationId === id)].map((o) => o.candidateId));
      return [id, { opened: everyone.size, openedThisWeek: mine.filter((o) => o.firstAt >= since).length }] as const;
    }),
  );
}

interface RunAt {
  status: RunStatus;
  lastActiveAt: Date;
  done: { taskId: string }[];
}

/** Who gave up, or went quiet, and the task most of them never handed in. */
export function stoppedAt(runs: RunAt[], tasks: { id: string; position: number; title: string }[]) {
  const quietBefore = new Date(Date.now() - QUIET_AFTER);
  const gone = runs.filter((r) => r.status === RunStatus.LEFT || (r.status === RunStatus.ACTIVE && r.lastActiveAt < quietBefore));
  const at = tasks
    .map((t) => ({
      position: t.position,
      title: t.title,
      count: gone.filter((r) => tasks.find((x) => !r.done.some((d) => d.taskId === x.id))?.id === t.id).length,
    }))
    .sort((a, b) => b.count - a.count)[0];
  return { count: gone.length, at: at && at.count > 0 ? at : null };
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};
const daysBetween = (a: Date, b: Date) => Math.max(0, Math.round((b.getTime() - a.getTime()) / DAY));
const plain = (t: string) => t.toLowerCase().replace(/\s+/g, ' ').trim();
/** Shorter than this, two honest answers can easily be the same. */
const LONG_ENOUGH = 80;

/**
 * Everything handed in on this company's simulations: what waits for its
 * decision, what it sent back and what it approved. Work sent back is listed
 * without its tasks - it is being changed, so it is no longer their answer.
 */
export async function workDesk(companyId: string) {
  const runs = await prisma.workSimulationRun.findMany({
    where: { simulation: { companyId }, status: { in: [RunStatus.IN_REVIEW, RunStatus.NEEDS_WORK, RunStatus.COMPLETED] } },
    orderBy: { submittedAt: 'asc' },
    select: {
      id: true,
      status: true,
      startedAt: true,
      submittedAt: true,
      completedAt: true,
      certificateCode: true,
      reviewNote: true,
      simulationId: true,
      simulation: { select: { title: true } },
      candidate: {
        select: {
          id: true,
          otherCollege: true,
          college: { select: { name: true } },
          listing: { select: { name: true } },
          user: { select: { fullName: true, email: true } },
        },
      },
      checks: { select: { score: true, total: true, revealedAt: true } },
      attempts: { where: { number: 1 }, select: { score: true, total: true } },
    },
  });
  /** Work approved before hand-in dates were kept has only the day it was approved. */
  const sentOn = (r: (typeof runs)[number]) => r.submittedAt ?? r.completedAt ?? r.startedAt;
  const simIds = [...new Set(runs.map((r) => r.simulationId))];
  const [items, answers] = await Promise.all([
    reviewItems({ id: { in: runs.filter((r) => r.status !== RunStatus.NEEDS_WORK).map((r) => r.id) } }),
    // Everyone's, whatever state they are in, to notice the same words handed in twice.
    prisma.workSimulationTaskDone.findMany({
      where: { run: { simulationId: { in: simIds } }, answer: { not: null } },
      select: { runId: true, taskId: true, answer: true },
    }),
  ]);
  const itemOf = new Map(items.map((i) => [i.runId, i]));
  const saidBy = new Map<string, Set<string>>();
  const key = (taskId: string, answer: string) => `${taskId}|${plain(answer)}`;
  for (const a of answers) {
    if (plain(a.answer!).length < LONG_ENOUGH) continue;
    const k = key(a.taskId, a.answer!);
    saidBy.set(k, (saidBy.get(k) ?? new Set()).add(a.runId));
  }
  const sum = (xs: { score: number; total: number }[]) => {
    const total = xs.reduce((n, x) => n + x.total, 0);
    return total ? { score: xs.reduce((n, x) => n + x.score, 0), total } : null;
  };

  return runs.map((r) => {
    const item = itemOf.get(r.id) ?? null;
    const others = runs.filter((x) => x.simulationId === r.simulationId && x.id !== r.id).map((x) => daysBetween(x.startedAt, sentOn(x)));
    return {
      runId: r.id,
      status: r.status,
      simulation: { id: r.simulationId, title: r.simulation.title },
      student: {
        id: r.candidate.id,
        name: r.candidate.user.fullName,
        email: r.candidate.user.email,
        college: r.candidate.college?.name ?? r.candidate.listing?.name ?? r.candidate.otherCollege ?? null,
      },
      submittedAt: sentOn(r),
      completedAt: r.completedAt,
      certificateCode: r.certificateCode,
      /** What the company last told them. On work waiting again, what they were asked to change. */
      reviewNote: r.reviewNote,
      tests: sum(r.checks),
      firstTry: sum(r.attempts),
      testsTaken: r.checks.length,
      sawAnswers: r.checks.filter((c) => c.revealedAt).length,
      /** From starting to handing in, and what is usual. A usual needs a few others to mean anything. */
      days: daysBetween(r.startedAt, sentOn(r)),
      usualDays: others.length >= 3 ? Math.round(median(others)) : null,
      /** Tasks answered in the same words as another student. Who that was is not said. */
      sameAsAnother: (item?.tasks ?? [])
        .filter((t) => t.answer && (saidBy.get(key(t.id, t.answer))?.size ?? 0) > 1)
        .map((t) => t.title),
      work: item,
    };
  });
}
