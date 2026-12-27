-- POW server. Everything lives in its own schema, plus three public functions the site may call.
create schema if not exists pow;
revoke all on schema pow from public, anon, authenticated;

create table pow.config (key text primary key, val text not null);
insert into pow.config values
 ('difficulty','26'),('hold_min','100000'),('day_cap','5000'),('miner_pct','90'),
 ('cron_secret', gen_random_uuid()::text || gen_random_uuid()::text);
create table pow.lock (id int primary key, at timestamptz not null);
insert into pow.lock values (1, 'epoch');
create table pow.rounds (id bigint generated always as identity primary key, blockhash text not null, slot bigint, started_at timestamptz not null default now());
create table pow.seals (id bigint generated always as identity primary key, sig text not null, count int not null, root text not null, round bigint, at timestamptz not null default now());
create table pow.shares (hash bytea primary key, address text not null, zeros int not null, points int not null, round bigint not null, at timestamptz not null default now(), seal bigint);
create index on pow.shares (at) where seal is null;
create index on pow.shares (at);
create table pow.miners (day date not null, address text not null, points int not null default 0, shares int not null default 0, primary key (day, address));
create table pow.holders (address text primary key, balance numeric not null default 0, checked_at timestamptz not null default now());
create table pow.fees (day date primary key, lamports bigint not null default 0);
create table pow.days (day date primary key, fees bigint not null, to_miners bigint not null, finalized_at timestamptz not null default now());
create table pow.payouts (day date not null, address text not null, points int not null, balance numeric, lamports bigint not null, primary key (day, address));
create table pow.ips (ip text not null, minute bigint not null, n int not null default 1, primary key (ip, minute));

do $$ declare t text; begin
  foreach t in array array['config','lock','rounds','seals','shares','miners','holders','fees','days','payouts','ips'] loop
    execute format('alter table pow.%I enable row level security', t);
  end loop; end $$;

create function pow.cfg(k text) returns text language sql stable set search_path = '' as $$ select val from pow.config where key = k $$;
create function pow.today() returns date language sql stable set search_path = '' as $$ select (now() at time zone 'utc')::date $$;

-- a Solana address is base58 that decodes to exactly 32 bytes
create function pow.is_address(a text) returns boolean language plpgsql immutable set search_path = '' as $$
declare v numeric := 0; p int; z int := 0; n int := 0; lead boolean := true; c text;
begin
  if a is null or length(a) < 32 or length(a) > 44 then return false; end if;
  foreach c in array string_to_array(a, null) loop
    p := strpos('123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz', c);
    if p = 0 then return false; end if;
    if lead and p = 1 then z := z + 1; else lead := false; end if;
    v := v * 58 + (p - 1);
  end loop;
  while v > 0 loop v := div(v, 256); n := n + 1; end loop;
  return z + n = 32;
end $$;

-- check one share and count it
create function public.pow_share(address text, blockhash text, nonce text) returns jsonb
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  a text := pow_share.address; bh text := pow_share.blockhash; nn text := pow_share.nonce;
  diff int := pow.cfg('difficulty')::int; cap int := pow.cfg('day_cap')::int;
  r pow.rounds; h bytea; z int := 0; b int; i int; pts int; had int; total int; hits int;
  d date := pow.today(); who text;
