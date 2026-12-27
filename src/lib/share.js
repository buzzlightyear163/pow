// Rules for a POW share. Shared by the browser miner and the server.
// A share is a nonce where sha256("<blockhash>:<address>:<nonce>")
// starts with at least `difficulty` zero bits.

export const NONCE_LEN = 16;

export function shareMessage(blockhash, address, nonce) {
  return `${blockhash}:${address}:${nonce}`;
}

export function sharePrefix(blockhash, address) {
  return `${blockhash}:${address}:`;
}

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

export function base58Decode(s) {
  if (typeof s !== 'string' || !s.length) return null;
  const bytes = [];
  for (const ch of s) {
    const v = B58.indexOf(ch);
    if (v < 0) return null;
    let carry = v;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 255;
      carry >>= 8;
    }
    while (carry) { bytes.push(carry & 255); carry >>= 8; }
  }
  for (const ch of s) { if (ch === '1') bytes.push(0); else break; }
  return Uint8Array.from(bytes.reverse());
}

// A Solana address is base58 that decodes to exactly 32 bytes.
export function isSolanaAddress(s) {
  if (typeof s !== 'string') return false;
  const t = s.trim();
  if (t.length < 32 || t.length > 44) return false;
  const b = base58Decode(t);
  return !!b && b.length === 32;
}

export function isNonce(n) {
  return typeof n === 'string' && n.length === NONCE_LEN && /^[0-9a-f]{4}[0-9]{12}$/.test(n);
}

export function zeroBitsOfHex(hex) {
  let n = 0;
  for (const c of hex) {
    const v = parseInt(c, 16);
    if (v === 0) { n += 4; continue; }
    return n + Math.clz32(v) - 28;
  }
  return n;
}

export function shortAddr(a) {
  return a && a.length > 10 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a || '';
}
