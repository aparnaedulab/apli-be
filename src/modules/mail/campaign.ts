import { Router, type Request } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { sendMail, mailIsConfigured } from '../../lib/mailer.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireRole } from '../../middleware/auth.js';
import { can } from '../roles/can.js';
import { isPlatform } from '../tenants/tenant.context.js';

/**
 * Email to a chosen list of people: /api/admin/mail-out.
 *
 * The university writes to its own students and placement cells; the
 * platform team also to company recruiters. People are chosen by filters,
 * the screen shows how many and a few names before anything goes, and every
 * send is kept with its filters and counts. Only active accounts are mailed.
 */

/** More than this at once is a newsletter system, not this screen. */
export const MAX_RECIPIENTS = 5000;

export const audienceSchema = z.object({
  kind: z.enum(['STUDENTS', 'PLACEMENT_CELLS', 'UNIVERSITY_ADMINS', 'RECRUITERS']),
  /** Platform team only: one university. Empty for every one. */
  tenantId: z.string().trim().min(1).optional(),
  collegeIds: z.array(z.string().trim().min(1)).max(500).optional().default([]),
  batchIds: z.array(z.string().trim().min(1)).max(500).optional().default([]),
  graduationYears: z.array(z.number().int().min(2000).max(2100)).max(20).optional().default([]),
});
export type Audience = z.infer<typeof audienceSchema>;

export const messageSchema = z.object({
  audience: audienceSchema,
  subject: z.string().trim().min(3, 'Write a subject.').max(200),
  body: z.string().trim().min(10, 'Write the message.').max(10000),
});

/** Whose people a sender may write to: a university its own, the platform team any. */
interface Sender {
  userId: string;
  tenantId: string | null;
}

function senderOf(req: Request): Sender {
  if (isPlatform(req)) return { userId: req.session.userId!, tenantId: null };
  const tenantId = req.session.tenantId;
  if (!tenantId) throw forbidden('This account is not linked to an institution.');
  return { userId: req.session.userId!, tenantId };
}

/** The users an audience names: active accounts only, each once. */
function whereFor(sender: Sender, a: Audience): Prisma.UserWhereInput {
  const tenantId = sender.tenantId ?? a.tenantId ?? null;
  if (sender.tenantId && a.tenantId && a.tenantId !== sender.tenantId) throw forbidden('You can write only to your own university’s people.');
  const colleges: Prisma.CollegeWhereInput = { ...(tenantId ? { tenantId } : {}), ...(a.collegeIds.length ? { id: { in: a.collegeIds } } : {}) };

  switch (a.kind) {
    case 'STUDENTS': {
      const inBatch: Prisma.BatchMembershipWhereInput = {
        batch: { ...(tenantId ? { tenantId } : {}), ...(a.collegeIds.length ? { collegeId: { in: a.collegeIds } } : {}), ...(a.batchIds.length ? { id: { in: a.batchIds } } : {}) },
      };
      const candidate: Prisma.CandidateWhereInput = {
        ...(a.graduationYears.length ? { graduationYear: { in: a.graduationYears } } : {}),
        // A batch filter reads membership; otherwise the student's college, or a batch in scope.
        ...(a.batchIds.length ? { batchMemberships: { some: inBatch } } : { OR: [{ college: colleges }, { batchMemberships: { some: inBatch } }] }),
      };
      return { isActive: true, candidate };
    }
    case 'PLACEMENT_CELLS':
      return { isActive: true, campusMember: { college: colleges } };
    case 'UNIVERSITY_ADMINS':
      if (!tenantId) throw badRequest('Choose a university.');
      return { isActive: true, adminMember: { tenantId } };
    case 'RECRUITERS':
      if (sender.tenantId) throw forbidden('Only the platform team writes to company recruiters.');
      return { isActive: true, companyMember: { company: { status: 'VERIFIED' } } };
  }
}

async function preview(sender: Sender, a: Audience) {
  const where = whereFor(sender, a);
  const [count, sample] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({ where, select: { fullName: true }, orderBy: { fullName: 'asc' }, take: 8 }),
  ]);
  return { count, sample: sample.map((s) => s.fullName), tooMany: count > MAX_RECIPIENTS, max: MAX_RECIPIENTS };
}

const escapeHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The message as it goes out, signed by whoever sent it. */
export function compose(subject: string, body: string, from: string) {
  const footer = `Sent by ${from} through Apli.ai, because you have an account there.`;
  const paragraphs = body
    .split(/\n{2,}/)
    .map((p) => `<p style="margin:0 0 14px">${escapeHtml(p).replace(/\n/g, '<br />')}</p>`)
    .join('');
  return {
    subject,
    text: `${body}\n\n--\n${footer}`,
    html: `<div style="font-family:Arial,sans-serif;font-size:15px;line-height:1.55;color:#1d2433;max-width:620px">${paragraphs}<p style="margin:24px 0 0;font-size:12px;color:#6b7385">${escapeHtml(footer)}</p></div>`,
  };
}

/**
 * Sends a recorded campaign, one message at a time, keeping its counts as it
 * goes. Never throws: a failure is counted and its first reason kept.
 */
export async function deliver(campaignId: string, where: Prisma.UserWhereInput, message: { subject: string; text: string; html: string }) {
  const people = await prisma.user.findMany({ where, select: { email: true }, take: MAX_RECIPIENTS });
  let sent = 0;
  let failed = 0;
  let lastError: string | null = null;
  for (const [i, p] of people.entries()) {
    const r = await sendMail({ to: p.email, ...message });
    if (r.sent) sent++;
    else {
      failed++;
      lastError ??= r.reason;
    }
    // Progress every 25, so the screen can show it moving.
    if (i % 25 === 24) await prisma.mailCampaign.update({ where: { id: campaignId }, data: { sent, failed, lastError } });
  }
  await prisma.mailCampaign.update({ where: { id: campaignId }, data: { sent, failed, lastError, status: 'DONE', finishedAt: new Date() } });
}

async function signature(sender: Sender) {
  if (!sender.tenantId) return 'the Apli.ai team';
  const t = await prisma.tenant.findUnique({ where: { id: sender.tenantId }, select: { name: true } });
  return t?.name ?? 'your university';
}

export const mailOutRouter = Router();
mailOutRouter.use(requireRole('ADMIN'), can('mail:send'));

/** POST /preview { audience } - how many, and a few names, before anything is sent. */
mailOutRouter.post(
  '/preview',
  asyncHandler(async (req, res) => {
    const { audience } = z.object({ audience: audienceSchema }).parse(req.body);
    res.json({ ...(await preview(senderOf(req), audience)), mailReady: mailIsConfigured() });
  }),
);

/** POST / { audience, subject, body } - records it and starts sending. */
mailOutRouter.post(
  '/',
  asyncHandler(async (req, res) => {
    const sender = senderOf(req);
    const input = messageSchema.parse(req.body);
    const p = await preview(sender, input.audience);
    if (p.count === 0) throw badRequest('Nobody matches those choices.');
    if (p.tooMany) throw badRequest(`That is ${p.count} people; send to at most ${MAX_RECIPIENTS} at a time.`);
    const campaign = await prisma.mailCampaign.create({
      data: { tenantId: sender.tenantId, sentById: sender.userId, subject: input.subject, body: input.body, audience: input.audience, recipients: p.count },
    });
    const message = compose(input.subject, input.body, await signature(sender));
    // Sending takes a while for a long list: answer now, keep going in the background.
    void deliver(campaign.id, whereFor(sender, input.audience), message).catch(async (e) => {
      await prisma.mailCampaign.update({ where: { id: campaign.id }, data: { status: 'DONE', finishedAt: new Date(), lastError: String(e) } }).catch(() => undefined);
    });
    res.status(202).json({ campaign: { id: campaign.id, recipients: p.count, status: 'SENDING' } });
  }),
);

/** GET / - what this university (or the platform team) has sent, newest first. */
mailOutRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const sender = senderOf(req);
    const rows = await prisma.mailCampaign.findMany({
      where: { tenantId: sender.tenantId },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { id: true, subject: true, audience: true, recipients: true, sent: true, failed: true, status: true, lastError: true, createdAt: true, finishedAt: true, sentById: true },
    });
    const names = new Map(
      (await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.sentById).filter((x): x is string => Boolean(x)) } }, select: { id: true, fullName: true } })).map((u) => [u.id, u.fullName]),
    );
    res.json({ campaigns: rows.map(({ sentById, ...r }) => ({ ...r, sentBy: sentById ? (names.get(sentById) ?? null) : null })) });
  }),
);

/** GET /:id - one send, with its message. */
mailOutRouter.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const sender = senderOf(req);
    const c = await prisma.mailCampaign.findFirst({ where: { id: z.string().min(1).parse(req.params.id), tenantId: sender.tenantId } });
    if (!c) throw notFound('No such email.');
    res.json({ campaign: c });
  }),
);
