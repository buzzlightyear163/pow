// The real server code (supabase/schema.sql) in a small local Postgres. For tests and local runs only.
import { PGlite } from '@electric-sql/pglite';
import { readFile } from 'node:fs/promises';
export async function makeDb() {
  const db = new PGlite();
  await db.exec('create role anon; create role authenticated;');
  await db.exec(await readFile(new URL('../supabase/schema.sql', import.meta.url), 'utf8'));
  return db;
}
export async function call(db, fn, b = {}) {
  if (fn === 'pow_state') return (await db.query('select public.pow_state() r')).rows[0].r;
  if (fn === 'pow_share') return (await db.query('select public.pow_share($1,$2,$3) r', [b.address, b.blockhash, b.nonce])).rows[0].r;
  if (fn === 'pow_payouts') return (await db.query('select * from public.pow_payouts($1::date)', [b.day])).rows;
  throw new Error('unknown');
}