begin
  if nn is null or nn !~ '^[0-9a-f]{4}[0-9]{12}$' then return jsonb_build_object('ok', false, 'error', 'Bad nonce.'); end if;
  if a is null or a !~ '^[1-9A-HJ-NP-Za-km-z]{32,44}$' then return jsonb_build_object('ok', false, 'error', 'That is not a Solana address.'); end if;
  select * into r from (select * from pow.rounds order by id desc limit 2) x where x.blockhash = bh limit 1;
  if r.id is null or r.started_at < now() - interval '4 minutes' then
    return jsonb_build_object('ok', false, 'stale', true, 'error', 'That round is over. Your rig has moved to the new blockhash.');
  end if;
  h := sha256(convert_to(bh || ':' || a || ':' || nn, 'UTF8'));
  for i in 0..31 loop
    b := get_byte(h, i);
    if b = 0 then z := z + 8; continue; end if;
    while b < 128 loop z := z + 1; b := b * 2; end loop;
    exit;
  end loop;
  if z < diff then return jsonb_build_object('ok', false, 'error', format('Only %s zero bits. Needs %s.', z, diff)); end if;

  who := md5(coalesce(nullif(current_setting('request.headers', true), '')::jsonb ->> 'cf-connecting-ip', 'none'));
  insert into pow.ips as t values (who, floor(extract(epoch from now()) / 60)::bigint, 1)
    on conflict on constraint ips_pkey do update set n = t.n + 1 returning t.n into hits;
  if hits > 60 then return jsonb_build_object('ok', false, 'error', 'Too many shares from one connection. Slow down for a minute.'); end if;

  insert into pow.miners as m (day, address) select d, a where pow.is_address(a) on conflict on constraint miners_pkey do nothing;
  -- lock this miner's row so the cap holds when several shares land at once
  select m.points into had from pow.miners m where m.day = d and m.address = a for update;
  if had is null then return jsonb_build_object('ok', false, 'error', 'That is not a Solana address.'); end if;
  if had >= cap then return jsonb_build_object('ok', false, 'capped', true, 'pointsToday', had, 'error', format('You reached the daily cap of %s points. Points reset at 00:00 UTC.', to_char(cap, 'FM999,999'))); end if;

  pts := least(2 ^ least(z - diff, 6), cap - had)::int;
  insert into pow.shares (hash, address, zeros, points, round) values (h, a, z, pts, r.id) on conflict do nothing;
  if not found then return jsonb_build_object('ok', false, 'error', 'Share already counted.'); end if;
  update pow.miners m set points = m.points + pts, shares = m.shares + 1 where m.day = d and m.address = a returning m.points into total;
  return jsonb_build_object('ok', true, 'hash', encode(h, 'hex'), 'zeros', z, 'points', pts, 'pointsToday', total, 'cap', cap);
end $$;

-- everything the page shows, in one call
create function public.pow_state() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  d date := pow.today(); ca text := pow.cfg('mint'); hold numeric := pow.cfg('hold_min')::numeric; pct int := pow.cfg('miner_pct')::int;
  vault text := pow.cfg('vault');
  r pow.rounds; fee bigint; total bigint; payable bigint; n int; sh bigint; to_m numeric; last pow.days; live boolean;
begin
  live := ca is not null and vault is not null;
  select * into r from pow.rounds order by id desc limit 1;
  select coalesce(sum(m.points), 0), coalesce(sum(m.points) filter (where ca is null or x.balance >= hold), 0), count(*), coalesce(sum(m.shares), 0)
    into total, payable, n, sh from pow.miners m left join pow.holders x using (address) where m.day = d and m.points > 0;
  select lamports into fee from pow.fees where day = d;
  to_m := coalesce(fee, 0)::numeric * pct / 100 / 1e9;
  select * into last from pow.days order by day desc limit 1;
  return jsonb_build_object(
    'mint', ca, 'hold', hold, 'cap', pow.cfg('day_cap')::int,
    'round', case when r.id is null then null else jsonb_build_object('round', r.id, 'blockhash', r.blockhash, 'slot', r.slot,
      'age', extract(epoch from now() - r.started_at), 'difficulty', pow.cfg('difficulty')::int) end,
    'board', jsonb_build_object('day', d, 'miners', n, 'shares', sh, 'points', total, 'payable', payable, 'top', coalesce((
      select jsonb_agg(jsonb_build_object('address', t.address, 'points', t.points, 'paid', t.paid) order by t.points desc, t.address) from (
        select m.address, m.points, case when ca is null then null else coalesce(x.balance >= hold, false) end paid
        from pow.miners m left join pow.holders x using (address) where m.day = d and m.points > 0 order by m.points desc, m.address limit 25) t), '[]'::jsonb)),
    'pot', jsonb_build_object('vault', vault, 'feesSol', case when live then coalesce(fee, 0) / 1e9 end, 'minerShare', pct,
      'toMiners', case when live then to_m end, 'perPoint', case when live and payable > 0 then to_m / payable end),
    'last', case when last.day is null then null else jsonb_build_object('day', last.day, 'toMiners', last.to_miners / 1e9,
      'miners', (select count(*) from pow.payouts p where p.day = last.day)) end,
    'keeperOn', coalesce(pow.cfg('keeper_on') = '1', false),
    'seals', coalesce((select jsonb_agg(jsonb_build_object('sig', s.sig, 'count', s.count, 'round', s.round, 'at', s.at) order by s.id desc)
      from (select * from pow.seals order by id desc limit 8) s), '[]'::jsonb));
