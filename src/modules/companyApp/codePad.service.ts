import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { GD_ROUND } from './groupDiscussion.service.js';
import { SIMULATION_ROUND, VIDEO_ROUND } from './interviewProcess.service.js';

/**
 * The coding pad: a shared code editor for one live interview round.
 *
 * The interviewer opens it on a student's interview, sets a question (their
 * own words, or one from the company's question bank) and both sides write
 * in the same editor. Each side asks for changes about once a second.
 *
 * Whoever is typing holds the pen for a moment; the other side's editor
 * waits until they stop. With every change the version goes up, and a change
 * made against an older version is refused and the newer code sent back -
 * so neither side ever overwrites what the other just wrote.
 *
 * The code is not run. Ending the pad keeps the code as it was, read-only,
 * with the interview.
 */

export const LANGUAGES = ['python', 'java', 'cpp', 'c', 'javascript', 'typescript', 'sql', 'csharp', 'go', 'text'] as const;
export type Language = (typeof LANGUAGES)[number];

/** How long the pen stays with whoever typed last. */
export const PEN_MS = 2500;
export const MAX_CODE = 100_000;

/** Rounds both sides attend together: the ones a pad makes sense in. */
export const NOT_LIVE = new Set<string>([VIDEO_ROUND, SIMULATION_ROUND, GD_ROUND, 'RESUME_SCREEN', 'MCQ_TEST', 'ASSIGNMENT']);

export type Side = { kind: 'company'; companyId: string; userId: string } | { kind: 'student'; candidateId: string; userId: string };

const INCLUDE = {
  invite: {
    select: {
      id: true,
      role: true,
      companyId: true,
      candidateId: true,
      company: { select: { name: true } },
      candidate: { select: { user: { select: { fullName: true } } } },
      process: { select: { rounds: { select: { order: true, name: true } } } },
    },
  },
} as const;

async function load(side: Side, id: string) {
  const pad = await prisma.codePad.findUnique({ where: { id }, include: INCLUDE });
  const mine = pad && (side.kind === 'company' ? pad.invite.companyId === side.companyId : pad.invite.candidateId === side.candidateId);
  if (!pad || !mine) throw notFound('No such coding pad.');
  return pad;
}

type Loaded = Awaited<ReturnType<typeof load>>;

/** The pad as either side reads it: who holds the pen is "you", "them" or nobody. */
function view(pad: Loaded, side: Side) {
  const held = pad.penUserId && pad.penUntil && pad.penUntil.getTime() > Date.now() ? pad.penUserId : null;
  return {
    id: pad.id,
    inviteId: pad.inviteId,
    roundOrder: pad.roundOrder,
    round: pad.invite.process.rounds.find((r) => r.order === pad.roundOrder)?.name ?? `Round ${pad.roundOrder}`,
    role: pad.invite.role,
    company: pad.invite.company.name,
    student: pad.invite.candidate.user.fullName,
    question: pad.question,
    language: pad.language,
    code: pad.code,
    version: pad.version,
    pen: held === null ? null : held === side.userId ? ('you' as const) : ('them' as const),
    closedAt: pad.closedAt,
  };
}

export type PadView = ReturnType<typeof view>;

/**
 * Opens the pad for the round the student is in now, or hands back the one
 * already open. Only on a live round of an interview the student accepted.
 */
export async function openPad(companyId: string, inviteId: string) {
  const inv = await prisma.interviewInvite.findFirst({
    where: { id: inviteId, companyId },
    select: { id: true, status: true, currentRoundOrder: true, process: { select: { rounds: { select: { order: true, type: true } } } } },
  });
  if (!inv) throw notFound('No such interview.');
  const existing = await prisma.codePad.findUnique({ where: { inviteId_roundOrder: { inviteId, roundOrder: inv.currentRoundOrder } } });
  if (existing) return existing.id;
  if (inv.status !== 'ACCEPTED') throw conflict('A coding pad opens on an interview the student has accepted and is still in.');
  const round = inv.process.rounds.find((r) => r.order === inv.currentRoundOrder);
  if (!round || NOT_LIVE.has(round.type)) throw badRequest('A coding pad is for a live round, where you and the student meet.');
  const pad = await prisma.codePad.create({ data: { inviteId, roundOrder: inv.currentRoundOrder, code: '' } });
  return pad.id;
}

