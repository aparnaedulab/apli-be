import { Router } from 'express';
import { z } from 'zod';
import { Prisma, SupportCategory, SupportPriority, SupportTicketStatus as T } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireRole } from '../../middleware/auth.js';
import { requirePlatform } from '../tenants/tenant.context.js';

/**
 * The Apli.ai helpdesk. Anyone signed in raises a ticket; the platform team
 * answers it from the console. Each ticket carries response targets fixed
 * when it is raised, and the console reports how the desk is doing against
 * them. Alerts go to the bell only.
 */

const HOUR = 3_600_000;
/** First reply, and resolution, in hours. */
export const TARGETS: Record<SupportPriority, { respond: number; resolve: number }> = {
  URGENT: { respond: 4, resolve: 24 },
  NORMAL: { respond: 24, resolve: 72 },
};
/** Unresolved tickets one person may have at a time. */
const MAX_OPEN = 5;

export const ticketRef = (n: number) => `HD-${n}`;

const body = z.string().trim().min(2, 'Write a little more.').max(5000);
const raiseSchema = z.object({
  category: z.nativeEnum(SupportCategory),
  priority: z.nativeEnum(SupportPriority).default(SupportPriority.NORMAL),
  subject: z.string().trim().min(4, 'Give it a short title.').max(160),
  body,
  page: z.string().trim().max(300).optional(),
});

const THREAD = {
  messages: { orderBy: { createdAt: 'asc' }, select: { id: true, body: true, fromDesk: true, createdAt: true, author: { select: { fullName: true } } } },
} satisfies Prisma.SupportTicketInclude;

/** The platform team: who the bell rings for. */
async function desk(): Promise<string[]> {
  const members = await prisma.adminMember.findMany({ where: { tenantId: null, user: { isActive: true } }, select: { userId: true } });
  return members.map((m) => m.userId);
}

async function ring(userIds: string[], title: string, bodyText: string, link: string) {
  if (userIds.length === 0) return;
  await prisma.notification.createMany({ data: userIds.map((userId) => ({ userId, type: 'support', title, body: bodyText, link })) });
}

/* -------------------------------------------------------------------------- */
/* The person asking: /api/helpdesk                                           */
/* -------------------------------------------------------------------------- */

export const helpdeskRouter = Router();

/** Yours, newest first. */
helpdeskRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const tickets = await prisma.supportTicket.findMany({
      where: { raisedById: req.session.userId! },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, number: true, subject: true, category: true, priority: true, status: true, createdAt: true, updatedAt: true, respondBy: true, firstResponseAt: true },
    });
    res.json({ tickets, targets: TARGETS });
  }),
);

helpdeskRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const input = raiseSchema.parse(req.body);
    const userId = req.session.userId!;
    const open = await prisma.supportTicket.count({ where: { raisedById: userId, status: { not: T.RESOLVED } } });
    if (open >= MAX_OPEN) throw conflict(`You have ${open} open requests. Wait for those to be sorted, or add to one of them.`);
    const now = Date.now();
    const t = TARGETS[input.priority];
    const ticket = await prisma.supportTicket.create({
      data: {
        raisedById: userId,
        tenantId: req.session.tenantId ?? null,
        roleAtRaise: req.session.role ?? 'UNKNOWN',
        category: input.category,
        priority: input.priority,
        subject: input.subject,
        page: input.page || null,
        createdAt: new Date(now),
        respondBy: new Date(now + t.respond * HOUR),
        resolveBy: new Date(now + t.resolve * HOUR),
        messages: { create: { authorId: userId, body: input.body } },
      },
      include: THREAD,
    });
    await ring(
      (await desk()).filter((id) => id !== userId),
      `${ticketRef(ticket.number)}: a new ${input.priority === 'URGENT' ? 'urgent ' : ''}help request`,
      `First reply due within ${t.respond} hours.`,
      `/platform/helpdesk/${ticket.id}`,
    );
    res.status(201).json(ticket);
  }),
);

async function ownTicket(id: string, userId: string) {
  const ticket = await prisma.supportTicket.findUnique({ where: { id }, include: THREAD });
  if (!ticket || ticket.raisedById !== userId) throw notFound('No such request.');
  return ticket;
}

helpdeskRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await ownTicket(req.params.id!, req.session.userId!));
  }),
);

/** Adding to it puts it back with the desk, even after it was resolved. */
helpdeskRouter.post(
  '/:id/messages',
  asyncHandler(async (req, res) => {
    const userId = req.session.userId!;
    const ticket = await ownTicket(req.params.id!, userId);
    const text = body.parse(req.body?.body);
    await prisma.supportTicket.update({
      where: { id: ticket.id },
      data: { status: T.OPEN, resolvedAt: null, messages: { create: { authorId: userId, body: text } } },
    });
    const to = ticket.takenById ? [ticket.takenById] : await desk();
    await ring(
      to.filter((id) => id !== userId),
      `${ticketRef(ticket.number)}: ${ticket.status === T.RESOLVED ? 'opened again' : 'a new message'}`,
      'From the person who asked.',
      `/platform/helpdesk/${ticket.id}`,
    );
    res.json(await ownTicket(ticket.id, userId));
  }),
);

/** The person says it is sorted. */
helpdeskRouter.post(
  '/:id/resolve',
  asyncHandler(async (req, res) => {
    const userId = req.session.userId!;
    const ticket = await ownTicket(req.params.id!, userId);
    if (ticket.status !== T.RESOLVED) await prisma.supportTicket.update({ where: { id: ticket.id }, data: { status: T.RESOLVED, resolvedAt: new Date() } });
    res.json(await ownTicket(ticket.id, userId));
  }),
);

/* -------------------------------------------------------------------------- */
/* The platform team: /api/platform/helpdesk                                  */
/* -------------------------------------------------------------------------- */

export const helpdeskDeskRouter = Router();
helpdeskDeskRouter.use(requireRole('ADMIN'), requirePlatform);

const hours = (from: Date, to: Date) => (to.getTime() - from.getTime()) / HOUR;
function median(xs: number[]): number | null {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return Math.round((s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2) * 10) / 10;
}
const pct = (n: number, of: number) => (of === 0 ? null : Math.round((n / of) * 100));

/** How the desk is doing: tickets raised in the last `days` days. */
export async function responseTimes(days: number, now = new Date()) {
  const since = new Date(now.getTime() - days * 24 * HOUR);
  const [recent, openNow, waitingOnDesk, overdueNow] = await Promise.all([
    prisma.supportTicket.findMany({
      where: { createdAt: { gte: since } },
      select: { createdAt: true, respondBy: true, resolveBy: true, firstResponseAt: true, resolvedAt: true, status: true, category: true, priority: true },
    }),
    prisma.supportTicket.count({ where: { status: { not: T.RESOLVED } } }),
    prisma.supportTicket.count({ where: { status: T.OPEN } }),
    prisma.supportTicket.count({ where: { status: T.OPEN, firstResponseAt: null, respondBy: { lt: now } } }),
  ]);
  const replied = recent.filter((t) => t.firstResponseAt);
  // Due by now: replied, or past its target without a reply (that counts as late).
  const dueReply = recent.filter((t) => t.firstResponseAt || t.respondBy < now);
  const resolved = recent.filter((t) => t.status === T.RESOLVED && t.resolvedAt);
  const dueResolve = recent.filter((t) => (t.status === T.RESOLVED && t.resolvedAt) || t.resolveBy < now);
  const byCategory: Partial<Record<SupportCategory, number>> = {};
  for (const t of recent) byCategory[t.category] = (byCategory[t.category] ?? 0) + 1;
  return {
    days,
    raised: recent.length,
    urgent: recent.filter((t) => t.priority === 'URGENT').length,
    medianFirstReplyHours: median(replied.map((t) => hours(t.createdAt, t.firstResponseAt!))),
    repliedOnTimePct: pct(dueReply.filter((t) => t.firstResponseAt && t.firstResponseAt <= t.respondBy).length, dueReply.length),
    resolved: resolved.length,
    medianResolveHours: median(resolved.map((t) => hours(t.createdAt, t.resolvedAt!))),
    resolvedOnTimePct: pct(dueResolve.filter((t) => t.resolvedAt && t.status === T.RESOLVED && t.resolvedAt <= t.resolveBy).length, dueResolve.length),
    openNow,
    waitingOnDesk,
    overdueNow,
    byCategory,
  };
}

