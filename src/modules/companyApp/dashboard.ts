import { ApplicationStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import type { Access } from '../company/memberAccess.js';

const DAY = 86_400_000;
/** Weeks drawn on the overview's activity chart. */
export const WEEKS = 8;

/** Where an application stands now, in the order hiring moves. Anyone turned down or gone is in the last. */
export const STAGES = [
  { key: 'fresh', statuses: [ApplicationStatus.APPLIED, ApplicationStatus.UNDER_REVIEW] },
  { key: 'shortlisted', statuses: [ApplicationStatus.SHORTLISTED] },
  { key: 'interviewing', statuses: [ApplicationStatus.IN_ROUND, ApplicationStatus.WAITLISTED] },
  { key: 'offered', statuses: [ApplicationStatus.OFFERED] },
  { key: 'joined', statuses: [ApplicationStatus.ACCEPTED, ApplicationStatus.HIRED] },
  { key: 'out', statuses: [ApplicationStatus.REJECTED, ApplicationStatus.DECLINED, ApplicationStatus.WITHDRAWN] },
] as const;
export type StageKey = (typeof STAGES)[number]['key'];

/**
 * The overview's pictures: what happened week by week, where every applicant
 * stands, and what falls due in the next seven days. Each part comes only from
 * an area this person can open; the rest is left empty.
 */
export async function dashboard(companyId: string, access: Access) {
  const may = (a: keyof Access) => access[a] !== 'none';
  const now = Date.now();
  const since = new Date(now - WEEKS * 7 * DAY);
  const soon = new Date(now + 7 * DAY);

  const [applied, handedIn, started, opens, slots, offers, closing] = await Promise.all([
    may('jobs') ? prisma.application.findMany({ where: { job: { companyId } }, select: { status: true, appliedAt: true } }) : [],
    may('work')
      ? prisma.workSimulationRun.findMany({ where: { simulation: { companyId }, submittedAt: { gte: since } }, select: { submittedAt: true } })
      : [],
    may('simulations')
      ? prisma.workSimulationRun.findMany({ where: { simulation: { companyId }, startedAt: { gte: since } }, select: { startedAt: true } })
      : [],
    Promise.all([
      may('jobs') ? prisma.jobOpen.count({ where: { job: { companyId }, firstAt: { gte: new Date(now - 7 * DAY) } } }) : 0,
      may('simulations') ? prisma.workSimulationOpen.count({ where: { simulation: { companyId }, firstAt: { gte: new Date(now - 7 * DAY) } } }) : 0,
    ]),
    may('interviews')
      ? prisma.interviewSlot.findMany({
          where: { startsAt: { gte: new Date(now), lt: soon }, invite: { companyId, status: { in: ['PENDING', 'ACCEPTED'] } } },
          orderBy: { startsAt: 'asc' },
          select: {
            startsAt: true,
            roundOrder: true,
            isOnline: true,
            invite: {
              select: {
                id: true,
                role: true,
                candidate: { select: { user: { select: { fullName: true } } } },
                process: { select: { rounds: { select: { order: true, name: true } } } },
              },
            },
          },
        })
      : [],
    may('offers')
      ? prisma.internshipOffer.findMany({
          where: { companyId, status: 'SENT', respondBy: { gte: new Date(new Date(now).toISOString().slice(0, 10)), lt: soon } },
          orderBy: { respondBy: 'asc' },
          select: { id: true, role: true, respondBy: true, candidate: { select: { user: { select: { fullName: true } } } } },
        })
      : [],
    may('jobs')
      ? prisma.job.findMany({
          where: { companyId, status: 'PUBLISHED', deadline: { gte: new Date(now), lt: soon } },
          orderBy: { deadline: 'asc' },
          select: { id: true, title: true, deadline: true, _count: { select: { applications: true } } },
        })
      : [],
  ]);

  /** Rolling weeks ending now, oldest first, so the last one is "this week". */
  const weeks = Array.from({ length: WEEKS }, (_, i) => {
    const from = now - (WEEKS - i) * 7 * DAY;
    const within = (d: Date | null) => d !== null && d.getTime() >= from && d.getTime() < from + 7 * DAY;
    return {
      from: new Date(from).toISOString(),
      applied: applied.filter((a) => within(a.appliedAt)).length,
      handedIn: handedIn.filter((r) => within(r.submittedAt)).length,
      started: started.filter((r) => within(r.startedAt)).length,
    };
  });

  const stages = Object.fromEntries(
    STAGES.map((s) => [s.key, applied.filter((a) => (s.statuses as readonly ApplicationStatus[]).includes(a.status)).length]),
  ) as Record<StageKey, number>;

  const comingUp = [
    ...slots.map((s) => ({
      kind: 'interview' as const,
      at: s.startsAt.toISOString(),
      title: s.invite.candidate.user.fullName,
      line: `${s.invite.process.rounds.find((r) => r.order === s.roundOrder)?.name ?? 'Interview'} · ${s.invite.role}${s.isOnline ? ' · online' : ''}`,
      to: `/company/interviews/invites/${s.invite.id}`,
    })),
    ...offers.map((o) => ({
      kind: 'offer' as const,
      at: o.respondBy.toISOString(),
      title: o.candidate.user.fullName,
      line: `Offer for ${o.role}: last day to answer`,
      to: '/company/offers',
    })),
    ...closing.map((j) => ({
      kind: 'deadline' as const,
      at: j.deadline.toISOString(),
      title: j.title,
      line: `${j._count.applications} applied so far`,
      to: `/company/jobs/${j.id}`,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  return {
    weeks,
    stages: may('jobs') ? stages : null,
    applicants: applied.length,
    openedThisWeek: opens[0] + opens[1],
    comingUp,
  };
}
