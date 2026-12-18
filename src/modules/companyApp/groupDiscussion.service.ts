import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { recordRoundFeedback, scheduleRound } from './interviewInvite.service.js';

/**
 * Group discussions: one sitting of a group discussion round.
 *
 * A company picks several invited students who have reached the same group
 * discussion round, gives them one time, one place and a topic, then marks
 * each of them on the same few things, side by side. The result for each
 * student is that round's feedback on their own invite - so passing moves
 * them on exactly as any other round does, and the student is told the same
 * way. The topic stays with the company: students hear it when they sit down.
 */

export const GD_ROUND = 'GROUP_DISCUSSION';

/** What each student is marked on, 1 to 5. */
export const CRITERIA = [
  { key: 'ideas', label: 'Ideas and knowledge', hint: 'Says something worth hearing, with facts or examples' },
  { key: 'clarity', label: 'Speaking clearly', hint: 'Easy to follow, to the point' },
  { key: 'listening', label: 'Listening', hint: 'Builds on others, lets others speak' },
  { key: 'leading', label: 'Moving the group on', hint: 'Starts, steers or unsticks the discussion' },
  { key: 'summing', label: 'Summing up', hint: 'Brings points together, reaches a view' },
] as const;
export type CriterionKey = (typeof CRITERIA)[number]['key'];
export type Scores = Partial<Record<CriterionKey, number>>;

export const MIN_SEATS = 2;
export const MAX_SEATS = 15;

/** A student's marks as a share of the best possible, in percent, or null before any. */
export function scoreOf(scores: Scores | null | undefined): number | null {
  if (!scores) return null;
  const given = CRITERIA.map((c) => scores[c.key]).filter((v): v is number => typeof v === 'number');
  if (given.length === 0) return null;
  return Math.round((given.reduce((a, b) => a + b, 0) / (given.length * 5)) * 100);
}

/** Every group discussion round this company runs, with who is ready for a sitting. */
export async function readyForDiscussion(companyId: string) {
  const processes = await prisma.interviewProcess.findMany({
    where: { companyId, rounds: { some: { type: GD_ROUND } } },
    select: { id: true, title: true, rounds: { where: { type: GD_ROUND }, select: { order: true, name: true }, orderBy: { order: 'asc' } } },
  });
  const out = [];
  for (const p of processes) {
    for (const r of p.rounds) {
      const invites = await prisma.interviewInvite.findMany({
        where: {
          companyId,
          processId: p.id,
          status: 'ACCEPTED',
          currentRoundOrder: r.order,
          // Not already given a sitting for this round.
          discussionSeats: { none: { discussion: { roundOrder: r.order, decidedAt: null } } },
        },
        select: {
          id: true,
          role: true,
          candidate: { select: { course: true, college: { select: { name: true } }, user: { select: { fullName: true } } } },
        },
        orderBy: { createdAt: 'asc' },
      });
      out.push({
        processId: p.id,
        process: p.title,
        roundOrder: r.order,
        round: r.name,
        ready: invites.map((i) => ({
          inviteId: i.id,
          name: i.candidate.user.fullName,
          college: i.candidate.college?.name ?? null,
          course: i.candidate.course,
          role: i.role,
        })),
      });
    }
  }
  return out;
}

export interface SittingInput {
  topic: string;
  startsAt: Date;
  durationMin: number;
  isOnline: boolean;
  place?: string;
  note?: string;
}

/** The round a sitting is for, which must be a group discussion. */
async function gdRound(companyId: string, processId: string, roundOrder: number) {
  const round = await prisma.interviewProcessRound.findFirst({
    where: { processId, order: roundOrder, process: { companyId } },
    select: { name: true, type: true },
  });
  if (!round) throw notFound('No such round.');
  if (round.type !== GD_ROUND) throw badRequest('That round is not a group discussion.');
  return round;
}

/** What each student is told about their sitting, beside the time and place. */
const noteFor = (count: number, input: SittingInput) =>
  [`Group discussion with ${count} students, about ${input.durationMin} minutes.`, input.note].filter(Boolean).join(' ').slice(0, 500);

/**
 * Plan a sitting: the students in it, and when and where. Each student gets
 * the time on their own invite, as with any round, and a notice.
 */