end $$;

-- the locked payout list for one finished day
create function public.pow_payouts(day date) returns table (address text, points int, sol numeric)
language sql stable security definer set search_path = '' as $$
  select p.address, p.points, round(p.lamports / 1e9::numeric, 9) from pow.payouts p where p.day = pow_payouts.day order by p.points desc, p.address $$;

-- add newly earned creator fees to today's pot. `now_lamports` is what the fee vaults hold right now.
-- The vault only shrinks when fees are claimed, so after a drop everything in it is new.
create function pow.add_fees(vault_now text, now_lamports bigint) returns bigint language plpgsql set search_path = '' as $$
declare prev bigint := pow.cfg('vault_last')::bigint; same boolean := pow.cfg('vault') is not distinct from vault_now; gain bigint;
begin
  gain := case when prev is null or not same then 0 when now_lamports >= prev then now_lamports - prev else now_lamports end;
  insert into pow.config values ('vault', vault_now), ('vault_last', now_lamports::text) on conflict (key) do update set val = excluded.val;
  insert into pow.fees as f values (pow.today(), gain) on conflict (day) do update set lamports = f.lamports + excluded.lamports;
  return gain;
end $$;

-- lock a finished day: split the miners' part by points between wallets that hold enough.
-- With nobody to pay, the day's fees move to today's pot.
create function pow.finalize(d date) returns int language plpgsql set search_path = '' as $$
declare fee bigint; part bigint; tot bigint; hold numeric := pow.cfg('hold_min')::numeric; n int := 0;
begin
  if d >= pow.today() or pow.cfg('mint') is null or exists (select 1 from pow.days where day = d) then return 0; end if;
  select coalesce((select lamports from pow.fees where day = d), 0) into fee;
  part := div(fee::numeric * pow.cfg('miner_pct')::int, 100)::bigint;
  select coalesce(sum(m.points), 0) into tot from pow.miners m join pow.holders x using (address) where m.day = d and m.points > 0 and x.balance >= hold;
  if tot = 0 then
    if fee > 0 then insert into pow.fees as f values (pow.today(), fee) on conflict (day) do update set lamports = f.lamports + excluded.lamports; end if;
    insert into pow.days values (d, fee, 0);
    return 0;
  end if;
  insert into pow.payouts select d, m.address, m.points, x.balance, div(part::numeric * m.points, tot)::bigint
    from pow.miners m join pow.holders x using (address) where m.day = d and m.points > 0 and x.balance >= hold;
  get diagnostics n = row_count;
  insert into pow.days values (d, fee, part);
  return n;
end $$;

revoke all on function public.pow_share(text,text,text), public.pow_state(), public.pow_payouts(date) from public;
grant execute on function public.pow_share(text,text,text), public.pow_state(), public.pow_payouts(date) to anon, authenticated;
revoke all on all functions in schema pow from public, anon, authenticated;
