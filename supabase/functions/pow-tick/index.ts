// The keeper. Runs every 30 seconds from pg_cron: takes a fresh testnet blockhash, reads creator fees
// and holder balances from mainnet, seals shares on testnet and locks yesterday's payout list.
// It never holds or moves real SOL. Its only wallet is a testnet wallet that it makes itself.
import postgres from 'npm:postgres@3.4.5';
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { Connection, Keypair, PublicKey, Transaction, TransactionInstruction } from 'npm:@solana/web3.js@1.98.0';
import { bondingCurveCreator, feeAccounts, feeLamports, ataFor, tokenAmount } from './pump.ts';

const sql = postgres(Deno.env.get('SUPABASE_DB_URL')!, { prepare: false, max: 2, idle_timeout: 20 });
const TESTNET = 'https://api.testnet.solana.com';
const MAINNET = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'];
const MEMO = new PublicKey('MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr');

async function rpc(urls: string[], method: string, params: unknown[]) {
  let err: unknown;
  for (const url of urls) {
    try {
      const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(6000),
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
      const j = await r.json();
      if (j.error) throw new Error(j.error.message);
      return j.result;
    } catch (e) { err = e; }
  }
  throw err;
}
// null = the account does not exist. Throws if the RPC fails, so a failure is never read as "empty".
async function accounts(keys: PublicKey[]): Promise<({ data: Buffer; lamports: number; owner: string } | null)[]> {
  const out = [];
  for (let i = 0; i < keys.length; i += 100) {
    const r = await rpc(MAINNET, 'getMultipleAccounts', [keys.slice(i, i + 100).map((k) => k.toBase58()), { encoding: 'base64', commitment: 'confirmed' }]);
    for (const a of r.value) out.push(a ? { data: Buffer.from(a.data[0], 'base64'), lamports: a.lamports, owner: a.owner } : null);
  }
  return out;
}
const cfg = async () => Object.fromEntries((await sql`select key, val from pow.config`).map((r) => [r.key, r.val]));
const set = (k: string, v: string) => sql`insert into pow.config values (${k}, ${v}) on conflict (key) do update set val = excluded.val`;

async function round() {
  const [last] = await sql`select extract(epoch from now() - started_at)::float age from pow.rounds order by id desc limit 1`;
  if (last && last.age < 50) return 'kept';
  const r = await rpc([TESTNET], 'getLatestBlockhash', [{ commitment: 'finalized' }]);
  await sql`insert into pow.rounds (blockhash, slot) values (${r.value.blockhash}, ${r.context.slot})`;
  return r.value.blockhash;
}

async function fees(c: Record<string, string>) {
  if (!c.mint) return 'no mint';
  const mint = new PublicKey(c.mint);
  const creator = await bondingCurveCreator(mint, accounts);
  if (!creator) return 'coin not on chain yet';
  const f = feeAccounts(creator);
  const total = feeLamports(await accounts([f.vault, f.ammWsol]));
  const [g] = await sql`select pow.add_fees(${f.vault.toBase58()}, ${total}) gain`;
  return { creator: creator.toBase58(), vault: total, gain: Number(g.gain) };
}

async function checkHolders(mint: PublicKey, list: string[]) {
  if (!list.length) return 0;
  const [m] = await accounts([mint]);
  if (!m) return 0;
  const program = new PublicKey(m.owner), scale = 10 ** m.data[44];
  const res = await accounts(list.map((a) => ataFor(new PublicKey(a), mint, program)));
  const rows = list.map((address, i) => ({ address, balance: tokenAmount(res[i]) / scale }));
  await sql`insert into pow.holders (address, balance) select * from unnest(${rows.map((r) => r.address)}::text[], ${rows.map((r) => r.balance)}::numeric[])
    on conflict (address) do update set balance = excluded.balance, checked_at = now()`;
  return rows.length;
}

async function holders(c: Record<string, string>) {
  if (!c.mint) return 'no mint';
  const due = await sql`select m.address from pow.miners m left join pow.holders h using (address) where m.day = pow.today() and m.points > 0
    and (h.checked_at is null or h.checked_at < now() - interval '3 minutes') order by h.checked_at nulls first limit 300`;
  return checkHolders(new PublicKey(c.mint), due.map((r) => r.address));
}

