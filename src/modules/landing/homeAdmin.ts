import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../../lib/prisma.js';
import { notFound } from '../../lib/errors.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireRole } from '../../middleware/auth.js';
import { requirePlatform } from '../tenants/tenant.context.js';

/**
 * The home page from the platform console: which student reviews it shows,
 * and the few lines of text the team may reword without a release.
 *
 * Text is stored as overrides. A field left empty shows the page's own
 * wording, so clearing a field always gets back to something sensible.
 */

const KEY = 'home.text';
const line = (max: number) => z.string().trim().max(max).optional().default('');

export const homeTextSchema = z.object({
  /** Above the headline. */
  eyebrow: line(80),
  /** The headline, in two lines; the second is set in the accent. */
  title1: line(60),
  title2: line(60),
  lede: line(320),
  /** The last call before the footer. */
  final: line(120),
  /** Under the logo in the footer. */
  tagline: line(80),
  /** A one-line notice across the top of the page; empty for none. */
  notice: line(200),
});
export type HomeText = z.infer<typeof homeTextSchema>;
const EMPTY: HomeText = homeTextSchema.parse({});

export async function homeText(): Promise<HomeText> {
  const row = await prisma.platformSetting.findUnique({ where: { key: KEY } });
  const parsed = homeTextSchema.safeParse(row?.value ?? {});
  return parsed.success ? parsed.data : EMPTY;
}

async function saveHomeText(text: HomeText, userId: string) {
  await prisma.platformSetting.upsert({
    where: { key: KEY },
    create: { key: KEY, value: text, updatedById: userId },
    update: { value: text, updatedById: userId },
  });
}

const STATUS = z.enum(['PENDING', 'APPROVED', 'HIDDEN']);

/** Reviews students offered for the home page, newest first. Signed with course and year, as the page would. */
async function offered(status: z.infer<typeof STATUS>) {
  const rows = await prisma.workSimulationReview.findMany({
    where: { onHomePage: true, comment: { not: null }, homeStatus: status },
    orderBy: { updatedAt: 'desc' },
    take: 200,
    select: {
      id: true,
      stars: true,
      comment: true,
      updatedAt: true,
      homeDecidedAt: true,
      run: { select: { simulation: { select: { title: true } }, candidate: { select: { course: true, specialisation: true, graduationYear: true } } } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    stars: r.stars,
    quote: r.comment!,
    on: r.run.simulation.title,
    who: [r.run.candidate.course, r.run.candidate.specialisation, r.run.candidate.graduationYear].filter(Boolean).join(', ') || 'A student',
    // The home page shows four and five stars only.
    shown: r.stars >= 4,
    updatedAt: r.updatedAt,
    decidedAt: r.homeDecidedAt,
  }));
}

async function counts() {
  const g = await prisma.workSimulationReview.groupBy({ by: ['homeStatus'], where: { onHomePage: true, comment: { not: null } }, _count: true });
  const of = (s: string) => g.find((x) => x.homeStatus === s)?._count ?? 0;
  return { PENDING: of('PENDING'), APPROVED: of('APPROVED'), HIDDEN: of('HIDDEN') };
}

/** /api/platform/home - the platform team only. */
export const homeAdminRouter = Router();
homeAdminRouter.use(requireRole('ADMIN'), requirePlatform);

homeAdminRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const status = STATUS.catch('PENDING').parse(req.query.status);
    res.json({ text: await homeText(), status, reviews: await offered(status), counts: await counts() });
  }),
);

homeAdminRouter.put(
  '/text',
  asyncHandler(async (req, res) => {
    const text = homeTextSchema.parse(req.body);
    await saveHomeText(text, req.session.userId!);
    res.json({ text });
  }),
);

homeAdminRouter.post(
  '/reviews/:id',
  asyncHandler(async (req, res) => {
    const { decision } = z.object({ decision: z.enum(['APPROVED', 'HIDDEN', 'PENDING']) }).parse(req.body);
    const id = z.string().min(1).parse(req.params.id);
    const done = await prisma.workSimulationReview.updateMany({
      where: { id, onHomePage: true },
      data: { homeStatus: decision, homeDecidedAt: decision === 'PENDING' ? null : new Date(), homeDecidedBy: decision === 'PENDING' ? null : req.session.userId! },
    });
    if (done.count === 0) throw notFound('That review is not offered for the home page.');
    res.json({ counts: await counts() });
  }),
);
