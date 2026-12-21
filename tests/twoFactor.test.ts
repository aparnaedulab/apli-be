import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Role } from '@prisma/client';
import { db } from './setup.js';
import { createApp } from '../src/app.js';
import { hashPassword } from '../src/modules/auth/auth.service.js';
import { codeAt, stepAt } from '../src/lib/totp.js';

/** Optional two-factor sign-in, through the real app and a real session cookie. */

let server: Server;
let base = '';
beforeAll(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-04T10:00:05Z') });
  server = createApp().listen(0);
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
});
afterAll(() => {
  server.close();
  vi.useRealTimers();
});

function browser() {
  let cookie = '';
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(cookie ? { cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0]!;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  };
}

const later = (seconds: number) => vi.setSystemTime(new Date(Date.now() + seconds * 1000));

describe('two-factor sign-in', () => {
  it('is off until turned on, then asks for a code after the password, and takes a recovery code once', async () => {
    const password = 'Demo-pass-for-tests-1';
    const email = `twofa-${Math.random().toString(36).slice(2, 8)}@demo-university.example`;
    await db.user.create({ data: { email, fullName: 'Demo Person', passwordHash: await hashPassword(password), role: Role.CANDIDATE } });

    // Off: the password alone signs in.
    const b = browser();
    expect((await b('POST', '/auth/login', { email, password })).body.twoFactor).toBeUndefined();
    expect((await b('GET', '/auth/two-factor')).body).toMatchObject({ enabled: false });

    // Turning it on: the first code from the app proves it is set up.
    const setup = await b('POST', '/auth/two-factor/setup');
    const secret = setup.body.key.replace(/\s/g, '');
    expect(setup.body.uri).toContain('otpauth://totp/');
    expect((await b('POST', '/auth/two-factor/enable', { code: '000000' })).status).toBe(400);
    const on = await b('POST', '/auth/two-factor/enable', { code: codeAt(secret, stepAt()) });
    expect(on.body.recovery).toHaveLength(8);
    const stored = await db.user.findUniqueOrThrow({ where: { email } });
    // The secret is not kept as it was shown.
    expect(stored.totpSecret).not.toContain(secret);
    await b('POST', '/auth/logout');

    // On: the password opens only the code step.
    const c = browser();
    expect((await c('POST', '/auth/login', { email, password })).body).toEqual({ twoFactor: true });
    expect((await c('GET', '/auth/me')).status).toBe(401);
    expect((await c('POST', '/auth/login/code', { code: '123456' })).status).toBe(401);
    // The code just used to turn it on does not work twice.
    expect((await c('POST', '/auth/login/code', { code: codeAt(secret, stepAt()) })).status).toBe(401);
    later(30);
    const inside = await c('POST', '/auth/login/code', { code: codeAt(secret, stepAt()) });
    expect(inside.status).toBe(200);
    expect((await c('GET', '/auth/me')).status).toBe(200);
    await c('POST', '/auth/logout');

    // A recovery code works once.
    const d = browser();
    await d('POST', '/auth/login', { email, password });
    expect((await d('POST', '/auth/login/code', { code: on.body.recovery[0] })).status).toBe(200);
    await d('POST', '/auth/logout');
    const e = browser();
    await e('POST', '/auth/login', { email, password });
    expect((await e('POST', '/auth/login/code', { code: on.body.recovery[0] })).status).toBe(401);
    // The code step expires.
    later(6 * 60);
    expect((await e('POST', '/auth/login/code', { code: codeAt(secret, stepAt()) })).status).toBe(401);

    // Turning it off needs the password and a code.
    const f = browser();
    await f('POST', '/auth/login', { email, password });
    later(30);
    await f('POST', '/auth/login/code', { code: codeAt(secret, stepAt()) });
    expect((await f('POST', '/auth/two-factor/disable', { password: 'wrong-password', code: on.body.recovery[1] })).status).toBe(400);
    expect((await f('POST', '/auth/two-factor/disable', { password, code: on.body.recovery[1] })).body).toEqual({ enabled: false });
    expect((await browser()('POST', '/auth/login', { email, password })).body.twoFactor).toBeUndefined();
  });
});
