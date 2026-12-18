import { afterEach, describe, expect, it } from 'vitest';
import type { AddressInfo } from 'node:net';
import { env } from '../src/config/env.js';
import { createApp } from '../src/app.js';

/** The page's security policy lets in the Jitsi server's script and call frame, and only when one is set. */
describe('security policy and the video server', () => {
  const saved = env.JITSI_DOMAIN;
  afterEach(() => {
    env.JITSI_DOMAIN = saved;
  });
  // The policy is set when the app is made, so each case makes its own.
  const csp = async () => {
    const server = createApp().listen(0);
    try {
      const { port } = server.address() as AddressInfo;
      return (await fetch(`http://127.0.0.1:${port}/`)).headers.get('content-security-policy') ?? '';
    } finally {
      server.close();
    }
  };

  it('allows only the configured Jitsi server', async () => {
    env.JITSI_DOMAIN = 'meet.example.test';
    const p = await csp();
    expect(p).toMatch(/script-src 'self' https:\/\/meet\.example\.test/);
    expect(p).toMatch(/frame-src [^;]*https:\/\/meet\.example\.test/);
  });

  it('allows no video server when none is set', async () => {
    env.JITSI_DOMAIN = undefined;
    expect(await csp()).not.toMatch(/meet\./);
  });
});
