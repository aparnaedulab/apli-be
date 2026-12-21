import { afterEach, describe, expect, it } from 'vitest';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import type { SessionData } from 'express-session';
import { Role } from '@prisma/client';
import { answer, askConfig, closest, faqsFor, helpAskRouter, type Faq } from '../src/modules/help/ask.js';
import { DEFAULT_QUESTIONS } from '../src/modules/help/help.service.js';
import { errorHandler } from '../src/middleware/errorHandler.js';

/** Quick answers on the helpdesk: from the help answers only, and plain answers when the model is away or strays. */

const servers: Server[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
  delete askConfig.writer;
});

function appFor(session: Partial<SessionData>) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as unknown as { session: Partial<SessionData> }).session = { ...session };
    next();
  });
  app.use('/help/ask', helpAskRouter);
  app.use(errorHandler);
  const server = app.listen(0);
  servers.push(server);
  const { port } = server.address() as AddressInfo;
  return async (body: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}/help/ask`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return { status: res.status, body: (await res.json()) as any };
  };
}

describe('helpdesk quick answers', () => {
  const faqs = faqsFor('CANDIDATE', DEFAULT_QUESTIONS);

  it('finds the closest help answers by their words', () => {
    expect(closest('do I need to pay any fee?', faqs)[0]!.question).toBe('Do I have to pay anything?');
    expect(closest('forgot password', faqs)[0]!.question).toMatch(/forgot my password/);
    expect(closest('weather in pune tomorrow', faqs)).toEqual([]);
    // Each role reads its own answers, and everyone's.
    expect(faqsFor('COMPANY', DEFAULT_QUESTIONS).some((f) => f.question.includes('colleagues'))).toBe(true);
    expect(faqsFor('COMPANY', DEFAULT_QUESTIONS).some((f) => f.question === 'Do I have to pay anything?')).toBe(false);
  });

  it('uses the model only when it answers from the help answers', async () => {
    const q = 'do I need to pay any fee?';
    // No model: the closest answer as written.
    expect(await answer(q, faqs, null)).toMatchObject({ source: 'faq', answer: expect.stringMatching(/^Never\./) });
    // A model that answers: its words.
    let seen: Faq[] = [];
    const good = await answer(q, faqs, async (_q, given) => {
      seen = given;
      return { answer: 'No. You never pay a company on Apli.ai.', covered: true };
    });
    expect(good).toMatchObject({ source: 'ai', answer: 'No. You never pay a company on Apli.ai.' });
    // It is given only the closest answers, never the whole list.
    expect(seen.length).toBeLessThanOrEqual(3);
    // Says it does not know, breaks, or answers in the wrong shape: the plain answer.
    for (const writer of [async () => ({ answer: 'Not sure.', covered: false }), async () => Promise.reject(new Error('down')), async () => ({ text: 'x' })]) {
      expect((await answer(q, faqs, writer)).source).toBe('faq');
    }
    // Nothing close: no answer, and the model is not asked.
    let asked = false;
    expect(await answer('weather in pune tomorrow', faqs, async () => ((asked = true), { answer: 'x', covered: true }))).toEqual({ answer: null, source: 'none', related: [] });
    expect(asked).toBe(false);
  });

  it('answers a signed-in person over the API', async () => {
    askConfig.writer = null;
    const ask = appFor({ userId: 'u', role: Role.COMPANY });
    const r = await ask({ question: 'How do I add my colleagues to the team?' });
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ source: 'faq', answer: expect.stringContaining('Team') });
    expect((await ask({ question: 'x' })).status).toBe(400);
  });
});
