// Fill these in at launch. Everything else on the site reads from here.
export const SITE = {
  name: 'POW',
  ticker: '$POW',
  // Contract address: paste it here when the coin is live on pump.fun.
  ca: '',
  // The server (Supabase). The publishable key is meant to be public.
  api: import.meta.env.VITE_API || 'https://bfkvjfxikgcucppmwill.supabase.co',
  apiKey: 'sb_publishable_-6ibhnoyIaG2O3w-4aQgUw_43DJ5WAA',
  // X (Twitter) profile of the coin.
  x: 'https://x.com/',
  // Your domain, e.g. https://pow.example (used for share links only).
  domain: 'https://powdot.fun',
};

export const pumpUrl = () => (SITE.ca ? `https://pump.fun/coin/${SITE.ca}` : 'https://pump.fun');
export const dexUrl = () => (SITE.ca ? `https://dexscreener.com/solana/${SITE.ca}` : 'https://dexscreener.com/solana');
export const explorerTx = (sig) => `https://explorer.solana.com/tx/${sig}?cluster=testnet`;
export const explorerAddr = (a, cluster = 'mainnet') =>
  `https://explorer.solana.com/address/${a}${cluster === 'testnet' ? '?cluster=testnet' : ''}`;
