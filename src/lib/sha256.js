// Small, fast SHA-256 for the miner.
// The prefix (blockhash:address:) is hashed once into a "midstate",
// so each nonce only costs the last one or two compression rounds.

const K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];

const W = new Int32Array(64);

// state: Int32Array(8), block: Uint8Array, offset into block
export function compress(state, block, off) {
  for (let i = 0; i < 16; i++) {
    const j = off + i * 4;
    W[i] = (block[j] << 24) | (block[j + 1] << 16) | (block[j + 2] << 8) | block[j + 3];
  }
  for (let i = 16; i < 64; i++) {
    const w15 = W[i - 15], w2 = W[i - 2];
    const s0 = ((w15 >>> 7) | (w15 << 25)) ^ ((w15 >>> 18) | (w15 << 14)) ^ (w15 >>> 3);
    const s1 = ((w2 >>> 17) | (w2 << 15)) ^ ((w2 >>> 19) | (w2 << 13)) ^ (w2 >>> 10);
    W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
  }
  let a = state[0], b = state[1], c = state[2], d = state[3];
  let e = state[4], f = state[5], g = state[6], h = state[7];
  for (let i = 0; i < 64; i++) {
    const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
    const ch = (e & f) ^ (~e & g);
    const t1 = (h + S1 + ch + K[i] + W[i]) | 0;
    const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
    const mj = (a & b) ^ (a & c) ^ (b & c);
    const t2 = (S0 + mj) | 0;
    h = g; g = f; f = e; e = (d + t1) | 0;
    d = c; c = b; b = a; a = (t1 + t2) | 0;
  }
  state[0] = (state[0] + a) | 0; state[1] = (state[1] + b) | 0;
  state[2] = (state[2] + c) | 0; state[3] = (state[3] + d) | 0;
  state[4] = (state[4] + e) | 0; state[5] = (state[5] + f) | 0;
  state[6] = (state[6] + g) | 0; state[7] = (state[7] + h) | 0;
}

const enc = new TextEncoder();

// A Hasher for messages of the form prefix + nonce, where the nonce
// always has the same length. Only the tail blocks are recomputed.
export function makeHasher(prefix, nonceLen) {
  const p = enc.encode(prefix);
  const full = Math.floor(p.length / 64) * 64;
  const mid = new Int32Array(IV);
  for (let o = 0; o < full; o += 64) compress(mid, p, o);
  const tailLen = p.length - full + nonceLen;
  const total = p.length + nonceLen;
  const blocks = tailLen + 9 > 64 ? 2 : 1;
  const tail = new Uint8Array(blocks * 64);
  tail.set(p.subarray(full), 0);
  const nonceAt = p.length - full;
  tail[tailLen] = 0x80;
  const bits = total * 8;
  const end = blocks * 64;
  tail[end - 4] = (bits >>> 24) & 255;
  tail[end - 3] = (bits >>> 16) & 255;
  tail[end - 2] = (bits >>> 8) & 255;
  tail[end - 1] = bits & 255;
  tail[end - 5] = Math.floor(bits / 2 ** 32) & 255;
  const st = new Int32Array(8);
  return {
    tail, nonceAt, blocks, st,
    // hash with the nonce bytes already written into tail at nonceAt
    run() {
      st.set(mid);
      compress(st, tail, 0);
      if (blocks === 2) compress(st, tail, 64);
      return st;
    },
  };
}

export function leadingZeroBits(st) {
  let n = 0;
  for (let i = 0; i < 8; i++) {
    const w = st[i] >>> 0;
    if (w === 0) { n += 32; continue; }
    return n + Math.clz32(w);
  }
  return n;
}

export function toHex(st) {
  let s = '';
  for (let i = 0; i < 8; i++) s += (st[i] >>> 0).toString(16).padStart(8, '0');
  return s;
}

// Generic SHA-256 for any string (used for checks and previews).
export function sha256Hex(str) {
  const p = enc.encode(str);
  const st = new Int32Array(IV);
  const padded = new Uint8Array(Math.ceil((p.length + 9) / 64) * 64);
  padded.set(p);
  padded[p.length] = 0x80;
  const bits = p.length * 8;
  const n = padded.length;
  padded[n - 4] = (bits >>> 24) & 255; padded[n - 3] = (bits >>> 16) & 255;
  padded[n - 2] = (bits >>> 8) & 255; padded[n - 1] = bits & 255;
  padded[n - 5] = Math.floor(bits / 2 ** 32) & 255;
  for (let o = 0; o < n; o += 64) compress(st, padded, o);
  return toHex(st);
}
