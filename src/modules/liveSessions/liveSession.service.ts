import { createHmac } from 'node:crypto';
import { LiveHost, type Prisma } from '@prisma/client';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { jitsiPass, videoOn } from '../companyApp/call.service.js';

/**
 * Live sessions: talks, workshops and Q&A on the video server.
 *
 * Three kinds of host, each with its own audience:
 *  - a college's placement cell, for its own students;
 *  - the university, for every student of its colleges and departments;
 *  - a company, for every student, or only those who applied to it.
 *
 * Students save a seat, then come in when the room opens. Hosts see how many
 * saved a seat and how many came, never who: a company in particular learns
 * nothing about a student from a talk they sat in on.
 */

export type Host =
  | { kind: 'COLLEGE'; collegeId: string; tenantId: string | null }
  | { kind: 'COMPANY'; companyId: string }
  | { kind: 'UNIVERSITY'; tenantId: string };

/** How early each side may come in, and how long the room stays open after the end. */
const EARLY = { HOST: 30 * 60_000, STUDENT: 10 * 60_000 } as const;
const AFTER_MS = 30 * 60_000;

export const liveRoomName = (id: string) =>
  `apli-live-${createHmac('sha256', env.SESSION_SECRET).update(`live:${id}`).digest('hex').slice(0, 24)}`;

const endOf = (s: { startsAt: Date; durationMin: number }) => new Date(s.startsAt.getTime() + s.durationMin * 60_000);

/** Only sessions this host runs. Never an empty filter. */
function hostWhere(host: Host): Prisma.LiveSessionWhereInput {
  if (host.kind === 'COLLEGE') return { hostKind: LiveHost.COLLEGE, collegeId: host.collegeId };
  if (host.kind === 'COMPANY') return { hostKind: LiveHost.COMPANY, companyId: host.companyId };
  return { hostKind: LiveHost.UNIVERSITY, tenantId: host.tenantId };
}

export interface SessionInput {
  title: string;
  about: string;
  speaker?: string | null;
  startsAt: Date;
  durationMin: number;
  seats?: number | null;
  onlyApplicants?: boolean;
  link?: string | null;
}

export async function createSession(host: Host, userId: string, data: SessionInput) {
  if (data.startsAt.getTime() < Date.now() - 5 * 60_000) throw badRequest('Pick a time that has not passed.');
  const owner =
    host.kind === 'COLLEGE'
      ? { collegeId: host.collegeId, tenantId: host.tenantId }
      : host.kind === 'COMPANY'
        ? { companyId: host.companyId }
        : { tenantId: host.tenantId };
  return prisma.liveSession.create({
    data: {
      hostKind: host.kind,
      ...owner,
      createdById: userId,
      title: data.title,
      about: data.about,
      speaker: data.speaker || null,
      startsAt: data.startsAt,
      durationMin: data.durationMin,
      seats: data.seats ?? null,
      onlyApplicants: host.kind === 'COMPANY' ? Boolean(data.onlyApplicants) : false,
      link: data.link || null,
    },
  });
}

/** The host's own sessions, newest first, with how many saved a seat and how many came. */
export async function listForHost(host: Host) {
  const rows = await prisma.liveSession.findMany({
    where: hostWhere(host),
    orderBy: { startsAt: 'desc' },
    take: 100,
    include: { _count: { select: { taken: true } } },
  });
  const visits = await prisma.callVisit.groupBy({
    by: ['liveSessionId', 'userId'],
    where: { liveSessionId: { in: rows.map((r) => r.id) }, side: 'STUDENT' },
  });
  const now = Date.now();
  return rows.map(({ _count, ...s }) => ({
    ...s,
    seatsTaken: _count.taken,
    came: visits.filter((v) => v.liveSessionId === s.id).length,
    endsAt: endOf(s),
    over: endOf(s).getTime() < now,
  }));
}

export async function cancelSession(host: Host, id: string) {
  const s = await prisma.liveSession.findFirst({ where: { id, ...hostWhere(host) }, include: { taken: { select: { candidate: { select: { userId: true } } } } } });
  if (!s) throw notFound('No such session.');
  if (s.cancelledAt) return s;
  if (endOf(s).getTime() < Date.now()) throw conflict('This session is over.');
  const done = await prisma.liveSession.update({ where: { id }, data: { cancelledAt: new Date() } });
  if (s.taken.length) {
    await prisma.notification.createMany({
      data: s.taken.map((t) => ({
        userId: t.candidate.userId,
        type: 'live_session_cancelled',
        title: `Cancelled: ${s.title}`,
        body: 'The live session you saved a seat in will not take place.',
        link: '/student/live',
      })),
    });
  }
  return done;
}

