import { describe, expect, it } from 'vitest';
import { endpoints } from '../src/scripts/apiDocs.js';

/** The API reference is read from the app itself; spot-check that it reads it right. */
describe('API reference', () => {
  it('finds every route with who may call it', () => {
    const list = endpoints();
    const find = (m: string, p: string) => list.find((e) => e.method === m && e.path === p);
    expect(list.length).toBeGreaterThan(500);
    expect(find('POST', '/api/auth/login')).toMatchObject({ access: 'public' });
    expect(find('GET', '/api/proof/certificates/:code')).toMatchObject({ access: 'public' });
    expect(find('GET', '/api/mis/targets')).toMatchObject({ access: 'signed in', roles: ['ADMIN'], permissions: ['report:read'] });
    expect(find('PUT', '/api/campus/portal')).toMatchObject({ roles: ['CAMPUS'], permissions: ['team:manage'] });
    expect(find('GET', '/api/platform/helpdesk')).toMatchObject({ platform: true, roles: ['ADMIN'] });
    // Nothing under the admin console is public.
    expect(list.filter((e) => e.path.startsWith('/api/admin') && e.access === 'public')).toEqual([]);
  });
});
