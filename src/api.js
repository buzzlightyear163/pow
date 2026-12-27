// Talks to the server: three database functions on Supabase (see supabase/schema.sql).
import { SITE } from './config.js';

async function call(fn, body = {}) {
  if (!SITE.api) throw new Error('no server');
  const r = await fetch(`${SITE.api}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SITE.apiKey },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return r.json();
}

export const state = () => call('pow_state');
export const payouts = (day) => call('pow_payouts', { day });
export const submit = ({ address, blockhash, nonce }) => call('pow_share', { address, blockhash, nonce });