/* ── the student's side ─────────────────────────────────────────────── */

async function audienceOf(candidateId: string) {
  const c = await prisma.candidate.findUnique({
    where: { id: candidateId },
    select: { collegeId: true, college: { select: { tenantId: true } }, applications: { select: { job: { select: { companyId: true } } } } },
  });
  if (!c) throw notFound('No such student.');
  return { collegeId: c.collegeId, tenantId: c.college?.tenantId ?? null, companies: [...new Set(c.applications.map((a) => a.job.companyId))] };
}

function audienceWhere(a: Awaited<ReturnType<typeof audienceOf>>): Prisma.LiveSessionWhereInput {
  const or: Prisma.LiveSessionWhereInput[] = [{ hostKind: LiveHost.COMPANY, onlyApplicants: false }];
  if (a.companies.length) or.push({ hostKind: LiveHost.COMPANY, onlyApplicants: true, companyId: { in: a.companies } });
  if (a.collegeId) or.push({ hostKind: LiveHost.COLLEGE, collegeId: a.collegeId });
  if (a.tenantId) or.push({ hostKind: LiveHost.UNIVERSITY, tenantId: a.tenantId });
  return { OR: or };
}

const studentSelect = {
  id: true,
  hostKind: true,
  title: true,
  about: true,
  speaker: true,
  startsAt: true,
  durationMin: true,
  seats: true,
  onlyApplicants: true,
  cancelledAt: true,
  link: true,
  collegeId: true,
  companyId: true,
  tenantId: true,
  _count: { select: { taken: true } },
} satisfies Prisma.LiveSessionSelect;

type StudentRow = Prisma.LiveSessionGetPayload<{ select: typeof studentSelect }>;

async function hostNames(rows: StudentRow[]) {
  const ids = (k: 'collegeId' | 'companyId' | 'tenantId') => [...new Set(rows.map((r) => r[k]).filter((v): v is string => Boolean(v)))];
  const [colleges, companies, tenants] = await Promise.all([
    prisma.college.findMany({ where: { id: { in: ids('collegeId') } }, select: { id: true, name: true } }),
    prisma.company.findMany({ where: { id: { in: ids('companyId') } }, select: { id: true, name: true } }),
    prisma.tenant.findMany({ where: { id: { in: ids('tenantId') } }, select: { id: true, name: true, shortName: true } }),
  ]);
  return (r: StudentRow) =>
    r.hostKind === 'COLLEGE'
      ? (colleges.find((c) => c.id === r.collegeId)?.name ?? 'Your placement cell')
      : r.hostKind === 'COMPANY'
        ? (companies.find((c) => c.id === r.companyId)?.name ?? 'A company')
        : (tenants.find((t) => t.id === r.tenantId)?.shortName ?? tenants.find((t) => t.id === r.tenantId)?.name ?? 'Your university');
}

function windowFor(side: 'HOST' | 'STUDENT', s: { startsAt: Date; durationMin: number; cancelledAt: Date | null }, now = Date.now()) {
  const opensAt = new Date(s.startsAt.getTime() - EARLY[side]);
  const closesAt = new Date(endOf(s).getTime() + AFTER_MS);
  const open = !s.cancelledAt && now >= opensAt.getTime() && now <= closesAt.getTime();
  return { opensAt, closesAt, open };
}

/** Sessions this student can see that have not ended (and cancelled ones they had a seat in). */
export async function listForStudent(candidateId: string) {
  const a = await audienceOf(candidateId);
  const since = new Date(Date.now() - 12 * 60 * 60_000);
  const rows = await prisma.liveSession.findMany({
    where: { AND: [audienceWhere(a), { startsAt: { gte: since } }] },
    select: studentSelect,
    orderBy: { startsAt: 'asc' },
    take: 100,
  });
  const mine = new Set(
    (await prisma.liveSessionSeat.findMany({ where: { candidateId, sessionId: { in: rows.map((r) => r.id) } }, select: { sessionId: true } })).map(
      (s) => s.sessionId,
    ),
  );
  const name = await hostNames(rows);
  const now = Date.now();
  return rows
    .filter((r) => endOf(r).getTime() + AFTER_MS > now && (!r.cancelledAt || mine.has(r.id)))
    .map((r) => {
      const w = windowFor('STUDENT', r, now);
      return {
        id: r.id,
        host: name(r),
        hostKind: r.hostKind,
        title: r.title,
        about: r.about,
        speaker: r.speaker,
        startsAt: r.startsAt,
        durationMin: r.durationMin,
        seatsLeft: r.seats === null ? null : Math.max(0, r.seats - r._count.taken),
        cancelled: Boolean(r.cancelledAt),
        mine: mine.has(r.id),
        open: w.open && mine.has(r.id),
        opensAt: w.opensAt,
      };
    });
}

