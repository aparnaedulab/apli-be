import { createHmac } from 'node:crypto';
import { env } from '../../config/env.js';
import { prisma } from '../../lib/prisma.js';
import { conflict, notFound } from '../../lib/errors.js';
import { NOT_LIVE } from './codePad.service.js';
import { GD_ROUND } from './groupDiscussion.service.js';

/**
 * Live video in an interview, on a Jitsi server.
 *
 * Each live round of an interview has its own room, named so nobody can
 * guess it. Apli.ai hands out a pass (a signed token) for that one room:
 * the interviewers come in as moderators, the student as a guest who waits
 * in the lobby until let in. Passes open a little before the round's time
 * and stop working a while after it.
 *
 * Attendance is kept here, not on the video server: each join is a visit,
 * kept alive while the page is open and closed on leaving.
 */

/** How early each side may come in, and how long after the start the room stays open. */
const EARLY = { COMPANY: 30 * 60_000, STUDENT: 10 * 60_000 } as const;
const AFTER_MS = 3 * 60 * 60_000;
/** A visit with no sign of life for this long is taken to have ended then. */
export const SEEN_MS = 2 * 60_000;

export type CallSide = { kind: 'COMPANY'; companyId: string; userId: string } | { kind: 'STUDENT'; candidateId: string; userId: string };

/** Whether built-in video is set up at all. */
export const videoOn = () => Boolean(env.JITSI_DOMAIN);

/** The room for one round of one interview: the same every time, and unguessable. */
export function roomName(inviteId: string, roundOrder: number) {
  return `apli-${createHmac('sha256', env.SESSION_SECRET).update(`call:${inviteId}:${roundOrder}`).digest('hex').slice(0, 24)}`;
}

const b64 = (v: string | Buffer) => Buffer.from(v).toString('base64url');

/** A Jitsi pass (HS256 token) for one room until `until`. Null when the server takes no passes. */
export function jitsiPass(room: string, user: { id: string; name: string; email?: string }, moderator: boolean, until: Date) {
  if (!env.JITSI_APP_ID || !env.JITSI_SECRET || !env.JITSI_DOMAIN) return null;
  const now = Math.floor(Date.now() / 1000);
  const body = {
    aud: 'jitsi',
    iss: env.JITSI_APP_ID,
    sub: env.JITSI_TOKEN_SUB,
    room,
    nbf: now - 60,
    exp: Math.floor(until.getTime() / 1000),
    moderator,
    context: { user: { id: user.id, name: user.name, moderator } },
  };
  const head = `${b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${b64(JSON.stringify(body))}`;
  return `${head}.${createHmac('sha256', env.JITSI_SECRET).update(head).digest('base64url')}`;
}

async function loadInvite(side: CallSide, inviteId: string) {
  const inv = await prisma.interviewInvite.findUnique({
    where: { id: inviteId },
    select: {
      id: true,
      status: true,
      role: true,
      companyId: true,
      candidateId: true,
      currentRoundOrder: true,
      company: { select: { name: true } },
      candidate: { select: { user: { select: { fullName: true } } } },
      process: { select: { rounds: { select: { order: true, name: true, type: true, durationMin: true } } } },
      slots: { select: { roundOrder: true, startsAt: true, place: true, isOnline: true } },
    },
  });
  const mine = inv && (side.kind === 'COMPANY' ? inv.companyId === side.companyId : inv.candidateId === side.candidateId);
  if (!inv || !mine) throw notFound('No such interview.');
  return inv;
}

/**
 * Whether this person can be in the call for the round the student is in
 * now, and from when to when. Never throws for "not yet": the page shows why.
 */
