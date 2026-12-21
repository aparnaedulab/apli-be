import { describe, expect, it } from 'vitest';
import { Role } from '@prisma/client';
import { db } from './setup.js';
import { systemRole } from './factories.js';
import { alertOnChange, backupCheck, systemChecks, type Check } from '../src/modules/ops/system.js';

/** System checks and alerts: the platform team hears when something goes wrong and when it comes right, once each. */

const HOUR = 3_600_000;

describe('system checks', () => {
  it('reads the last backup note', () => {
    const now = Date.parse('2027-01-20T10:00:00Z');
    const at = (h: number) => new Date(now - h * HOUR).toISOString();
    expect(backupCheck(null, now, false).level).toBe('warn');
    expect(backupCheck(null, now, true)).toMatchObject({ level: 'fail', detail: 'No backup has been made yet.' });
    expect(backupCheck({ at: at(3), ok: false, error: 'mysqldump exited 2' }, now, true)).toMatchObject({ level: 'fail', detail: expect.stringContaining('mysqldump exited 2') });
    expect(backupCheck({ at: at(30), ok: true, offsite: 'copied' }, now, true)).toMatchObject({ level: 'fail', detail: expect.stringContaining('30 hours ago') });
    expect(backupCheck({ at: at(3), ok: true, offsite: 'off' }, now, true).level).toBe('warn');
    expect(backupCheck({ at: at(3), ok: true, offsite: 'failed' }, now, true).level).toBe('warn');
    expect(backupCheck({ at: at(3), ok: true, offsite: 'copied', databaseBytes: 5_000_000, uploadsBytes: 1_000_000 }, now, true)).toMatchObject({ level: 'ok' });
  });

  it('checks the database and files for real', async () => {
    const checks = await systemChecks();
    expect(checks.map((c) => c.key)).toEqual(['database', 'uploads', 'disk', 'backup', 'mail']);
    expect(checks.find((c) => c.key === 'database')!.level).toBe('ok');
  });

  it('rings the platform team on a change only', async () => {
    const ops = await db.user.create({ data: { email: `ops-${Math.random()}@apli.example`, fullName: 'Demo Ops', passwordHash: 'x', role: Role.ADMIN } });
    await db.adminMember.create({ data: { userId: ops.id, roleId: (await systemRole('admin.super')).id, tenantId: null } });
    const author = await db.user.create({ data: { email: `author-${Math.random()}@apli.example`, fullName: 'Demo Author', passwordHash: 'x', role: Role.ADMIN } });
    await db.adminMember.create({ data: { userId: author.id, roleId: (await systemRole('admin.content')).id, tenantId: null } });
    await db.platformSetting.deleteMany({ where: { key: 'system.alertState' } });

    const posted: string[] = [];
    const post = async (t: string) => void posted.push(t);
    const set = (disk: Check['level'], mail: Check['level'] = 'warn'): Check[] => [
      { key: 'database', label: 'Database', level: 'ok', detail: 'Answering.' },
      { key: 'disk', label: 'Disk space', level: disk, detail: disk === 'ok' ? '40% free.' : '3% free.' },
      { key: 'mail', label: 'Email', level: mail, detail: 'Not set up.' },
    ];
    const bell = () => db.notification.findMany({ where: { type: 'system' }, orderBy: { createdAt: 'asc' } });

    // All well from the start, and mail being off is not an incident.
    expect(await alertOnChange(set('ok'), post)).toEqual([]);
    // The disk fills: one ring, to the platform team and not the content author.
    expect((await alertOnChange(set('fail'), post)).map((c) => c.key)).toEqual(['disk']);
    let rows = await bell();
    expect(rows.map((r) => r.userId)).toEqual([ops.id]);
    expect(rows[0]).toMatchObject({ title: 'Problem: disk space', link: '/platform/system' });
    expect(posted[0]).toMatch(/Disk space: 3% free/);
    // Still full: no second ring.
    expect(await alertOnChange(set('fail'), post)).toEqual([]);
    // Cleared: told once that it is back.
    await alertOnChange(set('ok'), post);
    rows = await bell();
    expect(rows.map((r) => r.title)).toEqual(['Problem: disk space', 'Resolved: disk space']);
    // A webhook that fails does not stop the bell.
    await alertOnChange(set('warn'), async () => Promise.reject(new Error('down')));
    expect((await bell()).length).toBe(3);
  });
});
