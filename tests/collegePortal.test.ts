import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { Role } from '@prisma/client';
import { db } from './setup.js';
import { makeCollege, makeTenant, systemRole } from './factories.js';
import { collegePortalPublicRouter, collegePortalRouter, suggestSlug } from '../src/modules/collegePortal/collegePortal.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/** A college's own branded sign-in page, set up by its placement officer. */

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});

function appFor(session: Partial<SessionData>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: Partial<SessionData> }).session = { ...session };
    next();
  });
  app.use('/campus/portal', collegePortalRouter);
  app.use('/public/college-portals', collegePortalPublicRouter);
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

async function staff(collegeId: string, role: string) {
  const u = await db.user.create({ data: { email: `tpo-${Math.random()}@demo-college.example`, fullName: 'Demo TPO', passwordHash: 'x', role: Role.CAMPUS } });
  await db.campusMember.create({ data: { userId: u.id, collegeId, roleId: (await systemRole(role)).id } });
  return appFor({ userId: u.id, role: Role.CAMPUS, collegeId });
}

describe('college portal', () => {
  it('is set up by the officer, shows nothing until live, wears the college and falls back to the university colour', async () => {
    const tenant = await makeTenant();
    await db.tenant.update({ where: { id: tenant.id }, data: { status: 'ACTIVE', brandColor: '#123456' } });
    const college = await makeCollege('Demo College of Science', tenant.id);
    const other = await makeCollege('Demo College of Arts', tenant.id);
    const officer = await staff(college.id, 'campus.officer');
    const coordinator = await staff(college.id, 'campus.coordinator');
    const otherOfficer = await staff(other.id, 'campus.officer');
    const anyone = appFor({});
    const slug = `demo-sci-${Math.random().toString(36).slice(2, 7)}`;

    expect((await officer('GET', '/campus/portal')).body.suggestedSlug).toBe(suggestSlug(college.code));
    const draft = { portalSlug: slug, portalLive: false, logoUrl: '', brandColor: '', tagline: 'Careers start here', supportEmail: 'placements@demo-college.example', supportPhone: '+91 90000 00000', officeHours: 'Mon–Fri, 10 to 5' };
    // Only someone who runs the cell.
    expect((await coordinator('PUT', '/campus/portal', draft)).status).toBe(403);
    expect((await officer('PUT', '/campus/portal', draft)).status).toBe(200);
    // Not live yet: nobody can find it.
    expect((await anyone('GET', `/public/college-portals/${slug}`)).status).toBe(404);

    expect((await officer('PUT', '/campus/portal', { ...draft, portalLive: true })).body.portalLive).toBe(true);
    const page = await anyone('GET', `/public/college-portals/${slug}`);
    expect(page.status).toBe(200);
    expect(page.body.tenant).toMatchObject({ name: 'Demo College of Science', slug, tagline: 'Careers start here', brandColor: '#123456', supportEmail: 'placements@demo-college.example' });
    expect(page.body.partOf.slug).toBe(tenant.slug);
    // Only what the page paints.
    expect(Object.keys(page.body.tenant)).not.toContain('id');
    expect(Object.keys(page.body.tenant)).not.toContain('code');

    // Its own colour, once set.
    await officer('PUT', '/campus/portal', { ...draft, portalLive: true, brandColor: '#0a7' });
    expect((await anyone('GET', `/public/college-portals/${slug}`)).body.tenant.brandColor).toBe('#00aa77');

    // One address each, and none a university already uses.
    expect((await otherOfficer('PUT', '/campus/portal', { ...draft, portalSlug: slug })).status).toBe(409);
    expect((await otherOfficer('PUT', '/campus/portal', { ...draft, portalSlug: tenant.slug })).status).toBe(409);
    expect((await otherOfficer('PUT', '/campus/portal', { ...draft, portalSlug: 'admin' })).status).toBe(400);

    // A paused university pauses its colleges' portals too.
    await db.tenant.update({ where: { id: tenant.id }, data: { status: 'SUSPENDED' } });
    expect((await anyone('GET', `/public/college-portals/${slug}`)).status).toBe(503);
  });
});