export async function callState(side: CallSide, inviteId: string) {
  const inv = await loadInvite(side, inviteId);
  const order = inv.currentRoundOrder;
  const round = inv.process.rounds.find((r) => r.order === order);
  const slot = inv.slots.find((s) => s.roundOrder === order);
  const base = {
    inviteId: inviteId as string | null,
    /** On a group discussion round: the sitting, whose room this is. */
    discussionId: null as string | null,
    roundOrder: order,
    round: round?.name ?? `Round ${order}`,
    role: inv.role,
    company: inv.company.name,
    student: inv.candidate.user.fullName,
    startsAt: slot?.startsAt ?? null,
    durationMin: round?.durationMin ?? null,
    /** The meeting link set on the round, as a way in if the video fails. */
    fallback: slot?.isOnline && slot.place?.startsWith('http') ? slot.place : null,
    /** Whether this round has a video call at all (open or not), for showing the way in. */
    available: videoOn() && inv.status === 'ACCEPTED' && Boolean(round) && !NOT_LIVE.has(round!.type) && (!slot || slot.isOnline),
  };
  const why = (b: typeof base, reason: string) => ({ ...b, open: false as const, opensAt: null, closesAt: null, reason });

  // A group discussion round: the call is the sitting's, one room for everyone in it.
  if (round?.type === GD_ROUND && inv.status === 'ACCEPTED') {
    const seat = await prisma.groupDiscussionSeat.findFirst({
      where: { inviteId, discussion: { roundOrder: order, decidedAt: null } },
      select: { discussion: { select: { id: true, startsAt: true, durationMin: true, isOnline: true, place: true } } },
    });
    const d = seat?.discussion;
    const gd = {
      ...base,
      discussionId: d?.id ?? null,
      startsAt: d?.startsAt ?? null,
      durationMin: d?.durationMin ?? null,
      fallback: d?.isOnline && d.place?.startsWith('http') ? d.place : null,
      available: videoOn() && Boolean(d?.isOnline),
    };
    if (!videoOn()) return why(gd, 'Built-in video is not set up on this portal yet. Use the meeting link.');
    if (!d) return why(gd, 'No group discussion has been planned for this round yet.');
    if (!d.isOnline) return why(gd, 'This group discussion is in person.');
    return { ...gd, ...windowOf(side.kind, d.startsAt, d.durationMin) };
  }

  if (!videoOn()) return why(base, 'Built-in video is not set up on this portal yet. Use the meeting link.');
  if (inv.status !== 'ACCEPTED') return why(base, 'The call opens once the student has accepted, while they are in the interview.');
  if (!round || NOT_LIVE.has(round.type)) return why(base, 'This round is not a live one, so it has no call.');
  if (!slot) return why(base, 'Set a time for this round first. The call opens shortly before it.');
  if (!slot.isOnline) return why(base, 'This round is in person.');
  return { ...base, ...windowOf(side.kind, slot.startsAt, round.durationMin) };
}

/** From when to when one side may be in a call that starts at `startsAt`. */
function windowOf(kind: CallSide['kind'], startsAt: Date, durationMin: number | null) {
  const opensAt = new Date(startsAt.getTime() - EARLY[kind]);
  const closesAt = new Date(startsAt.getTime() + (durationMin ?? 60) * 60_000 + AFTER_MS);
  const now = Date.now();
  if (now < opensAt.getTime()) return { open: false as const, opensAt, closesAt, reason: 'Not open yet.' };
  if (now > closesAt.getTime()) return { open: false as const, opensAt, closesAt, reason: 'This call has closed.' };
  return { open: true as const, opensAt, closesAt, reason: null };
}

/** The room of a group discussion sitting: one for all in it, unguessable. */
export function discussionRoomName(discussionId: string) {
  return `apli-${createHmac('sha256', env.SESSION_SECRET).update(`call:gd:${discussionId}`).digest('hex').slice(0, 24)}`;
}

/** Hands out the room and a pass, and starts a visit. Closes this person's visits left open in the same call. */
async function enter(
  side: CallSide,
  state: { open: boolean; reason: string | null; inviteId: string | null; discussionId: string | null; roundOrder: number; company: string; closesAt: Date | null },
) {
  if (!state.open) throw conflict(state.reason ?? 'The call is not open.');
  const user = await prisma.user.findUniqueOrThrow({ where: { id: side.userId }, select: { id: true, fullName: true } });
  const room = state.discussionId ? discussionRoomName(state.discussionId) : roomName(state.inviteId!, state.roundOrder);
  const moderator = side.kind === 'COMPANY';
  const name = moderator ? `${user.fullName} (${state.company})` : user.fullName;
  // An earlier visit left open (a closed tab) ends where it was last seen.
  const same = state.discussionId ? { discussionId: state.discussionId } : { inviteId: state.inviteId, discussionId: null };
  const open = await prisma.callVisit.findMany({ where: { ...same, userId: user.id, leftAt: null }, select: { id: true, seenAt: true } });
  for (const v of open) await prisma.callVisit.update({ where: { id: v.id }, data: { leftAt: v.seenAt } });
  const visit = await prisma.callVisit.create({
    data: { inviteId: state.inviteId, discussionId: state.discussionId, roundOrder: state.roundOrder, userId: user.id, side: side.kind },
  });
  return {
    domain: env.JITSI_DOMAIN!,
    room,
    pass: jitsiPass(room, { id: user.id, name }, moderator, state.closesAt!),
    name,
    moderator,
    visitId: visit.id,
  };
}

/**
 * Comes into the call: the room, a pass, and a new visit for attendance.
 * Refused unless the call is open for this person now.
 */
export async function joinCall(side: CallSide, inviteId: string) {
  const state = await callState(side, inviteId);
  return { ...(await enter(side, state)), state };
}

