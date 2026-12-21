import { Router } from 'express';
import { constants, promises as fs } from 'node:fs';
import { statfs } from 'node:fs/promises';
import path from 'node:path';
import { env } from '../../config/env.js';
import { mailIsConfigured } from '../../lib/mailer.js';
import { prisma } from '../../lib/prisma.js';
import { requireRole } from '../../middleware/auth.js';
import { asyncHandler } from '../../middleware/errorHandler.js';
import { CONTENT_AUTHOR_ROLE } from '../auth/auth.service.js';
import { requirePlatform } from '../tenants/tenant.context.js';

/**
 * How the system is: the checks behind the platform team's System page, and
 * the watcher that rings the team's bell when one of them goes wrong.
 *
 * The backups themselves are made outside the server, by deploy/backup.sh on
 * a systemd timer; the server only reads the note that script leaves behind.
 * A server that is down cannot report that it is down, so deploy/healthcheck.sh
 * watches /api/health from outside as well.
 */

export type Level = 'ok' | 'warn' | 'fail';
export interface Check {
  key: 'database' | 'uploads' | 'disk' | 'backup' | 'mail';
  label: string;
  level: Level;
  detail: string;
}
export interface LastBackup {
  at: string;
  ok: boolean;
  name?: string;
  databaseBytes?: number;
  uploadsBytes?: number;
  offsite?: 'copied' | 'failed' | 'off';
  error?: string;
}

