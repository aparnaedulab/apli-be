import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { CompanyStatus, Role } from '@prisma/client';
import { db } from './setup.js';
import { systemRole } from './factories.js';
import { registerCompany } from '../src/modules/company/registration.service.js';
import { authenticate } from '../src/modules/auth/auth.service.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { companyDecisionToCompany, companyResubmittedToAdmin } from '../src/modules/mail/emailEvents.js';

/**
 * On hold: Apli.ai needs something from a company before verifying it. The
 * company is sent a message, may sign in only to fix its sign-up, and sends
 * it back to the queue. Rejection stays final; hold is the way back.
 */

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});
beforeEach(async () => {
  await systemRole('company.owner');
});

type Session = Partial<SessionData>;

async function serve(mount: (app: express.Express) => Promise<void>, session: Session) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: Session }).session = { ...session };
    next();
  });
  await mount(app);
  app.use(errorHandler);
  const server = app.listen(0);
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };
}

async function desk() {
  const { companiesRouter } = await import('../src/modules/admin/companies.routes.js');
  const user = await db.user.create({ data: { email: `ops-${Math.random()}@apli.example`, fullName: 'Demo Reviewer', passwordHash: 'x', role: Role.ADMIN } });
  await db.adminMember.create({ data: { userId: user.id, roleId: (await systemRole('admin.super')).id } });
  return serve(async (app) => void app.use('/admin/companies', companiesRouter), { userId: user.id, role: Role.ADMIN, isPlatform: true } as Session);
}

async function companySide(companyId: string, userId: string) {
  const { signupReviewRouter } = await import('../src/modules/company/signupReview.routes.js');
  return serve(async (app) => void app.use('/signup-review', signupReviewRouter), { userId, role: Role.COMPANY, companyId } as Session);
}

const freshCin = () => `U72900MH2019PTC${String(Math.floor(Math.random() * 1e6)).padStart(6, '0')}`;
const PASSWORD = 'TrellixHiring2026';

async function signUp() {
  const email = `rhea-${Math.random()}@trellix.example`;
  const { company, user } = await registerCompany({
    company: { name: `Trellix ${Math.random()}`, legalName: 'Trellix Demo Private Limited', city: 'Pune', businessType: 'pvt_ltd', cin: freshCin(), industryOther: 'Demo services', sizeBand: 'SMALL', foundedYear: 2019, address: 'Demo Road, Demo City' },
    contact: { fullName: 'Rhea Kapoor', email, password: PASSWORD },
  });
  return { company, user, email };
}

