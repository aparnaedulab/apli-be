import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from './setup.js';
import {
  companySignedUp,
  getEmailEvents,
  resetEmailEvents,
  saveEmailEvents,
  DEFAULT_EMAIL_EVENTS,
} from '../src/modules/mail/emailEvents.js';
import type { MailMessage } from '../src/lib/mailer.js';

/**
 * The "company signs up" email event. Nothing is really sent: every call
 * passes a stand-in mailer.
 */
const send = vi.fn(async (_m: MailMessage) => ({ sent: true as const }));

beforeEach(async () => {
  send.mockClear();
  await resetEmailEvents();
});

const admin = (n: string, isActive = true) =>
  db.user.create({ data: { email: `sa-${n}-${Math.random()}@apli.example`, fullName: 'Demo Super', passwordHash: 'x', role: 'ADMIN', isActive } });

const signup = {
  companyId: 'c1',
  companyName: 'Demo Mail Co',
  personName: 'Demo Person',
  personEmail: 'person@demo-mail.example',
  city: 'Pune',
  businessTypeName: 'Private Limited company',
};

describe('when a company signs up', () => {
  it('by default emails the person who signed up and every active super admin', async () => {
    const a = await admin('a');
    const off = await admin('off', false);
    const results = await companySignedUp(signup, send);

    const to = send.mock.calls.map(([m]) => m.to);
    expect(to).toContain('person@demo-mail.example');
    expect(to).toContain(a.email);
    expect(to).not.toContain(off.email);
    expect(results.every((r) => r.result.sent)).toBe(true);

    const toCompany = send.mock.calls.find(([m]) => m.to === 'person@demo-mail.example')![0];
    expect(toCompany.subject).toContain('Demo Mail Co');
    expect(toCompany.text).toContain('Hello Demo,');
    const toAdmin = send.mock.calls.find(([m]) => m.to === a.email)![0];
    expect(toAdmin.subject).toBe('New company to verify: Demo Mail Co');
    expect(toAdmin.text).toContain('Signed up by: Demo Person (person@demo-mail.example)');
    expect(toAdmin.text).toContain('/platform/companies?status=PENDING&id=c1');
  });

  it('follows the settings: off, company only, or extra addresses, each address once', async () => {
    const a = await admin('b');
    await saveEmailEvents({ 'company.signup': { enabled: false, toCompany: true, toSuperAdmins: true, extra: [] } }, a.id);
    expect(await companySignedUp(signup, send)).toEqual([]);

    await saveEmailEvents(
      { 'company.signup': { enabled: true, toCompany: true, toSuperAdmins: false, extra: ['Ops@Demo-Ops.example', 'person@demo-mail.example'] } },
      a.id,
    );
    await companySignedUp(signup, send);
    expect(send.mock.calls.map(([m]) => m.to).sort()).toEqual(['ops@demo-ops.example', 'person@demo-mail.example']);
  });

  it('never throws when a send fails', async () => {
    await admin('c');
    const failing = vi.fn(async () => {
      throw new Error('relay down');
    });
    const results = await companySignedUp(signup, failing);
    expect(results.length).toBeGreaterThan(0);
    expect(results.every((r) => !r.result.sent)).toBe(true);
  });

  it('refuses settings that are not addresses, and starts from the defaults', async () => {
    const a = await admin('d');
    expect(await getEmailEvents()).toEqual(DEFAULT_EMAIL_EVENTS);
    await expect(
      saveEmailEvents({ 'company.signup': { enabled: true, toCompany: true, toSuperAdmins: true, extra: ['not-an-email'] } }, a.id),
    ).rejects.toBeTruthy();
  });

  it('sends nothing through the real mailer while tests run', async () => {
    await admin('e');
    expect(await companySignedUp(signup)).toEqual([]);
  });
});
