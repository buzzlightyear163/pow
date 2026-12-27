# POW: proof of work, paid in SOL

Website and server for the $POW coin on pump.fun. Visitors paste a Solana address and their
browser hashes against live Solana testnet blockhashes. The server checks each share, keeps a
daily board, seals batches on testnet as memo transactions, reads the coin's creator fees from
mainnet and locks a payout list each day for wallets that hold enough $POW.

```
npm install
npm run dev      # the site
npm test         # the server code in a local Postgres
npm run mock     # the built site with made-up chain data on localhost:5174
```

- `src/`: the page and the miner (one Web Worker per thread)
- `supabase/schema.sql`: share checks, points, caps, pot and payout list
- `supabase/functions/pow-tick`: the keeper, run every 30 seconds by `supabase/cron.sql`
- `src/config.js`: CA, X link, domain and server address
