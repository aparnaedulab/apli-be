/**
 * Writes the API reference from the app itself, so it cannot drift from the
 * code: every route, its method, and what it takes to call it.
 *
 *   npm run docs:api
 *
 * Produces docs/api/REFERENCE.md and docs/api/openapi.json. The hand-written
 * guide for other systems is docs/api/INTEGRATION.md.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from '../app.js';
import { isPublic } from '../middleware/auth.js';

type Fn = ((...a: unknown[]) => unknown) & { roles?: string[]; permission?: string; name: string };
interface Layer {
  name: string;
  handle: Fn & { stack?: Layer[] };
  route?: { path: string; methods: Record<string, boolean>; stack: { handle: Fn }[] };
  regexp: RegExp & { fast_slash?: boolean };
  keys: { name: string }[];
}
interface Guards {
  roles: string[] | null;
  permissions: string[];
  platform: boolean;
}
export interface Endpoint {
  method: string;
  path: string;
  access: 'public' | 'signed in';
  roles: string[] | null;
  permissions: string[];
  platform: boolean;
}

/** Express 4 keeps a mount path only as a regular expression; read it back. */
function mountPath(layer: Layer): string {
  if (layer.regexp.fast_slash) return '';
  let i = 0;
  return layer.regexp.source
    .replace(/^\^/, '')
    .replace(/\\\/\?\(\?=\\\/\|\$\)$/, '')
    .replace(/\(\?:\(\[\^\\\/\]\+\?\)\)/g, () => `:${layer.keys[i++]?.name ?? 'param'}`)
    .replace(/\\\//g, '/');
}

function guardOf(fn: Fn, g: Guards): Guards {
  if (fn.roles) return { ...g, roles: fn.roles };
  if (fn.permission) return { ...g, permissions: [...g.permissions, fn.permission] };
  if (fn.name === 'requirePlatform') return { ...g, platform: true };
  return g;
}

function walk(stack: Layer[], prefix: string, inherited: Guards, out: Endpoint[]) {
  let guards = inherited;
  for (const layer of stack) {
    if (layer.route) {
      let g = guards;
      for (const s of layer.route.stack) g = guardOf(s.handle, g);
      const path = (prefix + layer.route.path).replace(/\/+$/, '') || '/';
      for (const m of Object.keys(layer.route.methods)) {
        if (m === '_all') continue;
        out.push({
          method: m.toUpperCase(),
          path,
          access: isPublic(path.replace(/^\/api/, '').replace(/:[^/]+/g, 'x')) ? 'public' : 'signed in',
          roles: g.roles,
          permissions: g.permissions,
          platform: g.platform,
        });
      }
    } else if (layer.handle.stack) {
      walk(layer.handle.stack, prefix + mountPath(layer), guards, out);
    } else if (layer.regexp.fast_slash) {
      // router.use(guard): applies to everything after it at this level.
      guards = guardOf(layer.handle, guards);
    }
  }
}

export function endpoints(): Endpoint[] {
  const app = createApp() as unknown as { _router: { stack: Layer[] } };
  const out: Endpoint[] = [];
  walk(app._router.stack, '', { roles: null, permissions: [], platform: false }, out);
  const seen = new Set<string>();
  return out
    .filter((e) => e.path.startsWith('/api') && !seen.has(`${e.method} ${e.path}`) && seen.add(`${e.method} ${e.path}`))
    .sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

const area = (path: string) => path.replace(/^\/api\/?/, '').split('/')[0] || 'root';
const who = (e: Endpoint) =>
  e.access === 'public'
    ? 'Anyone'
    : [e.platform ? 'Platform team' : null, e.roles ? e.roles.join(' or ') : 'Any signed-in account', e.permissions.length ? `needs ${e.permissions.join(', ')}` : null]
        .filter(Boolean)
        .join(' · ');

function markdown(list: Endpoint[]): string {
  const areas = [...new Set(list.map((e) => area(e.path)))];
  const lines = [
    '# Apli.ai API reference',
    '',
    `Generated from the code by \`npm run docs:api\`. ${list.length} endpoints in ${areas.length} areas.`,
    'For how another system signs in and which endpoints matter to it, read [INTEGRATION.md](INTEGRATION.md).',
    '',
    'Who: **Anyone** needs no sign-in; otherwise the account must be signed in, of the role shown, and its role must hold the permission shown. Every request is also limited to the account\'s own institution, college or company. A few permissions are checked inside the handler rather than on the route, so a route showing only a role may still need a permission.',
    '',
    '## Areas',
    '',
    areas.map((a) => `[${a}](#${a.toLowerCase()})`).join(' · '),
    '',
  ];
  for (const a of areas) {
    lines.push(`## ${a}`, '', '| Method | Path | Who |', '|---|---|---|');
    for (const e of list.filter((x) => area(x.path) === a)) lines.push(`| ${e.method} | \`${e.path}\` | ${who(e)} |`);
    lines.push('');
  }
  return lines.join('\n');
}

function openapi(list: Endpoint[]) {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const e of list) {
    const p = e.path.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
    const params = [...e.path.matchAll(/:([A-Za-z0-9_]+)/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    (paths[p] ??= {})[e.method.toLowerCase()] = {
      tags: [area(e.path)],
      summary: `${e.method} ${e.path}`,
      ...(params.length ? { parameters: params } : {}),
      ...(e.access === 'public' ? { security: [] } : {}),
      'x-roles': e.roles ?? undefined,
      'x-permissions': e.permissions.length ? e.permissions : undefined,
      'x-platform-team-only': e.platform || undefined,
      responses: {
        '200': { description: 'OK. JSON.' },
        ...(e.access === 'public' ? {} : { '401': { description: 'Not signed in.' }, '403': { description: 'Signed in, but not allowed.' } }),
        '400': { description: 'The request was not valid: { error: { code, message, details? } }' },
      },
    };
  }
  return {
    openapi: '3.0.3',
    info: {
      title: 'Apli.ai API',
      version: '1.0.0',
      description: 'Generated from the code. Sign in with POST /api/auth/login; the session cookie then authenticates every call. See INTEGRATION.md.',
    },
    servers: [{ url: '/' }],
    components: { securitySchemes: { session: { type: 'apiKey', in: 'cookie', name: 'campus.sid' } } },
    security: [{ session: [] }],
    paths,
  };
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url).replace(/\\/g, '/').endsWith(process.argv[1].replace(/\\/g, '/').replace(/^.*src\//, 'src/'));
if (isMain) {
  const list = endpoints();
  const dir = join(dirname(fileURLToPath(import.meta.url)), '../../docs/api');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'REFERENCE.md'), markdown(list) + '\n');
  writeFileSync(join(dir, 'openapi.json'), JSON.stringify(openapi(list), null, 2) + '\n');
  console.log(`Wrote ${list.length} endpoints to docs/api.`);
  process.exit(0);
}