const listQuery = z.object({
  status: z.enum(['ACTIVE', 'OPEN', 'WAITING', 'RESOLVED', 'ALL']).default('ACTIVE'),
  mine: z.coerce.boolean().optional(),
  days: z.coerce.number().int().min(1).max(365).default(30),
});

helpdeskDeskRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const q = listQuery.parse(req.query);
    const where: Prisma.SupportTicketWhereInput = {
      ...(q.status === 'ACTIVE' ? { status: { not: T.RESOLVED } } : q.status === 'ALL' ? {} : { status: q.status }),
      ...(q.mine ? { takenById: req.session.userId! } : {}),
    };
    const [tickets, stats] = await Promise.all([
      prisma.supportTicket.findMany({
        where,
        // Waiting on the desk first, the soonest due at the top.
        orderBy: [{ status: 'asc' }, { respondBy: 'asc' }],
        take: 200,
        select: {
          id: true,
          number: true,
          subject: true,
          category: true,
          priority: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          respondBy: true,
          resolveBy: true,
          firstResponseAt: true,
          raisedBy: { select: { fullName: true } },
          takenBy: { select: { id: true, fullName: true } },
        },
      }),
      responseTimes(q.days),
    ]);
    res.json({ tickets, stats, targets: TARGETS });
  }),
);

async function deskTicket(id: string) {
  const ticket = await prisma.supportTicket.findUnique({
    where: { id },
    include: { ...THREAD, raisedBy: { select: { fullName: true, email: true } }, takenBy: { select: { id: true, fullName: true } } },
  });
  if (!ticket) throw notFound('No such ticket.');
  const tenant = ticket.tenantId ? await prisma.tenant.findUnique({ where: { id: ticket.tenantId }, select: { name: true } }) : null;
  return { ...ticket, tenantName: tenant?.name ?? null };
}

helpdeskDeskRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    res.json(await deskTicket(req.params.id!));
  }),
);

/** A reply from the desk. The first one stops the first-reply clock. */
helpdeskDeskRouter.post(
  '/:id/messages',
  asyncHandler(async (req, res) => {
    const { body: text, resolve } = z.object({ body, resolve: z.boolean().default(false) }).parse(req.body);
    const ticket = await deskTicket(req.params.id!);
    const now = new Date();
    await prisma.supportTicket.update({
      where: { id: ticket.id },
      data: {
        status: resolve ? T.RESOLVED : T.WAITING,
        resolvedAt: resolve ? now : null,
        firstResponseAt: ticket.firstResponseAt ?? now,
        takenById: ticket.takenById ?? req.session.userId!,
        messages: { create: { authorId: req.session.userId!, fromDesk: true, body: text } },
      },
    });
    await ring(
      [ticket.raisedById],
      `${ticketRef(ticket.number)}: ${resolve ? 'the helpdesk marked it sorted' : 'the helpdesk replied'}`,
      resolve ? 'If it is not sorted, reply and it opens again.' : 'Open it to read the reply.',
      `/helpdesk/${ticket.id}`,
    );
    res.json(await deskTicket(ticket.id));
  }),
);

helpdeskDeskRouter.post(
  '/:id/status',
  asyncHandler(async (req, res) => {
    const { status } = z.object({ status: z.enum(['OPEN', 'RESOLVED']) }).parse(req.body);
    const ticket = await deskTicket(req.params.id!);
    if (status === ticket.status) throw badRequest(`It is already ${status.toLowerCase()}.`);
    await prisma.supportTicket.update({ where: { id: ticket.id }, data: { status, resolvedAt: status === 'RESOLVED' ? new Date() : null } });
    res.json(await deskTicket(ticket.id));
  }),
);

/** Take it on, or let it go back to the desk. */
helpdeskDeskRouter.post(
  '/:id/take',
  asyncHandler(async (req, res) => {
    const { take } = z.object({ take: z.boolean() }).parse(req.body);
    const ticket = await deskTicket(req.params.id!);
    await prisma.supportTicket.update({ where: { id: ticket.id }, data: { takenById: take ? req.session.userId! : null } });
    res.json(await deskTicket(ticket.id));
  }),
);
