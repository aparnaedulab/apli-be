import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import * as z from 'zod/v4';
import { env } from '../config/env.js';

/**
 * One way to ask a model for a structured answer, whichever model is set up.
 *
 * Edulab first when its key is set, Claude when only that key is set, nothing
 * otherwise. Callers pass a system prompt, the user's text and the shape they
 * expect; they get back unvalidated JSON and check it against that shape
 * themselves, so a bad reply falls back to the built-in feedback exactly as a
 * network error does.
 */

export type AiProvider = 'edulab' | 'claude';

export function aiProvider(): AiProvider | null {
  if (env.EDULAB_API_KEY) return 'edulab';
  if (env.ANTHROPIC_API_KEY) return 'claude';
  return null;
}

export const aiEnabled = (): boolean => aiProvider() !== null;

let anthropic: Anthropic | null = null;

async function askClaude(system: string, user: string, shape: z.ZodType): Promise<unknown> {
  anthropic ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const response = await anthropic.messages.parse({
    model: env.MOCK_INTERVIEW_MODEL,
    max_tokens: 16000,
    system,
    output_config: { effort: 'low', format: zodOutputFormat(shape) },
    messages: [{ role: 'user', content: user }],
  });
  // A declined request carries no usable output; treat it like any failure.
  if (response.stop_reason === 'refusal') throw new Error('refused');
  return response.parsed_output;
}

/** The JSON object in a reply, even when the model wraps it in a code fence or a sentence. */
export function jsonFrom(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fenced ? fenced[1]! : text).trim();
  try {
    return JSON.parse(body);
  } catch {
    const start = body.indexOf('{');
    const end = body.lastIndexOf('}');
    if (start === -1 || end <= start) throw new Error('no JSON in reply');
    return JSON.parse(body.slice(start, end + 1));
  }
}

/**
 * The schema without string-length limits. Edulab turns `format` into a
 * sampling grammar, and long limits (a 2,500-character body) make that grammar
 * fail to build. The caller's zod shape still enforces every limit afterwards.
 */
export function grammarSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(grammarSchema);
  if (!node || typeof node !== 'object') return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === 'minLength' || k === 'maxLength' || k === '$schema') continue;
    out[k] = grammarSchema(v);
  }
  return out;
}

async function callEdulab(system: string, user: string, format: unknown): Promise<string> {
  const res = await fetch(env.EDULAB_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-Key': env.EDULAB_API_KEY! },
    signal: AbortSignal.timeout(env.EDULAB_TIMEOUT * 1000),
    body: JSON.stringify({
      model: env.EDULAB_MODEL,
      stream: false,
      ...(format ? { format } : {}),
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    }),
  });
  if (!res.ok) throw new Error(`Edulab answered ${res.status}`);
  // The server reports some failures as 200 with an `error` field.
  const data = (await res.json()) as { error?: unknown; message?: { content?: unknown } };
  if (data.error) throw new EdulabError(typeof data.error === 'string' ? data.error : JSON.stringify(data.error));
  const content = data.message?.content;
  if (typeof content !== 'string' || !content.trim()) throw new Error('empty Edulab reply');
  return content;
}

class EdulabError extends Error {}

async function askEdulab(system: string, user: string, shape: z.ZodType): Promise<unknown> {
  const full = z.toJSONSchema(shape);
  const prompt = `${system}\n\nReply with one JSON object only, no other text, matching this JSON Schema (respect every length and count limit in it):\n${JSON.stringify(full)}`;
  try {
    return jsonFrom(await callEdulab(prompt, user, grammarSchema(full)));
  } catch (e) {
    // A schema the server cannot compile: ask again with the prompt alone.
    if (e instanceof EdulabError && /grammar/i.test(e.message)) return jsonFrom(await callEdulab(prompt, user, null));
    throw e;
  }
}

/** Asks whichever model is set up. Throws when none is, or when the call fails. */
export async function askJson(system: string, user: string, shape: z.ZodType): Promise<unknown> {
  const provider = aiProvider();
  if (provider === 'edulab') return askEdulab(system, user, shape);
  if (provider === 'claude') return askClaude(system, user, shape);
  throw new Error('no AI model is set up');
}
