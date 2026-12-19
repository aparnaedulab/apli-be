import { describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { Role } from '@prisma/client';
import { createApp } from '../src/app.js';
import { mailRouter } from '../src/modules/mail/mail.routes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/** The direct-send mail routes are for platform admins only; nobody else can relay mail through Apli.ai. */

async function call(app: express.Express, method: string, path: string) {
  const server = app.listen(0);
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { 'content-type': 'application/json' },
      body: method === 'GET' ? undefined : JSON.stringify({ to: 'someone@demo.example', subject: 'x', text: 'x' }),
    });
    return res.status;
  } finally {
    server.close();
  }
}

function withSession(session: Record<string, unknown>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: unknown }).session = session;
    next();
  });
  app.use('/mail', mailRouter);
  app.use(errorHandler);
  return app;
}

describe('mail routes', () => {
  it('turn away anyone not signed in', async () => {
    const app = createApp();
    expect(await call(app, 'GET', '/api/mail/status')).toBe(401);
    expect(await call(app, 'POST', '/api/mail/send')).toBe(401);
    expect(await call(app, 'POST', '/api/mail/templates/leave-not-approved')).toBe(401);
    expect(await call(app, 'GET', '/api/mail/templates/leave-not-approved/preview')).toBe(401);
  });

  it('turn away signed-in users who are not platform admins', async () => {
    for (const s of [
      { userId: 'u', role: Role.CANDIDATE },
      { userId: 'u', role: Role.COMPANY },
      { userId: 'u', role: Role.CAMPUS },
      { userId: 'u', role: Role.ADMIN, isPlatform: false },
    ]) {
      expect(await call(withSession(s), 'POST', '/mail/send')).toBe(403);
    }
  });

  it('let a platform admin check the settings', async () => {
    expect(await call(withSession({ userId: 'u', role: Role.ADMIN, isPlatform: true }), 'GET', '/mail/status')).toBe(200);
  });
});
