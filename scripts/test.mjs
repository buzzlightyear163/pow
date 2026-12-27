// Tests the server code in a local Postgres. Run: npm test
import { createHash } from 'node:crypto';
import { makeDb, call } from './db.mjs';
import { zeroBitsOfHex } from '../src/lib/share.js';
let bad = 0;
const ok = (n, c, x = '') => { if (!c) bad++; console.log(c ? 'ok  ' : 'FAIL', n, c ? '' : JSON.stringify(x)); };
const db = await makeDb(), q = (s) => db.exec(s);
const A = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM', B = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU';
const C = 'So11111111111111111111111111111111111111112';
const R1 = 'GHtXQBsoZHVnNFa9YevAzFr17DJjgHXk3ycTKD5xD3Zi';
let n = 0;
const mine = (addr, bh, min) => { for (;;) { const nonce = 'beef' + String(n++).padStart(12, '0');
  const z = zeroBitsOfHex(createHash('sha256').update(`${bh}:${addr}:${nonce}`).digest('hex')); if (z >= min) return { s: { address: addr, blockhash: bh, nonce }, z }; } };
let s = await call(db, 'pow_state');
ok('empty server answers', s.round === null && s.board.top.length === 0 && s.pot.feesSol === null, s);
await q(`update pow.config set val='10' where key='difficulty'; insert into pow.rounds (blockhash) values ('${R1}')`);
let same = true;
for (let i = 0; i < 40; i++) { const m = mine(A, R1, 10); const r = await call(db, 'pow_share', m.s);
  if (!r.ok || r.zeros !== m.z || r.points !== Math.min(64, 2 ** (m.z - 10))) { same = false; console.log(m, r); } }
ok('40 shares: zero bits and points match the browser rules', same);
const one = mine(A, R1, 10); await call(db, 'pow_share', one.s);
ok('same share is refused twice', (await call(db, 'pow_share', one.s)).error === 'Share already counted.');
ok('weak share is refused', /zero bits/.test((await call(db, 'pow_share', { address: A, blockhash: R1, nonce: 'beef999999999999' })).error));
ok('old round is refused', (await call(db, 'pow_share', { ...one.s, blockhash: B })).stale);
const fake = A.slice(0, 40), fr = await call(db, 'pow_share', mine(fake, R1, 10).s);
ok('address with the wrong length is refused', /not a Solana address/.test(fr.error), fr);
ok('address with leading ones is accepted', (await db.query('select pow.is_address($1) r', ['1'.repeat(32)])).rows[0].r && (await call(db, 'pow_share', mine(C, R1, 10).s)).ok);
await q('delete from pow.ips; update pow.miners set points = 4999');
const near = await call(db, 'pow_share', mine(A, R1, 12).s);
ok('points stop exactly at the cap', near.pointsToday === 5000 && near.points === 1, near);
ok('capped wallet is refused', (await call(db, 'pow_share', mine(A, R1, 10).s)).capped);
await q('delete from pow.ips; delete from pow.miners');
let slow = 0; for (let i = 0; i < 65; i++) if (/Too many/.test((await call(db, 'pow_share', mine(B, R1, 10).s)).error || '')) slow++;
ok('a connection gets at most 60 shares a minute', slow === 5, slow);
// pot
const add = async (l) => Number((await db.query('select pow.add_fees($1,$2) g', [C, l])).rows[0].g);
ok('fees: first reading is a baseline', (await add(500)) === 0);
ok('fees: growth counts', (await add(1_000_000_500)) === 1_000_000_000);
ok('fees: a claim does not shrink the pot', (await add(300)) === 300 && (await add(1300)) === 1000);
// payouts
await q(`insert into pow.config values ('mint','${C}'); delete from pow.miners; insert into pow.miners values (pow.today(),'${A}',300,1),(pow.today(),'${B}',100,1),(pow.today(),'${C}',600,1);
 insert into pow.holders values ('${A}',100000),('${B}',250000.5),('${C}',99999.9)`);
s = await call(db, 'pow_state');
ok('only holders count toward the pot', s.board.payable === 400 && s.board.top[0].paid === false && s.board.top[1].paid === true, s.board);
ok('today can not be locked', (await db.query('select pow.finalize(pow.today()) n')).rows[0].n === 0);
await q(`insert into pow.miners select day-1,address,points,shares from pow.miners; insert into pow.fees values (pow.today()-1, 1000000000)`);
ok('yesterday is locked', (await db.query('select pow.finalize(pow.today()-1) n')).rows[0].n === 2);
await db.query('select pow.finalize(pow.today()-1) n');
const y = (await db.query('select (pow.today()-1)::text d')).rows[0].d, list = await call(db, 'pow_payouts', { day: y });
ok('payout list: 0.9 SOL split 3 to 1, holders only', list.length === 2 && Number(list[0].sol) === 0.675 && Number(list[1].sol) === 0.225, list);
await q(`insert into pow.fees values (pow.today()-2, 777); select pow.finalize(pow.today()-2)`);
ok('a day with nobody to pay moves its fees forward', Number((await db.query('select lamports l from pow.fees where day=pow.today()')).rows[0].l) === 1_000_001_300 + 777);
await q('set role anon');
let shut = 0; for (const t of ['pow.config', 'pow.shares']) try { await db.query(`select * from ${t}`); } catch { shut++; }
ok('visitors can not read the tables or keys', shut === 2 && (await call(db, 'pow_state')).keeper_secret === undefined);
console.log(bad ? `\n${bad} failed` : '\nAll checks passed.'); process.exit(bad ? 1 : 0);
