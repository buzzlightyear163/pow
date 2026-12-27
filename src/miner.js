// Runs the mining threads and reports hash rate and shares.
export class Rig {
  constructor({ onTick, onShare, onNear }) {
    this.onNear = onNear;
    this.workers = [];
    this.onTick = onTick;
    this.onShare = onShare;
    this.job = null;
    this.window = 0;
    this.rate = 0;
    this.total = 0;
    this.best = 0;
    this.timer = null;
  }

  get running() { return this.workers.length > 0; }

  start(job, threads) {
    this.stop();
    this.job = job;
    for (let i = 0; i < threads; i++) {
      const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      w.onmessage = (e) => this.handle(e.data);
      w.postMessage({ type: 'start', ...job, tag: tag() });
      this.workers.push(w);
    }
    let last = performance.now();
    this.timer = setInterval(() => {
      const now = performance.now();
      const inst = (this.window / (now - last)) * 1000;
      this.rate = this.rate ? this.rate * 0.6 + inst * 0.4 : inst;
      this.window = 0; last = now;
      this.onTick?.(this);
    }, 1000);
  }

  // new round: same threads, new blockhash
  update(job) {
    this.job = job;
    for (const w of this.workers) w.postMessage({ type: 'start', ...job, tag: tag() });
  }

  stop() {
    for (const w of this.workers) { w.postMessage({ type: 'stop' }); w.terminate(); }
    this.workers = [];
    clearInterval(this.timer);
    this.rate = 0;
    this.onTick?.(this);
  }

  handle(m) {
    if (m.type !== 'progress') return;
    this.window += m.hashes;
    this.total += m.hashes;
    if (m.best > this.best) this.best = m.best;
    for (const n of m.near || []) this.onNear?.(n);
    for (const s of m.found) this.onShare?.({ ...s, blockhash: this.job.blockhash, address: this.job.address });
  }
}

function tag() {
  return Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
}

export function formatRate(h) {
  if (h >= 1e9) return [(h / 1e9).toFixed(2), 'GH/s'];
  if (h >= 1e6) return [(h / 1e6).toFixed(2), 'MH/s'];
  if (h >= 1e3) return [(h / 1e3).toFixed(1), 'kH/s'];
  return [h.toFixed(0), 'H/s'];
}
