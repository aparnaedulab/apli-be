import { Router } from 'express';
import argon2 from 'argon2';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../../lib/prisma.js';
import { badRequest, conflict, unauthorized } from '../../lib/errors.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { hashRecovery, matchStep, newRecoveryCodes, newSecret, otpauthUri, seal, unseal } from '../../lib/totp.js';

declare module 'express-session' {
  interface SessionData {
    /** Password accepted, code not yet: who, since when, and how many tries. */
    pending2fa?: { userId: string; at: number; tries: number };
  }
}

/**
 * Optional two-factor sign-in with an authenticator app.
 *
 * Anyone may turn it on for their own account. Once on, signing in takes the
 * password and then a six-digit code from the app, or one of the recovery
 * codes shown when it was turned on - each of those works once.
 */

/** How long the code step waits after the password, and how many tries it allows. */
export const PENDING_MS = 5 * 60 * 1000;
export const MAX_TRIES = 5;

const codeSchema = z.object({ code: z.string().trim().min(6, 'Enter the code.').max(20) });

/**
 * Checks a code for a user who has two-factor on: an authenticator code not
 * used before, or an unused recovery code (which is then spent). True if it
 * let them in.
 */
export async function checkCode(userId: string, code: string): Promise<boolean> {
  const u = await prisma.user.findUnique({ where: { id: userId }, select: { totpSecret: true, totpEnabledAt: true, totpLastStep: true, totpRecovery: true } });
  if (!u?.totpSecret || !u.totpEnabledAt) return false;
  const step = matchStep(unseal(u.totpSecret), code, u.totpLastStep);
  if (step !== null) {
    // Only if no other request used this step first.
    const done = await prisma.user.updateMany({ where: { id: userId, OR: [{ totpLastStep: null }, { totpLastStep: { lt: step } }] }, data: { totpLastStep: step } });
    return done.count === 1;
  }
  const left = Array.isArray(u.totpRecovery) ? (u.totpRecovery as string[]) : [];
  const h = hashRecovery(code);
  if (!left.includes(h)) return false;
  await prisma.user.update({ where: { id: userId }, data: { totpRecovery: left.filter((x) => x !== h) } });
  return true;
}

export const hasTwoFactor = async (userId: string) =>
  Boolean((await prisma.user.findUnique({ where: { id: userId }, select: { totpEnabledAt: true } }))?.totpEnabledAt);

/** /api/auth/two-factor - the signed-in person's own setting. */
export const twoFactorRouter = Router();
twoFactorRouter.use((req, _res, next) => (req.session.userId ? next() : next(unauthorized())));

twoFactorRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: req.session.userId! }, select: { totpEnabledAt: true, totpRecovery: true } });
    res.json({ enabled: Boolean(u.totpEnabledAt), enabledAt: u.totpEnabledAt, recoveryLeft: Array.isArray(u.totpRecovery) ? u.totpRecovery.length : 0 });
  }),
);

/** POST /setup - a new secret to add to the app. Nothing changes at sign-in until /enable. */
twoFactorRouter.post(
  '/setup',
  asyncHandler(async (req, res) => {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: req.session.userId! }, select: { email: true, totpEnabledAt: true } });
    if (u.totpEnabledAt) throw conflict('Two-factor sign-in is already on. Turn it off first to set up a new app.');
    const secret = newSecret();
    await prisma.user.update({ where: { id: req.session.userId! }, data: { totpSecret: seal(secret), totpLastStep: null, totpRecovery: [] } });
    res.json({ key: secret.match(/.{1,4}/g)!.join(' '), uri: otpauthUri(secret, u.email) });
  }),
);

/** POST /enable { code } - the first code from the app proves it is set up; recovery codes are shown once. */
twoFactorRouter.post(
  '/enable',
  asyncHandler(async (req, res) => {
    const { code } = codeSchema.parse(req.body);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: req.session.userId! }, select: { totpSecret: true, totpEnabledAt: true } });
    if (u.totpEnabledAt) throw conflict('Two-factor sign-in is already on.');
    if (!u.totpSecret) throw badRequest('Start the setup first.');
    const step = matchStep(unseal(u.totpSecret), code);
    if (step === null) throw badRequest('That code does not match. Check the time on your phone is set automatically, and try the newest code.', { field: 'code' });
    const recovery = newRecoveryCodes();
    await prisma.user.update({
      where: { id: req.session.userId! },
      data: { totpEnabledAt: new Date(), totpLastStep: step, totpRecovery: recovery.map(hashRecovery) },
    });
    res.json({ enabled: true, recovery });
  }),
);

/** POST /disable { password, code } - both, so a forgotten open laptop is not enough. */
twoFactorRouter.post(
  '/disable',
  asyncHandler(async (req, res) => {
    const { password, code } = z.object({ password: z.string().min(1, 'Enter your password.').max(200), code: z.string().trim().min(6, 'Enter a code.').max(20) }).parse(req.body);
    const u = await prisma.user.findUniqueOrThrow({ where: { id: req.session.userId! }, select: { passwordHash: true, totpEnabledAt: true } });
    if (!u.totpEnabledAt) throw conflict('Two-factor sign-in is not on.');
    const ok = u.passwordHash ? await argon2.verify(u.passwordHash, password).catch(() => false) : false;
    if (!ok) throw badRequest('That password is not right.', { field: 'password' });
    if (!(await checkCode(req.session.userId!, code))) throw badRequest('That code does not match.', { field: 'code' });
    await prisma.user.update({ where: { id: req.session.userId! }, data: { totpSecret: null, totpEnabledAt: null, totpLastStep: null, totpRecovery: Prisma.DbNull } });
    res.json({ enabled: false });
  }),
);
