import * as z from 'zod/v4';
import { aiProvider, askJson } from '../lib/ai.js';
import { env } from '../config/env.js';

/**
 * npm run ai:check - one small request to the configured model, to confirm
 * the key and address in .env work before anyone relies on them.
 */

const provider = aiProvider();
if (!provider) {
  console.log('No AI model is set up: EDULAB_API_KEY and ANTHROPIC_API_KEY are both blank. Built-in feedback is in use.');
  process.exit(1);
}
console.log(provider === 'edulab' ? `Asking ${env.EDULAB_MODEL} at ${env.EDULAB_URL} ...` : 'Asking Claude ...');

const started = Date.now();
try {
  const reply = await askJson(
    'You check that an API connection works.',
    'Reply with ok set to true and a one-sentence greeting.',
    z.object({ ok: z.boolean(), greeting: z.string() }),
  );
  console.log(`Answered in ${((Date.now() - started) / 1000).toFixed(1)}s:`, reply);
} catch (e) {
  console.log('Failed:', e instanceof Error ? e.message : e);
  process.exit(1);
}
