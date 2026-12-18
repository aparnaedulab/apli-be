import { ApplicationStatus, RunStatus, type Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { notFound } from '../../lib/errors.js';
import type { Access } from '../company/memberAccess.js';
import { reviewItems } from '../studentApp/studentApp.service.js';
import { sentTests } from './companyApp.service.js';
import { listInvitesForCompany } from './interviewInvite.service.js';
import { companyOffers } from './offers.js';

/**
 * The students a company deals with, as people: everything one student has
 * brought to the company in one place, and what needs doing today.
 *
 * Only what the student showed it. Somebody part way through a simulation
 * who has not handed in, shared or sent a test stays unnamed, the same rule
 * the analytics follow.
 */

/** Work a student has put in front of this company. */
const shownTo = (companyId: string): Prisma.WorkSimulationRunWhereInput => ({
  OR: [
    { simulation: { companyId }, OR: [{ submittedAt: { not: null } }, { status: RunStatus.COMPLETED }] },
    { shares: { some: { companyId } } },
    { simulation: { companyId }, attempts: { some: { sentAt: { not: null } } } },
  ],
});

async function shownRuns(companyId: string, candidateId?: string) {
  const runs = await prisma.workSimulationRun.findMany({
    where: { ...shownTo(companyId), ...(candidateId ? { candidateId } : {}) },
    orderBy: { lastActiveAt: 'desc' },
    select: {
      id: true,
      candidateId: true,
      status: true,
      submittedAt: true,
      completedAt: true,
      certificateCode: true,
      reviewNote: true,
      simulation: { select: { title: true, companyId: true, company: { select: { name: true } } } },
      shares: { where: { companyId }, select: { createdAt: true } },
      checks: { select: { score: true, total: true } },
      attempts: {
        where: { sentAt: { not: null } },
        orderBy: { number: 'asc' },
        select: { taskId: true, pageId: true, score: true, total: true },
      },
    },
  });
  return runs.map((r) => {
    const own = r.simulation.companyId === companyId;
    const handedIn = own && (r.submittedAt !== null || r.status === RunStatus.COMPLETED);
    const shared = r.shares.length > 0;
    // Handed in: how they did overall. Only tests sent: the latest of each one sent.
    const marks = !own
      ? []
      : handedIn || shared
        ? r.checks
        : [...new Map(r.attempts.map((a) => [`${a.taskId}/${a.pageId}`, a])).values()];
    const total = marks.reduce((n, m) => n + m.total, 0);
    return {
      runId: r.id,
      candidateId: r.candidateId,
      simulation: r.simulation.title,
      /** Set when the work was done for another company and shared with this one. */
      company: own ? null : r.simulation.company.name,
      status: r.status,
      handedIn,
      shared,
      submittedAt: r.submittedAt,
      completedAt: r.completedAt,
      certificateCode: r.certificateCode,
      reviewNote: own ? r.reviewNote : null,
      score: total ? marks.reduce((n, m) => n + m.score, 0) : null,
      total: total || null,
    };
  });
}

export type ShownWork = Awaited<ReturnType<typeof shownRuns>>[number];

/** Each student's work in a line or two, to put beside their name in a list. */
export async function workByStudent(companyId: string) {
  return (await shownRuns(companyId)).map(({ runId, candidateId, simulation, company, status, score, total }) => ({
    runId,
    candidateId,
    simulation,
    company,
    status,
    score,
    total,
  }));
}

/**
 * One student: who they are, the jobs they applied for, their work, their
 * interviews and offers. Each part only for somebody who may open that area,
 * and the student only when one of those parts has something in it.
 */
export async function companyStudent(companyId: string, candidateId: string, access: Access) {
  const may = (a: keyof Access) => access[a] !== 'none';
  const [applications, runs, interviews, offers] = await Promise.all([
    may('jobs')
      ? prisma.application.findMany({
          where: { candidateId, job: { companyId } },
          orderBy: { appliedAt: 'desc' },
          select: {
            id: true,
            status: true,
            appliedAt: true,
            resumeUrl: true,
            job: { select: { id: true, title: true, jobType: true } },
          },
        })
      : [],
    may('work') ? shownRuns(companyId, candidateId) : [],
    may('interviews') ? listInvitesForCompany(companyId, candidateId) : [],
    may('offers') ? companyOffers(companyId, candidateId) : [],
  ]);
  if (!applications.length && !runs.length && !interviews.length && !offers.length) throw notFound('No such student.');

  // Being worked on again, or stopped: the last hand-in is no longer their answer.
  const readable = runs.filter(
    (r) => (r.handedIn || r.shared) && (r.status === RunStatus.IN_REVIEW || r.status === RunStatus.COMPLETED),
  );
  const [c, items, tests] = await Promise.all([
    prisma.candidate.findUniqueOrThrow({
      where: { id: candidateId },
      select: {
        id: true,
        phone: true,
        city: true,
        course: true,
        specialisation: true,
        cgpa: true,
        startYear: true,
        graduationYear: true,
        otherCollege: true,
        resumeUrl: true,
        introVideoUrl: true,
        introVideoSeconds: true,
        college: { select: { name: true } },
        listing: { select: { name: true } },
        user: { select: { fullName: true, email: true } },
      },
    }),
    readable.length ? reviewItems({ id: { in: readable.map((r) => r.runId) } }) : [],
    runs.length ? sentTests(companyId, candidateId) : [],
  ]);
  const itemOf = new Map(items.map((i) => [i.runId, i]));
  // Marks come with an application, or with work they chose to share.
  const marks = applications.length > 0 || runs.some((r) => r.shared);

  return {
    student: {
      id: c.id,
      name: c.user.fullName,
      email: c.user.email,
      phone: c.phone,
      city: c.city,
      college: c.college?.name ?? c.listing?.name ?? c.otherCollege ?? null,
      course: [c.course, c.specialisation].filter(Boolean).join(' · ') || null,
      batch: c.startYear && c.graduationYear ? `${c.startYear} – ${c.graduationYear}` : null,
      cgpa: marks && c.cgpa !== null ? Number(c.cgpa) : null,
      // Their recorded introduction comes with an application, like their resume.
      introVideo: applications.length > 0 && c.introVideoUrl ? { url: c.introVideoUrl, seconds: c.introVideoSeconds } : null,
    },
    applications: applications.map((a) => ({
      id: a.id,
      status: a.status,
      appliedAt: a.appliedAt,
      // The one they applied with; older applications never recorded it.
      resumeUrl: a.resumeUrl ?? c.resumeUrl,
      job: a.job,
    })),
    work: runs.map(({ candidateId: _, ...r }) => {
      const item = itemOf.get(r.runId);
      return {
        ...r,
        // Another company's tests stay between the student and that company.
        item: item ? (r.company ? { ...item, tasks: item.tasks.map((t) => ({ ...t, checks: [] })) } : item) : null,
        tests: tests.filter((t) => t.runId === r.runId),
      };
    }),
    interviews,
    offers,
  };
}

/* -------------------------------------------------------------------------- */
/* What needs doing                                                            */
/* -------------------------------------------------------------------------- */

/** Rounds both sides have to be in at the same time. */
const MEETINGS = ['LIVE_INTERVIEW', 'GROUP_DISCUSSION'];
const NOT_DECIDED: ApplicationStatus[] = [ApplicationStatus.APPLIED, ApplicationStatus.UNDER_REVIEW];
const DECIDED: ApplicationStatus[] = [
  ApplicationStatus.OFFERED,
  ApplicationStatus.ACCEPTED,
  ApplicationStatus.HIRED,
  ApplicationStatus.DECLINED,
  ApplicationStatus.REJECTED,
  ApplicationStatus.WITHDRAWN,
];

/** Everything on the hiring side that is waiting for the company, and where its hiring stands. */
export async function hiringToday(companyId: string, access: Access) {
  const may = (a: keyof Access) => access[a] !== 'none';
  const [applied, invites, offers, sims] = await Promise.all([
    may('jobs') || may('interviews')
      ? prisma.application.findMany({
          where: { job: { companyId } },
          orderBy: { appliedAt: 'asc' },
          select: { candidateId: true, status: true, job: { select: { id: true, title: true } } },
        })
      : [],
    may('jobs') || may('interviews')
      ? prisma.interviewInvite.findMany({
          where: { companyId, status: { not: 'WITHDRAWN' } },
          orderBy: { updatedAt: 'asc' },
          select: {
            id: true,
            candidateId: true,
            role: true,
            status: true,
            currentRoundOrder: true,
            createdAt: true,
            candidate: { select: { user: { select: { fullName: true } } } },
            videoAnswers: { select: { questionId: true } },
            slots: { select: { roundOrder: true, startsAt: true } },
            process: {
              select: { rounds: { orderBy: { order: 'asc' }, select: { order: true, name: true, type: true, questions: { select: { id: true } } } } },
            },
          },
        })
      : [],
    prisma.internshipOffer.findMany({ where: { companyId }, select: { candidateId: true, status: true, respondBy: true, createdAt: true } }),
    may('simulations')
      ? prisma.workSimulation.findMany({ where: { companyId, status: 'CHANGES_ASKED' }, select: { id: true, title: true } })
      : [],
  ]);

  // Applied, and nobody has decided or invited them yet.
  const isInvited = (a: (typeof applied)[number]) =>
    invites.some((i) => i.candidateId === a.candidateId && i.role === a.job.title);
  const jobs = new Map<string, { jobId: string; title: string; count: number }>();
  if (may('jobs')) {
    for (const a of applied) {
      if (!NOT_DECIDED.includes(a.status) || isInvited(a)) continue;
      const j = jobs.get(a.job.id) ?? { jobId: a.job.id, title: a.job.title, count: 0 };
      j.count += 1;
      jobs.set(a.job.id, j);
    }
  }

  const going = may('interviews') ? invites.filter((i) => i.status === 'ACCEPTED') : [];
  const now = Date.now();
  // The end of today where the company is.
  const IST = 330 * 60_000;
  const endOfDay = (Math.floor((now + IST) / 86_400_000) + 1) * 86_400_000 - IST;
  const at = (i: (typeof going)[number]) => i.slots.find((s) => s.roundOrder === i.currentRoundOrder)?.startsAt ?? null;
  const roundOf = (i: (typeof going)[number]) => i.process.rounds.find((r) => r.order === i.currentRoundOrder);
  const who = (i: (typeof going)[number]) => ({ inviteId: i.id, student: i.candidate.user.fullName, role: i.role });
  const meets = (i: (typeof going)[number]) => MEETINGS.includes(roundOf(i)?.type ?? '');

  /** Still to come today. */
  const interviewsToday = going
    .filter((i) => meets(i) && at(i) && at(i)!.getTime() > now && at(i)!.getTime() < endOfDay)
    .sort((a, b) => at(a)!.getTime() - at(b)!.getTime())
    .map((i) => ({ ...who(i), startsAt: at(i)!, round: roundOf(i)!.name }));
  /** Everyone has to be there, and no one has said when. */
  const toSchedule = going.filter((i) => meets(i) && !at(i)).map((i) => ({ ...who(i), round: roundOf(i)!.name }));

  const verdicts = going.flatMap((i) => {
    const round = i.process.rounds.find((r) => r.order === i.currentRoundOrder);
    if (!round) return [];
    // Not held yet, or with no time set: nothing to judge.
    const held = at(i);
    if (held ? held.getTime() > now : meets(i)) return [];
    // A recorded round still being recorded is waiting for the student, not the company.
    const answered = new Set(i.videoAnswers.map((v) => v.questionId));
    if (round.questions.some((q) => !answered.has(q.id))) return [];
    return [
      {
        inviteId: i.id,
        student: i.candidate.user.fullName,
        role: i.role,
        round: `Round ${round.order} of ${i.process.rounds.length}: ${round.name}`,
      },
    ];
  });
  const cleared = (may('interviews') ? invites : [])
    .filter(
      (i) =>
        i.status === 'OFFERED' &&
        !offers.some((o) => o.candidateId === i.candidateId && o.createdAt >= i.createdAt) &&
        !applied.some((a) => a.candidateId === i.candidateId && a.job.title === i.role && DECIDED.includes(a.status)),
    )
    .map((i) => ({ inviteId: i.id, student: i.candidate.user.fullName, role: i.role }));

  const today = new Date(new Date().toISOString().slice(0, 10));
  return {
    applicants: [...jobs.values()],
    verdicts,
    interviewsToday,
    toSchedule,
    cleared,
    simulations: sims,
    interviewing: going.length,
    invited: may('interviews') ? invites.filter((i) => i.status === 'PENDING').length : 0,
    offersWaiting: may('offers') ? offers.filter((o) => o.status === 'SENT' && o.respondBy >= today).length : 0,
    offersAccepted: may('offers') ? offers.filter((o) => o.status === 'ACCEPTED').length : 0,
  };
}