export async function planDiscussion(
  companyId: string,
  userId: string,
  input: SittingInput & { processId: string; roundOrder: number; inviteIds: string[] },
) {
  await gdRound(companyId, input.processId, input.roundOrder);
  const ids = [...new Set(input.inviteIds)];
  if (ids.length < MIN_SEATS) throw badRequest(`A group discussion needs at least ${MIN_SEATS} students.`);
  if (ids.length > MAX_SEATS) throw badRequest(`Up to ${MAX_SEATS} students in one group discussion.`);
  if (input.startsAt.getTime() <= Date.now()) throw badRequest('Pick a time that has not passed yet.');

  const invites = await prisma.interviewInvite.findMany({
    where: { id: { in: ids }, companyId, processId: input.processId },
    select: {
      id: true,
      status: true,
      currentRoundOrder: true,
      candidate: { select: { user: { select: { fullName: true } } } },
      discussionSeats: { where: { discussion: { roundOrder: input.roundOrder, decidedAt: null } }, select: { id: true } },
    },
  });
  if (invites.length !== ids.length) throw notFound('Some of those students are not invited to this process.');
  const unfit = invites.filter((i) => i.status !== 'ACCEPTED' || i.currentRoundOrder !== input.roundOrder || i.discussionSeats.length > 0);
  if (unfit.length) {
    throw conflict(`Not ready for this group discussion: ${unfit.map((i) => i.candidate.user.fullName).join(', ')}.`);
  }

  const gd = await prisma.groupDiscussion.create({
    data: {
      companyId,
      processId: input.processId,
      roundOrder: input.roundOrder,
      topic: input.topic,
      startsAt: input.startsAt,
      durationMin: input.durationMin,
      isOnline: input.isOnline,
      place: input.place || null,
      note: input.note || null,
      createdById: userId,
      seats: { create: ids.map((inviteId) => ({ inviteId })) },
    },
  });
  for (const inviteId of ids) {
    await scheduleRound(companyId, inviteId, {
      roundOrder: input.roundOrder,
      startsAt: input.startsAt,
      isOnline: input.isOnline,
      place: input.place,
      note: noteFor(ids.length, input),
    });
  }
  return getDiscussion(companyId, gd.id);
}

/** Move a sitting, or change its topic: everyone still in it gets the new time. */
export async function changeDiscussion(companyId: string, id: string, input: SittingInput) {
  const gd = await owned(companyId, id);
  if (gd.decidedAt) throw conflict('Results are in, so this group discussion is closed.');
  const timeChanged = gd.startsAt.getTime() !== input.startsAt.getTime() || gd.isOnline !== input.isOnline || (gd.place ?? '') !== (input.place ?? '');
  if (timeChanged && input.startsAt.getTime() <= Date.now()) throw badRequest('Pick a time that has not passed yet.');
  await prisma.groupDiscussion.update({
    where: { id },
    data: {
      topic: input.topic,
      startsAt: input.startsAt,
      durationMin: input.durationMin,
      isOnline: input.isOnline,
      place: input.place || null,
      note: input.note || null,
    },
  });
  if (timeChanged || (gd.note ?? '') !== (input.note ?? '') || gd.durationMin !== input.durationMin) {
    const seats = await openSeats(gd.id, gd.roundOrder);
    for (const s of seats) {
      await scheduleRound(companyId, s.inviteId, {
        roundOrder: gd.roundOrder,
        startsAt: input.startsAt,
        isOnline: input.isOnline,
        place: input.place,
        note: noteFor(seats.length, input),
      });
    }
  }
  return getDiscussion(companyId, id);
}

async function owned(companyId: string, id: string) {
  const gd = await prisma.groupDiscussion.findFirst({ where: { id, companyId } });
  if (!gd) throw notFound('No such group discussion.');
  return gd;
}

/** Seats whose student is still in this round and still in the process. */
async function openSeats(discussionId: string, roundOrder: number) {
  return prisma.groupDiscussionSeat.findMany({
    where: { discussionId, invite: { status: 'ACCEPTED', currentRoundOrder: roundOrder } },
    select: { id: true, inviteId: true },
  });
}

export async function listDiscussions(companyId: string) {
  const rows = await prisma.groupDiscussion.findMany({
    where: { companyId },
    orderBy: { startsAt: 'desc' },
    include: { process: { select: { title: true, rounds: { select: { order: true, name: true } } } }, _count: { select: { seats: true } } },
  });
  return rows.map((g) => ({
    id: g.id,
    topic: g.topic,
    startsAt: g.startsAt,
    durationMin: g.durationMin,
    isOnline: g.isOnline,
    place: g.place,
    process: g.process.title,
    round: g.process.rounds.find((r) => r.order === g.roundOrder)?.name ?? `Round ${g.roundOrder}`,
    seats: g._count.seats,
    decidedAt: g.decidedAt,
  }));
}