async function finalize(c: Record<string, string>) {
  if (!c.mint) return 'no mint';
  const days = await sql`select day::text from (select day from pow.miners union select day from pow.fees) x where day < pow.today() and day not in (select day from pow.days) order by day`;
  const out = [];
  for (const { day } of days) {
    const list = await sql`select address from pow.miners where day = ${day} and points > 0`;
    const n = await checkHolders(new PublicKey(c.mint), list.map((r) => r.address));
    if (list.length && !n) return 'balances not readable yet';
    out.push([day, (await sql`select pow.finalize(${day}::date) n`)[0].n]);
  }
  return out;
}

async function seal(c: Record<string, string>) {
  let kp: Keypair;
  if (c.keeper_secret) kp = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(c.keeper_secret)));
  else {
    kp = Keypair.generate();
    await set('keeper_secret', JSON.stringify([...kp.secretKey]));
    await set('keeper_pub', kp.publicKey.toBase58());
  }
  const bal = (await rpc([TESTNET], 'getBalance', [kp.publicKey.toBase58()])).value;
  const on = bal > 1_000_000;
  if ((c.keeper_on === '1') !== on) await set('keeper_on', on ? '1' : '0');
  if (!on) return `keeper ${kp.publicKey.toBase58()} needs test SOL`;
  const pend = await sql`select hash from pow.shares where seal is null order by at, hash limit 5000`;
  if (!pend.length) return 'nothing to seal';
  const hashes = pend.map((p) => Buffer.from(p.hash).toString('hex'));
  const root = createHash('sha256').update(hashes.join('')).digest('hex');
  const [r] = await sql`select max(id) id from pow.rounds`;
  const conn = new Connection(TESTNET, 'confirmed');
  const tx = new Transaction().add(new TransactionInstruction({ keys: [], programId: MEMO,
    data: Buffer.from(`POW|round:${r.id}|shares:${pend.length}|root:${root}`) }));
  const bh = await conn.getLatestBlockhash('confirmed');
  tx.recentBlockhash = bh.blockhash; tx.feePayer = kp.publicKey; tx.sign(kp);
  const sig = await conn.sendRawTransaction(tx.serialize());
  // only list a seal once testnet has confirmed it
  for (let i = 0; i < 12; i++) {
    await new Promise((ok) => setTimeout(ok, 1000));
    const s = (await conn.getSignatureStatuses([sig])).value[0];
    if (s?.err) throw new Error('seal failed on chain');
    if (s && s.confirmationStatus !== 'processed') {
      await sql.begin(async (t) => {
        const [x] = await t`insert into pow.seals (sig, count, root, round) values (${sig}, ${pend.length}, ${root}, ${r.id}) returning id`;
        await t`update pow.shares set seal = ${x.id} where hash in (select decode(h, 'hex') from unnest(${hashes}::text[]) h)`;
      });
      return sig;
    }
  }
  return 'seal not confirmed, tries again';
}

async function cleanup() {
  await sql`delete from pow.shares where at < now() - interval '3 days'`;
  await sql`delete from pow.ips where minute < extract(epoch from now()) / 60 - 5`;
  await sql`delete from pow.rounds where started_at < now() - interval '2 days'`;
}

Deno.serve(async (req) => {
  const c = await cfg();
  if (!c.cron_secret || req.headers.get('x-cron') !== c.cron_secret) return new Response('no', { status: 401 });
  const got = await sql`update pow.lock set at = now() where id = 1 and at < now() - interval '20 seconds' returning id`;
  if (!got.length) return new Response('busy');
  const out: Record<string, unknown> = {};
  const step = async (name: string, f: () => Promise<unknown>) => { try { out[name] = await f(); } catch (e) { out[name] = `error: ${(e as Error).message}`; } };
  await step('round', round);
  await step('finalize', () => finalize(c)); // before fees, so a new day starts clean
  await step('fees', () => fees(c));
  await step('holders', () => holders(c));
  await step('seal', () => seal(c));
  await step('cleanup', cleanup);
  await set('last_tick', JSON.stringify({ at: new Date().toISOString(), ...out }));
  return Response.json(out);
});
