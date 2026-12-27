// One mining thread. Hashes "<blockhash>:<address>:<nonce>" as fast as it can
// and reports every hash that meets the difficulty.
import { makeHasher, leadingZeroBits, toHex } from './lib/sha256.js';
import { sharePrefix, NONCE_LEN } from './lib/share.js';

let job = null;
let running = false;

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'start') {
    job = m;
    if (!running) { running = true; loop(); }
  } else if (m.type === 'stop') {
    running = false;
    job = null;
  }
};

function loop() {
  let current = null, h = null, digits = null, counter = 0, best = 0;
  const CHUNK = 40000;
  const tick = () => {
    if (!running || !job) return;
    if (current !== job) {
      current = job;
      h = makeHasher(sharePrefix(job.blockhash, job.address), NONCE_LEN);
      const t = h.tail, at = h.nonceAt;
      for (let i = 0; i < 4; i++) t[at + i] = job.tag.charCodeAt(i);
      digits = at + 4;
      counter = Math.floor(Math.random() * 1e11);
      writeCounter(t, digits, counter);
      best = 0;
    }
    const t = h.tail, diff = current.difficulty;
    const t0 = performance.now();
    const found = [], near = [];
    for (let i = 0; i < CHUNK; i++) {
      // increment the 12 decimal digits in place
      let p = digits + 11;
      while (true) {
        if (t[p] === 57) { t[p] = 48; p--; if (p < digits) break; }
        else { t[p]++; break; }
      }
      const st = h.run();
      const top = st[0] >>> 0;
      if (top >>> 16 !== 0) continue; // fewer than 16 zero bits, fast path
      const z = leadingZeroBits(st);
      if (z > best) best = z;
      if (z < diff && near.length < 2) near.push({ hash: toHex(st), zeros: z });
      if (z >= diff) {
        let nonce = '';
        for (let k = 0; k < NONCE_LEN; k++) nonce += String.fromCharCode(t[h.nonceAt + k]);
        found.push({ nonce, hash: toHex(st), zeros: z });
      }
    }
    counter += CHUNK;
    self.postMessage({ type: 'progress', hashes: CHUNK, ms: performance.now() - t0, best, found, near });
    setTimeout(tick, 0);
  };
  tick();
}

function writeCounter(t, at, n) {
  const s = String(n).padStart(12, '0').slice(-12);
  for (let i = 0; i < 12; i++) t[at + i] = s.charCodeAt(i);
}