export async function getDiscussion(companyId: string, id: string) {
  const g = await prisma.groupDiscussion.findFirst({
    where: { id, companyId },
    include: {
      process: { select: { title: true, rounds: { select: { order: true, name: true, isElimination: true } } } },
      seats: {
        orderBy: { id: 'asc' },
        include: {
          invite: {
            select: {
              id: true,
              role: true,
              status: true,
              currentRoundOrder: true,
              candidate: { select: { id: true, course: true, college: { select: { name: true } }, user: { select: { fullName: true } } } },
              roundFeedbacks: { select: { roundOrder: true, outcome: true, score: true } },
            },
          },
        },
      },
    },
  });
  if (!g) throw notFound('No such group discussion.');
  const round = g.process.rounds.find((r) => r.order === g.roundOrder);
  return {
    id: g.id,
    topic: g.topic,
    startsAt: g.startsAt,
    durationMin: g.durationMin,
    isOnline: g.isOnline,
    place: g.place,
    note: g.note,
    decidedAt: g.decidedAt,
    processId: g.processId,
    process: g.process.title,
    roundOrder: g.roundOrder,
    round: round?.name ?? `Round ${g.roundOrder}`,
    /** Not passing ends a student's interview, rather than letting them carry on. */
    eliminating: round?.isElimination ?? false,
    criteria: CRITERIA,
    seats: g.seats.map((s) => {
      const fb = s.invite.roundFeedbacks.find((f) => f.roundOrder === g.roundOrder);
      const scores = (s.scores ?? {}) as Scores;
      return {
        inviteId: s.inviteId,
        candidateId: s.invite.candidate.id,
        name: s.invite.candidate.user.fullName,
        college: s.invite.candidate.college?.name ?? null,
        course: s.invite.candidate.course,
        role: s.invite.role,
        scores,
        notes: s.notes,
        score: scoreOf(scores),
        /** Whether a result can still be given: they are in this round and the process. */
        open: s.invite.status === 'ACCEPTED' && s.invite.currentRoundOrder === g.roundOrder,
        result: fb ? { outcome: fb.outcome, score: fb.score === null ? null : Number(fb.score) } : null,
      };
    }),
  };
}

/** The marks so far, saved as the company goes - during the discussion or after. */
export async function saveMarks(companyId: string, id: string, marks: { inviteId: string; scores: Scores; notes?: string }[]) {
  const gd = await owned(companyId, id);
  if (gd.decidedAt) throw conflict('Results are in, so the marks are final.');
  const seats = await prisma.groupDiscussionSeat.findMany({ where: { discussionId: id }, select: { id: true, inviteId: true } });
  const seatOf = new Map(seats.map((s) => [s.inviteId, s.id]));
  for (const m of marks) {
    const seat = seatOf.get(m.inviteId);
    if (!seat) continue;
    await prisma.groupDiscussionSeat.update({ where: { id: seat }, data: { scores: m.scores, notes: m.notes || null } });
  }
  return getDiscussion(companyId, id);
}

/**
 * Give the results: for each student still in the round, passed or not, with
 * their score from the marks. Each becomes that round's feedback on their own
 * invite, which moves them on (or ends it) and tells them. Closes the sitting.
 */
export async function decideDiscussion(companyId: string, id: string, results: { inviteId: string; outcome: 'PASSED' | 'FAILED' }[]) {
  const gd = await owned(companyId, id);
  if (gd.decidedAt) throw conflict('Results are already in for this group discussion.');
  if (gd.startsAt.getTime() > Date.now()) throw badRequest('Give results once the group discussion has taken place.');
  const open = await prisma.groupDiscussionSeat.findMany({
    where: { discussionId: id, invite: { status: 'ACCEPTED', currentRoundOrder: gd.roundOrder } },
    select: { inviteId: true, scores: true, notes: true },
  });
  const byInvite = new Map(results.map((r) => [r.inviteId, r.outcome]));
  const missing = open.filter((s) => !byInvite.has(s.inviteId));
  if (missing.length) throw badRequest('Give a result for every student still in this round.');

  let passed = 0;
  for (const s of open) {
    const outcome = byInvite.get(s.inviteId)!;
    await recordRoundFeedback(companyId, s.inviteId, {
      roundOrder: gd.roundOrder,
      outcome,
      score: scoreOf(s.scores as Scores) ?? undefined,
      notes: [`Group discussion: ${gd.topic}`, s.notes].filter(Boolean).join('\n'),
    });
    if (outcome === 'PASSED') passed += 1;
  }
  await prisma.groupDiscussion.update({ where: { id }, data: { decidedAt: new Date() } });
  return { passed, notPassed: open.length - passed, discussion: await getDiscussion(companyId, id) };
}

/** Call off a sitting before results: the students go back to being ready for one. */
export async function cancelDiscussion(companyId: string, id: string) {
  const gd = await owned(companyId, id);
  if (gd.decidedAt) throw conflict('Results are in, so this group discussion stays.');
  const seats = await openSeats(gd.id, gd.roundOrder);
  const [company, users] = await Promise.all([
    prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { name: true } }),
    prisma.interviewInvite.findMany({ where: { id: { in: seats.map((s) => s.inviteId) } }, select: { id: true, role: true, candidate: { select: { userId: true } } } }),
  ]);
  await prisma.$transaction([
    // The time it gave them goes too.
    prisma.interviewSlot.deleteMany({ where: { inviteId: { in: seats.map((s) => s.inviteId) }, roundOrder: gd.roundOrder } }),
    prisma.notification.createMany({
      data: users.map((u) => ({
        userId: u.candidate.userId,
        type: 'interview.scheduled',
        title: `${company.name} called off your group discussion`,
        body: `For ${u.role}. You will be given a new time.`,
        link: '/student/interviews',
        payload: { inviteId: u.id, roundOrder: gd.roundOrder },
      })),
    }),
    prisma.groupDiscussion.delete({ where: { id } }),
  ]);
  return { ok: true };
}
