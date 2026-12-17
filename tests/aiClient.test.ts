import { afterEach, describe, expect, it, vi } from 'vitest';
import * as z from 'zod/v4';
import { env } from '../src/config/env.js';
import { aiProvider, askJson, grammarSchema, jsonFrom } from '../src/lib/ai.js';

const Shape = z.object({ ok: z.boolean() });

afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(env, { EDULAB_API_KEY: undefined, ANTHROPIC_API_KEY: undefined });
});

describe('reading JSON out of a model reply', () => {
  it('takes plain JSON, a fenced block, or an object inside a sentence', () => {
    expect(jsonFrom('{"ok":true}')).toEqual({ ok: true });
    expect(jsonFrom('```json\n{"ok":true}\n```')).toEqual({ ok: true });
    expect(jsonFrom('Sure! {"ok": false} Hope that helps.')).toEqual({ ok: false });
  });

  it('throws when there is no JSON', () => {
    expect(() => jsonFrom('no idea')).toThrow();
  });
});

describe('choosing a model', () => {
  it('uses none without keys, Edulab before Claude when both are set', () => {
    expect(aiProvider()).toBeNull();
    Object.assign(env, { ANTHROPIC_API_KEY: 'a' });
    expect(aiProvider()).toBe('claude');
    Object.assign(env, { EDULAB_API_KEY: 'e' });
    expect(aiProvider()).toBe('edulab');
  });

  it('refuses to ask when nothing is set up', async () => {
    await expect(askJson('s', 'u', Shape)).rejects.toThrow();
  });
});

describe('asking Edulab', () => {
  it('sends the key, model and schema, and returns the parsed content', async () => {
    Object.assign(env, { EDULAB_API_KEY: 'secret' });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ message: { content: '{"ok":true}' } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    expect(await askJson('system text', 'user text', Shape)).toEqual({ ok: true });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(env.EDULAB_URL);
    expect((init.headers as Record<string, string>)['X-API-Key']).toBe('secret');
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe(env.EDULAB_MODEL);
    expect(body.stream).toBe(false);
    expect(body.format.properties.ok.type).toBe('boolean');
    expect(body.messages[1]).toEqual({ role: 'user', content: 'user text' });
  });

  it('throws on an error status so the caller falls back', async () => {
    Object.assign(env, { EDULAB_API_KEY: 'wrong' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"Invalid API key"}', { status: 401 })));
    await expect(askJson('s', 'u', Shape)).rejects.toThrow('401');
  });

  it('reports an error the server sends with a 200 status', async () => {
    Object.assign(env, { EDULAB_API_KEY: 'k' });
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'model not loaded' }), { status: 200 })));
    await expect(askJson('s', 'u', Shape)).rejects.toThrow('model not loaded');
  });

  it('asks again without the schema when the server cannot build a grammar from it', async () => {
    Object.assign(env, { EDULAB_API_KEY: 'k' });
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'failed to parse grammar' }), { status: 200 }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ message: { content: '{"ok":true}' } }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    expect(await askJson('s', 'u', Shape)).toEqual({ ok: true });
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body).format).toBeUndefined();
  });
});

describe('the schema sent as a grammar', () => {
  it('drops string-length limits but keeps everything else', () => {
    const out = grammarSchema(z.toJSONSchema(z.object({ s: z.string().min(1).max(2500), a: z.array(z.string().max(9)).max(3) }))) as any;
    expect(out.properties.s).toEqual({ type: 'string' });
    expect(out.properties.a.maxItems).toBe(3);
    expect(out.properties.a.items).toEqual({ type: 'string' });
    expect(out.$schema).toBeUndefined();
  });
});
