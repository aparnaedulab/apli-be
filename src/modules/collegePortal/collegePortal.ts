import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { TenantStatus } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { AppError, badRequest, conflict, notFound } from '../../lib/errors.js';
import { imageUpload } from '../../lib/upload.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { requireCollegeId, requireRole } from '../../middleware/auth.js';
import { can } from '../roles/can.js';
import { saveTenantAsset } from '../tenants/assets.js';
import { colourSchema, imageRef, slugSchema } from '../tenants/onboarding.schemas.js';

/**
 * A college's own branded sign-in page: /c/<slug>. The same sign-in as
 * everywhere, dressed in the college's name, logo and colour, with its
 * placement cell's contact beside it - the address a college prints on its
 * notice board. Its placement officer sets it up and decides when it is live.
 */

const blank = (max: number) => z.string().trim().max(max).optional().or(z.literal(''));
const phone = z
  .string()
  .trim()
  .max(24)
  .refine((v) => v === '' || /^\+?[0-9][0-9\s-]{6,20}$/.test(v), 'Enter a phone number, for example +91 90000 00000.')
  .optional();

export const portalSchema = z.object({
  portalSlug: slugSchema,
  portalLive: z.boolean(),
  logoUrl: imageRef,
  brandColor: colourSchema.optional().or(z.literal('')),
  tagline: blank(160),
  supportEmail: z.string().trim().toLowerCase().email('Enter a valid email address.').optional().or(z.literal('')),
  supportPhone: phone,
  officeHours: blank(120),
});

const SELECT = {
  id: true,
  name: true,
  code: true,
  city: true,
  state: true,
  address: true,
  pincode: true,
  portalSlug: true,
  portalLive: true,
  logoUrl: true,
  brandColor: true,
  tagline: true,
  supportEmail: true,
  supportPhone: true,
  officeHours: true,
  tenant: { select: { name: true, shortName: true, slug: true, brandColor: true, faviconUrl: true, status: true } },
} as const;

/** A first suggestion for the address: the college code, made safe. */
export const suggestSlug = (code: string) =>
  code
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .padEnd(3, '0');

/* ---------------------------------------------------------------- the officer */

export const collegePortalRouter = Router();
collegePortalRouter.use(requireRole('CAMPUS'));

collegePortalRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const c = await prisma.college.findUniqueOrThrow({ where: { id: requireCollegeId(req) }, select: SELECT });
    res.json({ ...c, suggestedSlug: suggestSlug(c.code) });
  }),
);

collegePortalRouter.put(
  '/',
  can('team:manage'),
  asyncHandler(async (req, res) => {
    const collegeId = requireCollegeId(req);
    const p = portalSchema.parse(req.body);
    // One address space for universities and colleges, so a printed link is never ambiguous.
    const [college, tenant] = await Promise.all([
      prisma.college.findFirst({ where: { portalSlug: p.portalSlug, id: { not: collegeId } }, select: { id: true } }),
      prisma.tenant.findUnique({ where: { slug: p.portalSlug }, select: { id: true } }),
    ]);
    if (college || tenant) throw conflict('That address is taken. Try another.');
    const c = await prisma.college.update({
      where: { id: collegeId },
      data: {
        portalSlug: p.portalSlug,
        portalLive: p.portalLive,
        logoUrl: p.logoUrl || null,
        brandColor: p.brandColor || null,
        tagline: p.tagline || null,
        supportEmail: p.supportEmail || null,
        supportPhone: p.supportPhone || null,
        officeHours: p.officeHours || null,
      },
      select: SELECT,
    });
    res.json({ ...c, suggestedSlug: suggestSlug(c.code) });
  }),
);

/** The logo: stored, its address returned; nothing changes until the portal is saved with it. */
collegePortalRouter.post(
  '/logo',
  can('team:manage'),
  imageUpload.single('file'),
  asyncHandler(async (req, res) => {
    if (!req.file) throw badRequest('Choose an image to upload.');
    res.status(201).json({ url: await saveTenantAsset('logo', req.file.buffer) });
  }),
);

/* ---------------------------------------------------------------- the public */

export const collegePortalPublicRouter = Router();

const lookupLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 60,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests. Try again in a minute.' } },
});

const NOT_HERE = 'There is no placement portal at this address. Check the link you were given.';

/**
 * GET /api/public/college-portals/:slug - only a live portal at a live
 * university, and only what the page paints. Shaped like an institution's
 * own, so one sign-in page draws both.
 */
collegePortalPublicRouter.get(
  '/:slug',
  lookupLimiter,
  asyncHandler(async (req, res) => {
    const slug = String(req.params.slug ?? '').trim().toLowerCase();
    if (!/^[a-z0-9-]{1,64}$/.test(slug)) throw notFound(NOT_HERE);
    const c = await prisma.college.findUnique({ where: { portalSlug: slug }, select: SELECT });
    if (!c || !c.portalLive || c.tenant.status === TenantStatus.DRAFT) throw notFound(NOT_HERE);
    if (c.tenant.status === TenantStatus.SUSPENDED) {
      throw new AppError(503, 'TENANT_UNAVAILABLE', `The ${c.name} placement portal is temporarily unavailable. Please try again later.`);
    }
    res.json({
      tenant: {
        name: c.name,
        shortName: null,
        slug: c.portalSlug,
        tagline: c.tagline,
        logoUrl: c.logoUrl,
        faviconUrl: c.tenant.faviconUrl,
        brandColor: c.brandColor ?? c.tenant.brandColor,
        supportEmail: c.supportEmail,
        supportPhone: c.supportPhone,
        supportAltPhone: null,
        supportWhatsapp: null,
        officeHours: c.officeHours,
        address: c.address,
        city: c.city,
        state: c.state,
        pincode: c.pincode,
      },
      partOf: { name: c.tenant.name, shortName: c.tenant.shortName, slug: c.tenant.slug },
    });
  }),
);