const DISK_WARN_PCT = 15;
const DISK_FAIL_PCT = 5;

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(n < 10 * 1024 * 1024 ? 1 : 0)} MB`;
const hoursAgo = (iso: string, now: number) => (now - new Date(iso).getTime()) / 3_600_000;
const ago = (h: number) => (h < 1 ? 'less than an hour ago' : h < 48 ? `${Math.round(h)} hours ago` : `${Math.round(h / 24)} days ago`);

async function database(): Promise<Check> {
  const started = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    const ms = Date.now() - started;
    return { key: 'database', label: 'Database', level: ms > 1000 ? 'warn' : 'ok', detail: ms > 1000 ? `Answering slowly (${ms} ms).` : `Answering (${ms} ms).` };
  } catch {
    return { key: 'database', label: 'Database', level: 'fail', detail: 'Not answering.' };
  }
}

async function uploads(): Promise<Check> {
  try {
    await fs.access(path.resolve(env.UPLOAD_DIR), constants.W_OK);
    return { key: 'uploads', label: 'Uploaded files', level: 'ok', detail: 'The folder is there and can be written to.' };
  } catch {
    return { key: 'uploads', label: 'Uploaded files', level: 'fail', detail: 'The uploads folder is missing or cannot be written to. Logos and files cannot be saved.' };
  }
}

async function disk(): Promise<Check> {
  try {
    const s = await statfs(path.resolve(env.UPLOAD_DIR));
    const free = s.bavail * s.bsize;
    const pct = Math.round((s.bavail / s.blocks) * 100);
    const level: Level = pct < DISK_FAIL_PCT ? 'fail' : pct < DISK_WARN_PCT ? 'warn' : 'ok';
    return { key: 'disk', label: 'Disk space', level, detail: `${pct}% free (${(free / 1024 ** 3).toFixed(1)} GB).` };
  } catch {
    return { key: 'disk', label: 'Disk space', level: 'warn', detail: 'Could not read the free space.' };
  }
}

export async function lastBackup(): Promise<LastBackup | null> {
  if (!env.BACKUP_DIR) return null;
  try {
    return JSON.parse(await fs.readFile(path.join(env.BACKUP_DIR, 'latest.json'), 'utf8')) as LastBackup;
  } catch {
    return null;
  }
}

export function backupCheck(last: LastBackup | null, now: number, configured = Boolean(env.BACKUP_DIR)): Check {
  const base = { key: 'backup' as const, label: 'Backups' };
  if (!configured) return { ...base, level: 'warn', detail: 'Not set up: BACKUP_DIR is not set, so the server cannot see the nightly backups.' };
  if (!last) return { ...base, level: 'fail', detail: 'No backup has been made yet.' };
  const h = hoursAgo(last.at, now);
  if (!last.ok) return { ...base, level: 'fail', detail: `The last backup failed ${ago(h)}${last.error ? `: ${last.error}` : '.'}` };
  if (h > env.BACKUP_MAX_AGE_HOURS) return { ...base, level: 'fail', detail: `The last backup was ${ago(h)}. Backups run nightly.` };
  const size = last.databaseBytes ? ` Database ${mb(last.databaseBytes)}, files ${mb(last.uploadsBytes ?? 0)}.` : '';
  if (last.offsite === 'failed') return { ...base, level: 'warn', detail: `Made ${ago(h)}, but the copy to the second location failed.${size}` };
  if (last.offsite !== 'copied') return { ...base, level: 'warn', detail: `Made ${ago(h)}, kept on this machine only. Set BACKUP_REMOTE so a copy is kept elsewhere.${size}` };
  return { ...base, level: 'ok', detail: `Made ${ago(h)} and copied to the second location.${size}` };
}

function mail(): Check {
  const on = mailIsConfigured();
  return { key: 'mail', label: 'Email', level: on ? 'ok' : 'warn', detail: on ? 'Set up.' : 'Not set up: invitations and alerts are not emailed.' };
}

export async function systemChecks(now = Date.now()): Promise<Check[]> {
  const [db, up, dk, last] = await Promise.all([database(), uploads(), disk(), lastBackup()]);
  return [db, up, dk, backupCheck(last, now), mail()];
}

/* -------------------------------------------------------------------------- */
/* Alerts                                                                      */
/* -------------------------------------------------------------------------- */

const STATE_KEY = 'system.alertState';
type State = Partial<Record<Check['key'], Level>>;

/** The platform team, without content authors. */
async function team(): Promise<string[]> {
  const rows = await prisma.adminMember.findMany({
    where: { tenantId: null, user: { isActive: true }, NOT: { role: { key: CONTENT_AUTHOR_ROLE } } },
    select: { userId: true },
  });
  return rows.map((r) => r.userId);
}

export type Poster = (text: string) => Promise<void>;
export const webhookPoster: Poster = async (text) => {
  if (!env.ALERT_WEBHOOK_URL) return;
  // Slack and Google Chat read `text`; Teams' workflow webhooks accept it too.
  await fetch(env.ALERT_WEBHOOK_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal: AbortSignal.timeout(10_000) });
};

/**
 * Compares the checks with what was last seen and tells the team about each
 * change only: a check going wrong, or coming right again. Mail being off is
 * a setting, not an incident, and does not ring.
 */
export async function alertOnChange(checks: Check[], post: Poster = webhookPoster): Promise<Check[]> {
  const row = await prisma.platformSetting.findUnique({ where: { key: STATE_KEY } });
  const before = (row?.value ?? {}) as State;
  const changed = checks.filter((c) => c.key !== 'mail' && (before[c.key] ?? 'ok') !== c.level && (c.level !== 'ok' || before[c.key]));
  const after: State = Object.fromEntries(checks.map((c) => [c.key, c.level]));
  await prisma.platformSetting.upsert({ where: { key: STATE_KEY }, create: { key: STATE_KEY, value: after }, update: { value: after } });
  if (changed.length === 0) return [];

  const users = await team();
  const lines = changed.map((c) => (c.level === 'ok' ? `${c.label}: back to normal. ${c.detail}` : `${c.label}: ${c.detail}`));
  const worst = changed.some((c) => c.level === 'fail') ? 'Problem' : changed.every((c) => c.level === 'ok') ? 'Resolved' : 'Warning';
  const title = `${worst}: ${changed.map((c) => c.label.toLowerCase()).join(', ')}`;
  if (users.length) {
    await prisma.notification.createMany({ data: users.map((userId) => ({ userId, type: 'system', title, body: lines.join(' '), link: '/platform/system' })) });
  }
  await post(`Apli.ai - ${title}\n${lines.join('\n')}`).catch(() => undefined);
  return changed;
}

let timer: NodeJS.Timeout | null = null;
export function startSystemWatch(everyMs = 10 * 60_000) {
  const run = () => systemChecks().then((c) => alertOnChange(c)).catch((e) => console.error('system watch failed:', e));
  setTimeout(run, 30_000).unref();
  timer = setInterval(run, everyMs);
  timer.unref();
}
export function stopSystemWatch() {
  if (timer) clearInterval(timer);
  timer = null;
}

/* -------------------------------------------------------------------------- */
/* GET /api/platform/system                                                    */
/* -------------------------------------------------------------------------- */

export const systemRouter = Router();
systemRouter.use(requireRole('ADMIN'), requirePlatform);

systemRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const [checks, backup] = await Promise.all([systemChecks(), lastBackup()]);
    res.json({
      checks,
      backup,
      alerts: { bell: true, webhook: Boolean(env.ALERT_WEBHOOK_URL) },
      uptimeSeconds: Math.round(process.uptime()),
      version: process.env.npm_package_version ?? null,
    });
  }),
);