async function visibleSession(candidateId: string, id: string) {
  const a = await audienceOf(candidateId);
  const s = await prisma.liveSession.findFirst({ where: { AND: [{ id }, audienceWhere(a)] }, select: studentSelect });
  if (!s) throw notFound('No such session.');
  return s;
}

export async function takeSeat(candidateId: string, id: string) {
  const s = await visibleSession(candidateId, id);
  if (s.cancelledAt) throw conflict('This session was cancelled.');
  if (endOf(s).getTime() < Date.now()) throw conflict('This session is over.');
  await prisma.$transaction(async (tx) => {
    const had = await tx.liveSessionSeat.findUnique({ where: { sessionId_candidateId: { sessionId: id, candidateId } } });
    if (had) return;
    if (s.seats !== null && (await tx.liveSessionSeat.count({ where: { sessionId: id } })) >= s.seats) throw conflict('Every seat is taken.');
    await tx.liveSessionSeat.create({ data: { sessionId: id, candidateId } });
  });
}

export async function giveUpSeat(candidateId: string, id: string) {
  await prisma.liveSessionSeat.deleteMany({ where: { sessionId: id, candidateId } });
}

/* ── coming into the call ───────────────────────────────────────────── */

function callShape(s: { id: string; title: string; startsAt: Date; durationMin: number; link: string | null }, host: string, w: ReturnType<typeof windowFor>, reason: string | null) {
  return {
    inviteId: null,
    discussionId: null,
    liveSessionId: s.id,
    roundOrder: 1,
    round: s.title,
    role: s.title,
    company: host,
    student: '',
    startsAt: s.startsAt,
    durationMin: s.durationMin,
    fallback: s.link,
    available: videoOn(),
    open: w.open && !reason,
    opensAt: w.opensAt,
    closesAt: w.closesAt,
    reason,
  };
}

async function enter(sessionId: string, user: { id: string; fullName: string }, side: 'HOST' | 'STUDENT', closesAt: Date) {
  if (!videoOn()) throw conflict('Built-in video is not set up on this portal yet.');
  const room = liveRoomName(sessionId);
  const visit = await prisma.callVisit.create({ data: { liveSessionId: sessionId, roundOrder: 1, userId: user.id, side: side === 'HOST' ? 'COMPANY' : 'STUDENT' } });
  return {
    domain: env.JITSI_DOMAIN!,
    room,
    pass: jitsiPass(room, { id: user.id, name: user.fullName }, side === 'HOST', closesAt),
    name: user.fullName,
    moderator: side === 'HOST',
    visitId: visit.id,
  };
}

const whyNot = (s: { cancelledAt: Date | null }, w: { open: boolean }) =>
  s.cancelledAt ? 'This session was cancelled.' : !videoOn() ? 'Built-in video is not set up on this portal yet.' : w.open ? null : 'The room is not open now.';

export async function studentCallState(candidateId: string, id: string) {
  const s = await visibleSession(candidateId, id);
  const name = await hostNames([s]);
  const seat = await prisma.liveSessionSeat.findUnique({ where: { sessionId_candidateId: { sessionId: id, candidateId } } });
  const w = windowFor('STUDENT', s);
  return callShape(s, name(s), w, seat ? whyNot(s, w) : 'Save a seat first.');
}

export async function studentJoin(candidateId: string, userId: string, id: string) {
  const state = await studentCallState(candidateId, id);
  if (!state.open) throw conflict(state.reason ?? 'The room is not open now.');
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, fullName: true } });
  return { ...(await enter(id, user, 'STUDENT', state.closesAt)), state };
}

export async function hostCallState(host: Host, id: string) {
  const s = await prisma.liveSession.findFirst({ where: { id, ...hostWhere(host) } });
  if (!s) throw notFound('No such session.');
  const w = windowFor('HOST', s);
  return callShape(s, 'You are hosting', w, whyNot(s, w));
}

export async function hostJoin(host: Host, userId: string, id: string) {
  const state = await hostCallState(host, id);
  if (!state.open) throw conflict(state.reason ?? 'The room is not open now.');
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, fullName: true } });
  return { ...(await enter(id, user, 'HOST', state.closesAt)), state };
}