/* ── a group discussion sitting, from the company's side ─────────────── */

type CompanySide = Extract<CallSide, { kind: 'COMPANY' }>;

/** Whether the sitting's call is open for the company's people, and from when to when. */
export async function discussionCallState(side: CompanySide, discussionId: string) {
  // Never a lookup without the company: an empty filter would match any sitting.
  if (side.kind !== 'COMPANY' || !side.companyId) throw notFound('No such group discussion.');
  const d = await prisma.groupDiscussion.findFirst({
    where: { id: discussionId, companyId: side.companyId },
    select: {
      id: true,
      topic: true,
      startsAt: true,
      durationMin: true,
      isOnline: true,
      place: true,
      decidedAt: true,
      roundOrder: true,
      company: { select: { name: true } },
      process: { select: { title: true, rounds: { select: { order: true, name: true } } } },
      _count: { select: { seats: true } },
    },
  });
  if (!d) throw notFound('No such group discussion.');
  const base = {
    inviteId: null as string | null,
    discussionId: d.id as string | null,
    roundOrder: d.roundOrder,
    round: d.process.rounds.find((r) => r.order === d.roundOrder)?.name ?? `Round ${d.roundOrder}`,
    role: d.process.title,
    company: d.company.name,
    student: `${d._count.seats} students`,
    startsAt: d.startsAt,
    durationMin: d.durationMin,
    fallback: d.isOnline && d.place?.startsWith('http') ? d.place : null,
    available: videoOn() && d.isOnline && !d.decidedAt,
  };
  const why = (reason: string) => ({ ...base, open: false as const, opensAt: null, closesAt: null, reason });
  if (!videoOn()) return why('Built-in video is not set up on this portal yet. Use the meeting link.');
  if (!d.isOnline) return why('This group discussion is in person.');
  if (d.decidedAt) return why('Results are given, so this sitting is over.');
  return { ...base, ...windowOf('COMPANY', d.startsAt, d.durationMin) };
}

export async function joinDiscussionCall(side: CompanySide, discussionId: string) {
  const state = await discussionCallState(side, discussionId);
  return { ...(await enter(side, state)), state };
}

/** Who was in a sitting's call, and which students never came. */
export async function discussionAttendance(companyId: string, discussionId: string) {
  if (!companyId) throw notFound('No such group discussion.');
  const d = await prisma.groupDiscussion.findFirst({
    where: { id: discussionId, companyId },
    select: { seats: { select: { invite: { select: { candidate: { select: { userId: true, user: { select: { fullName: true } } } } } } } } },
  });
  if (!d) throw notFound('No such group discussion.');
  const visits = await prisma.callVisit.findMany({ where: { discussionId }, orderBy: { joinedAt: 'asc' } });
  const rows = await describe(visits);
  const came = new Set(visits.map((v) => v.userId));
  return { visits: rows, absent: d.seats.filter((s) => !came.has(s.invite.candidate.userId)).map((s) => s.invite.candidate.user.fullName) };
}

/** Visits with names, end times and minutes. */
async function describe(visits: { userId: string; roundOrder: number; side: string; joinedAt: Date; seenAt: Date; leftAt: Date | null }[]) {
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(visits.map((v) => v.userId))] } }, select: { id: true, fullName: true } });
  const now = Date.now();
  return visits.map((v) => {
    const end = v.leftAt ?? (now - v.seenAt.getTime() > SEEN_MS ? v.seenAt : null);
    return {
      roundOrder: v.roundOrder,
      side: v.side,
      name: users.find((u) => u.id === v.userId)?.fullName ?? 'Someone',
      joinedAt: v.joinedAt,
      leftAt: end,
      inNow: !end,
      minutes: Math.max(0, Math.round(((end ? end.getTime() : now) - v.joinedAt.getTime()) / 60_000)),
    };
  });
}

/** Still in the call (every minute), or gone. Only one's own visit. */
export async function beat(userId: string, visitId: string, left: boolean) {
  const now = new Date();
  const r = await prisma.callVisit.updateMany({ where: { id: visitId, userId, leftAt: null }, data: left ? { seenAt: now, leftAt: now } : { seenAt: now } });
  return { ok: r.count === 1 };
}

/** Who was in the call for each round of an interview, and for how long: for the company. */
export async function attendance(companyId: string, inviteId: string) {
  const inv = await prisma.interviewInvite.findFirst({ where: { id: inviteId, companyId }, select: { id: true } });
  if (!inv) throw notFound('No such interview.');
  const visits = await prisma.callVisit.findMany({ where: { inviteId }, orderBy: { joinedAt: 'asc' } });
  return describe(visits);
}