/** Every pad on one interview, newest round first: for the company's interview page. */
export async function padsOfInvite(companyId: string, inviteId: string) {
  const rows = await prisma.codePad.findMany({
    where: { inviteId, invite: { companyId } },
    orderBy: { roundOrder: 'desc' },
    select: { id: true, roundOrder: true, language: true, closedAt: true, updatedAt: true, code: true },
  });
  return rows.map(({ code, ...r }) => ({ ...r, lines: code ? code.split('\n').length : 0 }));
}

/** The pads open for a student right now, to show on their interviews. */
export async function openPadsForStudent(candidateId: string) {
  return prisma.codePad.findMany({
    where: { invite: { candidateId, status: 'ACCEPTED' }, closedAt: null },
    select: { id: true, inviteId: true, roundOrder: true },
  });
}

/** The pad, or only who holds the pen when nothing changed since `since`. */
export async function readPad(side: Side, id: string, since?: number) {
  const pad = await load(side, id);
  const v = view(pad, side);
  if (since !== undefined && since === pad.version) return { unchanged: true as const, version: v.version, pen: v.pen, closedAt: v.closedAt };
  return v;
}

/**
 * A change to the code (and, for the interviewer, the language). Refused,
 * with the pad as it is, when it was made against an older version or while
 * the other side holds the pen.
 */
export async function writeCode(side: Side, id: string, input: { code: string; baseVersion: number; language?: string }) {
  const pad = await load(side, id);
  if (pad.closedAt) throw conflict('The interviewer has ended this coding pad.');
  const held = pad.penUserId && pad.penUserId !== side.userId && pad.penUntil && pad.penUntil.getTime() > Date.now();
  const language = side.kind === 'company' && input.language && (LANGUAGES as readonly string[]).includes(input.language) ? input.language : pad.language;
  if (held || input.baseVersion !== pad.version) return { saved: false as const, pad: view(pad, side) };

  const done = await prisma.codePad.updateMany({
    where: { id, version: input.baseVersion, closedAt: null },
    data: { code: input.code, language, version: { increment: 1 }, penUserId: side.userId, penUntil: new Date(Date.now() + PEN_MS) },
  });
  const now = view(await load(side, id), side);
  return { saved: done.count === 1, pad: now };
}

/** The interviewer sets the question, and the code to start from if the pad is still empty. */
export async function setQuestion(companyId: string, userId: string, id: string, input: { question: string; starter?: string; language?: string }) {
  const side: Side = { kind: 'company', companyId, userId };
  const pad = await load(side, id);
  if (pad.closedAt) throw conflict('This coding pad has ended.');
  const language = input.language && (LANGUAGES as readonly string[]).includes(input.language) ? input.language : pad.language;
  await prisma.codePad.update({
    where: { id },
    data: {
      question: input.question || null,
      language,
      ...(input.starter && !pad.code.trim() ? { code: input.starter } : {}),
      version: { increment: 1 },
    },
  });
  return view(await load(side, id), side);
}

/** Ends the pad: the code stays as it is, read-only, with the interview. */
export async function closePad(companyId: string, userId: string, id: string) {
  const side: Side = { kind: 'company', companyId, userId };
  await load(side, id);
  await prisma.codePad.updateMany({ where: { id, closedAt: null }, data: { closedAt: new Date(), penUserId: null, penUntil: null, version: { increment: 1 } } });
  return view(await load(side, id), side);
}

/* ── the company's question bank ──────────────────────────────────────── */

export const listQuestions = (companyId: string) =>
  prisma.codeQuestion.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, select: { id: true, title: true, prompt: true, starter: true, language: true } });

export const addQuestion = (companyId: string, userId: string, q: { title: string; prompt: string; starter?: string; language?: string }) =>
  prisma.codeQuestion.create({
    data: { companyId, createdById: userId, title: q.title, prompt: q.prompt, starter: q.starter || null, language: q.language || null },
    select: { id: true, title: true, prompt: true, starter: true, language: true },
  });

export async function removeQuestion(companyId: string, id: string) {
  const r = await prisma.codeQuestion.deleteMany({ where: { id, companyId } });
  if (!r.count) throw notFound('No such question.');
  return { ok: true };
}
