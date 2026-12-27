// Where pump.fun keeps a coin's creator fees, and how to read token balances.
import { Buffer } from 'node:buffer';
import { PublicKey } from 'npm:@solana/web3.js@1.98.0';

const PUMP = new PublicKey('6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P');
const AMM = new PublicKey('pAMMBay6oceH9fJKBRHGP5D4bD4sWpmSwMn52FMfXEA');
const TOKEN = new PublicKey('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA');
const ATA = new PublicKey('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL');
const WSOL = new PublicKey('So11111111111111111111111111111111111111112');
const RENT = 890_880; // the vault's rent, not a fee

type Acc = { data: Buffer; lamports: number; owner: string } | null;
const pda = (seeds: Uint8Array[], p: PublicKey) => PublicKey.findProgramAddressSync(seeds, p)[0];
export const ataFor = (owner: PublicKey, mint: PublicKey, program: PublicKey) => pda([owner.toBuffer(), program.toBuffer(), mint.toBuffer()], ATA);
export const tokenAmount = (a: Acc) => (a && a.data.length >= 72 ? Number(a.data.readBigUInt64LE(64)) : 0);

export async function bondingCurveCreator(mint: PublicKey, get: (k: PublicKey[]) => Promise<Acc[]>) {
  const [a] = await get([pda([Buffer.from('bonding-curve'), mint.toBuffer()], PUMP)]);
  if (!a || a.owner !== PUMP.toBase58() || a.data.length < 81) return null;
  return new PublicKey(a.data.subarray(49, 81));
}
// bonding-curve fees sit as SOL in one vault, PumpSwap fees as wrapped SOL in another
export function feeAccounts(creator: PublicKey) {
  const amm = pda([Buffer.from('creator_vault'), creator.toBuffer()], AMM);
  return { vault: pda([Buffer.from('creator-vault'), creator.toBuffer()], PUMP), ammWsol: ataFor(amm, WSOL, TOKEN) };
}
export const feeLamports = ([v, w]: Acc[]) => Math.max(0, (v?.lamports ?? 0) - RENT) + tokenAmount(w);
