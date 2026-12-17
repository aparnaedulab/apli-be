import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Role } from '@prisma/client';
import { db } from './setup.js';
import { makeCompany, makeRecruiter, systemRole } from './factories.js';
import { companyRouter } from '../src/modules/company/company.routes.js';
import { companyAppRouter } from '../src/modules/companyApp/companyApp.routes.js';
import { acceptInvite } from '../src/modules/invites/invite.service.js';
import {
  AREAS,
  companyAccessGate,
  FULL_ACCESS,
  memberRole,
  membersWith,
  NO_ACCESS,
  readAccess,
  refusal,
  type Access,
} from '../src/modules/company/memberAccess.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/** What each person on a company's team may use, picked by its Owner. */

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

function appFor(userId: string, companyId: string) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: unknown }).session = { userId, role: Role.COMPANY, companyId };
    next();
  });
  app.use(companyAccessGate);
  app.use('/company-app', companyAppRouter);
  app.use('/company', companyRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };
}

const only = (a: Partial<Access>): Access => ({ ...NO_ACCESS, ...a });

async function setUp() {
  const company = await makeCompany('Demo Tech');
  const owner = await makeRecruiter(company.id);
  const person = async (access: Access) => {
    const user = await db.user.create({
      data: { email: `p-${Math.random().toString(36).slice(2)}@demo-company.example`, fullName: 'Demo Colleague', passwordHash: 'x', role: Role.COMPANY },
    });
    const member = await db.companyMember.create({
      data: { userId: user.id, companyId: company.id, roleId: (await memberRole()).id, access },
    });
    return { user, member, call: appFor(user.id, company.id) };
  };
  return { company, owner, person, asOwner: appFor(owner.id, company.id) };
}

describe('which addresses an access opens', () => {
  const PAGES: [string, (typeof AREAS)[number]][] = [
    ['/company/jobs', 'jobs'],
    ['/company/applications/a1', 'jobs'],
    ['/company-app/simulations', 'simulations'],
    ['/company-app/reviews', 'work'],
    ['/company-app/shared', 'work'],
    ['/company/interview-invites/i1', 'interviews'],
    ['/company-app/offers', 'offers'],
    ['/company/profile', 'page'],
    ['/company/team', 'team'],
  ];

  it('needs the area to look, and full access to change', () => {
    for (const [path, area] of PAGES) {
      expect(refusal(NO_ACCESS, 'GET', path), path).toMatch(/do not have access/);
      expect(refusal(only({ [area]: 'view' }), 'GET', path), path).toBeNull();
      expect(refusal(only({ [area]: 'view' }), 'POST', path), path).toMatch(/can look at/);
      expect(refusal(only({ [area]: 'full' }), 'POST', path), path).toBeNull();
      // Everything except that area does not open it.
      expect(refusal({ ...FULL_ACCESS, [area]: 'none' }, 'DELETE', path), path).not.toBeNull();
    }
  });

  it('lets an Owner through everywhere, and refuses a company address nobody has placed', () => {
    for (const [path] of PAGES) expect(refusal(FULL_ACCESS, 'POST', path)).toBeNull();
    expect(refusal(FULL_ACCESS, 'GET', '/company/something-new')).not.toBeNull();
    expect(refusal(FULL_ACCESS, 'GET', '/somewhere/company/new')).not.toBeNull();
    expect(refusal(NO_ACCESS, 'GET', '/notifications')).toBeNull();
    expect(refusal(NO_ACCESS, 'POST', '/grievances/mine')).toBeNull();
  });

  it('is not fooled by capitals or a trailing slash', () => {
    expect(refusal(NO_ACCESS, 'GET', '/Company-App/Reviews/')).not.toBeNull();
  });

  it('counts offering and hiring from a job as an offer', () => {
    expect(refusal(only({ jobs: 'full' }), 'POST', '/company/applications/a1/offer')).not.toBeNull();
    expect(refusal(only({ offers: 'full' }), 'POST', '/company/applications/a1/offer')).toBeNull();
  });

  it('reads anything it does not understand as no access', () => {
    expect(readAccess({ jobs: 'everything', work: 'full' })).toEqual(only({ work: 'full' }));
    expect(readAccess('full')).toEqual(NO_ACCESS);
    expect(readAccess(null)).toBeNull();
  });
});