describe('putting a company on hold', () => {
  it('needs a message, records it, and tells the company', async () => {
    const { company, user } = await signUp();
    const call = await desk();

    expect((await call('POST', `/admin/companies/${company.id}/decision`, { status: 'ON_HOLD' })).status).toBe(400);
    const res = await call('POST', `/admin/companies/${company.id}/decision`, { status: 'ON_HOLD', reason: 'Upload a GST certificate that matches the registered name.' });
    expect(res.status).toBe(200);

    const row = await db.company.findUniqueOrThrow({ where: { id: company.id } });
    expect(row.status).toBe(CompanyStatus.ON_HOLD);
    expect(row.rejectionReason).toBe('Upload a GST certificate that matches the registered name.');
    expect(row.reviewLog).toEqual([expect.objectContaining({ kind: 'decision', status: 'ON_HOLD', byName: 'Demo Reviewer' })]);

    const notice = await db.notification.findFirst({ where: { userId: user.id } });
    expect(notice?.title).toMatch(/on hold/);
    expect(notice?.body).toBe('Upload a GST certificate that matches the registered name.');
  });

  it('only moves a company where that makes sense', async () => {
    const { company } = await signUp();
    const call = await desk();

    // Waiting cannot be suspended; a rejection cannot be put on hold.
    expect((await call('POST', `/admin/companies/${company.id}/decision`, { status: 'SUSPENDED' })).status).toBe(409);
    await call('POST', `/admin/companies/${company.id}/decision`, { status: 'REJECTED', reason: 'Not a real business.' });
    expect((await call('POST', `/admin/companies/${company.id}/decision`, { status: 'ON_HOLD', reason: 'Send more.' })).status).toBe(409);
    // Verifying after all clears the old message.
    expect((await call('POST', `/admin/companies/${company.id}/decision`, { status: 'VERIFIED' })).status).toBe(200);
    const row = await db.company.findUniqueOrThrow({ where: { id: company.id } });
    expect(row.rejectionReason).toBeNull();
    expect((row.reviewLog as unknown[]).length).toBe(2);
  });

  it('lets the company sign in, see the message, fix its details and send them back', async () => {
    const { company, user, email } = await signUp();
    const call = await desk();

    // Waiting: no way in.
    await expect(authenticate(email, PASSWORD)).rejects.toThrow(/still being reviewed/);

    await call('POST', `/admin/companies/${company.id}/decision`, { status: 'ON_HOLD', reason: 'Your registered name does not match your CIN.' });

    // On hold: they can sign in, to fix it.
    await expect(authenticate(email, PASSWORD)).resolves.toBeTruthy();

    const me = await companySide(company.id, user.id);
    const view = await me('GET', '/signup-review');
    expect(view.status).toBe(200);
    expect(view.body).toMatchObject({ status: 'ON_HOLD', message: 'Your registered name does not match your CIN.' });
    expect(view.body.values.legalName).toBe('Trellix Demo Private Limited');
    expect(view.body.registration.form.length).toBeGreaterThan(0);

    const sent = await me('PUT', '/signup-review', {
      company: { ...view.body.values, legalName: 'Trellix Demo Services Private Limited', industryId: undefined, foundedYear: 2019 },
      note: 'Corrected the registered name to match the certificate.',
    });
    expect(sent.status).toBe(200);
    expect(sent.body.changed).toContain('Registered name');

    const row = await db.company.findUniqueOrThrow({ where: { id: company.id } });
    expect(row.status).toBe(CompanyStatus.PENDING);
    expect(row.legalName).toBe('Trellix Demo Services Private Limited');
    expect(row.rejectionReason).toBeNull();
    // Its own CIN is not "taken" by itself.
    expect(row.cin).toBe(company.cin);
    expect(row.reviewLog).toEqual([
      expect.objectContaining({ kind: 'decision', status: 'ON_HOLD' }),
      expect.objectContaining({ kind: 'resubmitted', message: 'Corrected the registered name to match the certificate.', changed: ['Registered name'] }),
    ]);

    // Back in the queue, it shows as sent again.
    const list = await call('GET', '/admin/companies?status=PENDING');
    expect(list.body.companies.find((c: { id: string }) => c.id === company.id)).toMatchObject({ resent: true });

    // And waiting again means no way in, and nothing more to send.
    await expect(authenticate(email, PASSWORD)).rejects.toThrow(/still being reviewed/);
    expect((await me('PUT', '/signup-review', { company: view.body.values })).status).toBe(409);
  });

  it('still refuses another company’s numbers when sent again', async () => {
    const first = await signUp();
    const { company, user } = await signUp();
    const call = await desk();
    await call('POST', `/admin/companies/${company.id}/decision`, { status: 'ON_HOLD', reason: 'Check your CIN.' });
    const me = await companySide(company.id, user.id);
    const view = await me('GET', '/signup-review');

    const res = await me('PUT', '/signup-review', { company: { ...view.body.values, industryId: undefined, cin: first.company.cin } });
    expect(res.status).toBe(409);
    expect((await db.company.findUniqueOrThrow({ where: { id: company.id } })).status).toBe(CompanyStatus.ON_HOLD);
  });
});

describe('the emails', () => {
  it('carry the message, and say what changed', () => {
    const held = companyDecisionToCompany({ companyId: 'c1', companyName: 'Trellix', status: 'ON_HOLD', message: 'Send your GST certificate.', to: [] });
    expect(held.subject).toMatch(/need something/);
    expect(held.text).toContain('Send your GST certificate.');
    expect(held.html).toContain('Send your GST certificate.');

    const back = companyDecisionToCompany({ companyId: 'c1', companyName: 'Trellix', status: 'VERIFIED', reinstated: true, to: [] });
    expect(back.subject).toMatch(/active again/);

    const resent = companyResubmittedToAdmin({ companyId: 'c1', companyName: 'Trellix', personName: 'Rhea', personEmail: 'rhea@trellix.example', note: 'Fixed it.', changed: ['GSTIN'] });
    expect(resent.text).toContain('Changed: GSTIN');
    expect(resent.text).toContain('status=PENDING&id=c1');
  });
});
