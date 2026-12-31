// Supabase Edge Function: the only place that knows the Claude API key (secret ANTHROPIC_API_KEY).
// Deployed by .github/workflows/coach.yml. It uses the caller's own sign-in for the database, so
// row-level security applies; it needs no service key.

import Anthropic from 'npm:@anthropic-ai/sdk@1.25.0';
import { handle } from './core.js';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
  if (req.method !== 'POST') return reply(405, { error: 'bad_request' });

  const rpc = async (name: string, args: Record<string, unknown>) => {
    const res = await fetch(`${Deno.env.get('SUPABASE_URL')}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: {
        apikey: req.headers.get('apikey') ?? '', Authorization: req.headers.get('Authorization') ?? '', 'Content-Type': 'application/json',
      },
      body: JSON.stringify(args),
    });
    if (res.status === 401 || res.status === 403) return null;
    if (!res.ok) throw new Error(`${name}: ${res.status}`);
    return await res.json();
  };

  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  try {
    const out = await handle(await req.text(), {
      hasKey: Boolean(apiKey),
      begin: () => rpc('coach_begin', {}),
      finish: (id: string, cost: number) => rpc('coach_finish', { p_id: id, p_cost: cost }),
      // No automatic retries: each one could cost money. The app offers "Try again".
      ask: (params: any) => new Anthropic({ apiKey, maxRetries: 0, timeout: 130_000 }).messages.stream(params).finalMessage(),
      log: (m: string) => console.error(m),
    });
    return reply(out.status, out.body);
  } catch (e) {
    console.error(e instanceof Error ? e.message : 'error');
    return reply(500, { error: 'failed' });
  }
});