describe('on the team', () => {
  it('invites somebody with picked access, and they have exactly that once they join', async () => {
    const { company, asOwner } = await setUp();
    const access = only({ interviews: 'full', jobs: 'view' });
    const sent = await asOwner('POST', '/company/team/invites', { email: 'ivy@demo-company.example', access });
    expect(sent.status).toBe(201);

    const listed = await asOwner('GET', '/company/team');
    expect(listed.body.invites[0]).toMatchObject({ access, isOwner: false });

    const user = await acceptInvite(sent.body.link.split('/').pop(), { fullName: 'Demo Ivy', password: 'a-long-demo-pass-1' });
    const call = appFor(user.id, company.id);
    const overview = await call('GET', '/company-app/overview');
    expect(overview.body.access).toEqual(access);
    expect((await call('GET', '/company-app/reviews')).status).toBe(403);
    expect((await call('GET', '/company/team')).status).toBe(403);
  });

  it('invites an Owner through the Owner role', async () => {
    const { company, asOwner } = await setUp();
    const sent = await asOwner('POST', '/company/team/invites', { email: 'olu@demo-company.example', roleId: (await systemRole('company.owner')).id });
    const user = await acceptInvite(sent.body.link.split('/').pop(), { fullName: 'Demo Olu', password: 'a-long-demo-pass-1' });
    const team = await appFor(user.id, company.id)('GET', '/company/team');
    expect(team.body.iAmOwner).toBe(true);
    expect(team.body.myAccess).toEqual(FULL_ACCESS);
  });

  it('makes an Owner who can only use what is ticked', async () => {
    const { company, owner, asOwner, person } = await setUp();
    const ownerRole = (await systemRole('company.owner')).id;
    const p = await person(only({ jobs: 'view' }));
    const access = only({ jobs: 'full', team: 'full' });
    const res = await asOwner('PATCH', `/company/team/${p.member.id}`, { roleId: ownerRole, access });
    expect(res.body.member).toMatchObject({ isOwner: true, access });

    // The title opens nothing that was not ticked, and makes no other Owners.
    expect((await p.call('GET', '/company-app/offers')).status).toBe(403);
    const team = await p.call('GET', '/company/team');
    expect(team.body.iAmOwner).toBe(false);
    const email = 'zed@demo-company.example';
    expect((await p.call('POST', '/company/team/invites', { email, roleId: ownerRole, access })).status).toBe(403);

    // Somebody else with the team cannot touch them, even holding the same.
    const lead = await person(access);
    expect((await lead.call('DELETE', `/company/team/${p.member.id}`)).status).toBe(403);

    // They do not count as the Owner a company must keep.
    const me = await db.companyMember.findUniqueOrThrow({ where: { userId: owner.id } });
    expect((await asOwner('PATCH', `/company/team/${me.id}`, { roleId: ownerRole, access })).status).toBe(409);

    // Everything ticked is a full Owner; invited limited, they join limited.
    await asOwner('PATCH', `/company/team/${p.member.id}`, { roleId: ownerRole, access: FULL_ACCESS });
    expect((await p.call('GET', '/company/team')).body.iAmOwner).toBe(true);
    const sent = await asOwner('POST', '/company/team/invites', { email, roleId: ownerRole, access });
    const user = await acceptInvite(sent.body.link.split('/').pop(), { fullName: 'Demo Zed', password: 'a-long-demo-pass-1' });
    expect((await appFor(user.id, company.id)('GET', '/company-app/overview')).body.access).toEqual(access);
  });

  it('needs something picked', async () => {
    const { asOwner } = await setUp();
    const email = 'nia@demo-company.example';
    expect((await asOwner('POST', '/company/team/invites', { email })).status).toBe(400);
    expect((await asOwner('POST', '/company/team/invites', { email, access: NO_ACCESS })).status).toBe(400);
    expect((await asOwner('POST', '/company/team/invites', { email, access: { jobs: 'full' } })).status).toBe(400);
    expect(
      (await asOwner('POST', '/company/team/invites', { email, access: FULL_ACCESS, roleId: (await systemRole('company.recruiter')).id })).status,
    ).toBe(400);
  });

  it('takes hold on the very next request', async () => {
    const { asOwner, person } = await setUp();
    const p = await person(only({ work: 'full' }));
    expect((await p.call('GET', '/company-app/reviews')).status).toBe(200);
    const res = await asOwner('PATCH', `/company/team/${p.member.id}`, { access: only({ offers: 'view' }) });
    expect(res.status).toBe(200);
    expect((await p.call('GET', '/company-app/reviews')).status).toBe(403);
    expect((await p.call('GET', '/company-app/offers')).status).toBe(200);

    expect((await asOwner('DELETE', `/company/team/${p.member.id}`)).status).toBe(204);
    expect((await p.call('GET', '/company-app/offers')).status).toBe(403);
  });

  it('keeps at least one Owner', async () => {
    const { asOwner, owner, person } = await setUp();
    await person(FULL_ACCESS); // everything ticked is still not an Owner
    const me = await db.companyMember.findUniqueOrThrow({ where: { userId: owner.id } });
    expect((await asOwner('PATCH', `/company/team/${me.id}`, { access: only({ jobs: 'view' }) })).status).toBe(409);
  });

  it('never lets somebody give, change or remove more than they hold', async () => {
    const { owner, person } = await setUp();
    const lead = await person(only({ team: 'full', jobs: 'full', work: 'view' }));
    const ownerMember = await db.companyMember.findUniqueOrThrow({ where: { userId: owner.id } });
    const ownerRole = (await systemRole('company.owner')).id;
    const invite = (body: object) => lead.call('POST', '/company/team/invites', { email: 'new@demo-company.example', ...body });

    expect((await invite({ access: only({ offers: 'view' }) })).status).toBe(403);
    expect((await invite({ access: only({ work: 'full' }) })).status).toBe(403);
    expect((await invite({ roleId: ownerRole })).status).toBe(403);
    expect((await invite({ access: only({ jobs: 'full', work: 'view' }) })).status).toBe(201);

    expect((await lead.call('PATCH', `/company/team/${lead.member.id}`, { access: only({ jobs: 'view' }) })).status).toBe(403);
    expect((await lead.call('PATCH', `/company/team/${ownerMember.id}`, { access: only({ jobs: 'view' }) })).status).toBe(403);
    expect((await lead.call('DELETE', `/company/team/${ownerMember.id}`)).status).toBe(403);

    const above = await person(only({ offers: 'full' }));
    expect((await lead.call('DELETE', `/company/team/${above.member.id}`)).status).toBe(403);
  });

  it('lets somebody who may only look see the team but not touch it', async () => {
    const { person } = await setUp();
    const p = await person(only({ team: 'view' }));
    expect((await p.call('GET', '/company/team')).status).toBe(200);
    expect((await p.call('POST', '/company/team/invites', { email: 'x@demo-company.example', access: only({ team: 'view' }) })).status).toBe(403);
  });

  it('leaves the numbers out of the overview for areas they cannot open', async () => {
    const { person } = await setUp();
    const p = await person(only({ jobs: 'view' }));
    const o = await p.call('GET', '/company-app/overview');
    expect(o.status).toBe(200);
    expect(o.body.waiting).toEqual([]);
    expect(Object.values(o.body.students).every((n) => n === 0)).toBe(true);
  });

  it('tells only the people who deal with it', async () => {
    const { company, owner, person } = await setUp();
    const reviewer = await person(only({ work: 'view' }));
    await person(only({ page: 'full' }));
    expect((await membersWith(company.id, ['work'])).sort()).toEqual([owner.id, reviewer.user.id].sort());
  });
});
