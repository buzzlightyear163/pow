// What keeps the page moving when nobody has pressed Start: real sample hashes, live testnet numbers
// and a hash rain behind the hero. Nothing here earns points or uses more than a sliver of CPU.
import { makeHasher, leadingZeroBits, toHex } from './lib/sha256.js';
import { sharePrefix, NONCE_LEN } from './lib/share.js';

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const $ = (id) => document.getElementById(id);
const fmt = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });

// ---- about 10 real hashes a second against the live blockhash, until the rig starts ----
export const SAMPLES_PER_SECOND = 10;
export function startSampler({ blockhash, active, onHash }) {
  let h = null, current = '', n = Math.floor(Math.random() * 1e11);
  setInterval(() => {
    const bh = blockhash();
    if (!bh || document.hidden || !active()) return;
    if (bh !== current) { current = bh; h = makeHasher(sharePrefix(bh, 'warmup'), NONCE_LEN); }
    const nonce = 'feed' + String(n++).padStart(12, '0');
    for (let i = 0; i < NONCE_LEN; i++) h.tail[h.nonceAt + i] = nonce.charCodeAt(i);
    const st = h.run();
    onHash({ hash: toHex(st), zeros: leadingZeroBits(st) });
  }, 1000 / SAMPLES_PER_SECOND);
}

// ---- live numbers straight from Solana testnet ----
async function rpc(method, params = []) {
  const r = await fetch('https://api.testnet.solana.com', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(6000) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
export function startTestnet() {
  let slot = 0, at = 0, perSec = 0, shown = 0;
  const readSlot = async () => { if (document.hidden) return; try { slot = await rpc('getSlot', [{ commitment: 'processed' }]); at = performance.now(); } catch { /* next try */ } };
  const readHour = async () => {
    if (document.hidden) return;
    try {
      const s = (await rpc('getRecentPerformanceSamples', [60])).reverse();
      if (!s.length) return;
      const last = s[s.length - 1], max = Math.max(...s.map((x) => x.numTransactions), 1);
      perSec = last.numSlots / last.samplePeriodSecs;
      $('tTx').textContent = fmt(last.numTransactions);
      $('hourBars').innerHTML = s.map((x) => `<i style="height:${Math.max(6, (x.numTransactions / max) * 100).toFixed(1)}%" title="${fmt(x.numTransactions)} transactions"></i>`).join('');
      $('hour').hidden = false;
    } catch { /* next try */ }
  };
  readSlot(); readHour();
  setInterval(readSlot, 5000); setInterval(readHour, 60000);
  // between readings the number moves on at the speed testnet itself reports
  setInterval(() => {
    if (!slot || document.hidden) return;
    const guess = Math.floor(slot + Math.min(8, (performance.now() - at) / 1000) * perSec);
    if (guess > shown || shown - guess > 200) { shown = guess; $('tSlot').textContent = fmt(shown); }
  }, 200);
}

// ---- hash rain ----
export function startRain(canvas, hot) {
  const c = canvas.getContext('2d'), HEX = '0123456789abcdef', SIZE = 15;
  let cols = [], w = 0, h = 0;
  const fit = () => {
    const r = canvas.getBoundingClientRect(), d = Math.min(1.5, devicePixelRatio || 1);
    w = r.width; h = r.height; canvas.width = w * d; canvas.height = h * d; c.setTransform(d, 0, 0, d, 0, 0);
    cols = Array.from({ length: Math.ceil(w / 26) }, (_, i) => ({ x: i * 26 + 6, y: Math.random() * h, v: 0.6 + Math.random() * 1.3, len: 6 + Math.floor(Math.random() * 12), violet: Math.random() < 0.35 }));
    draw(0);
  };
  const draw = (step) => {
    c.clearRect(0, 0, w, h);
    c.font = `${SIZE - 2}px 'Geist Mono Variable', monospace`;
    for (const k of cols) {
      k.y += k.v * step;
      if (k.y - k.len * SIZE > h) { k.y = -Math.random() * 120; k.v = 0.6 + Math.random() * 1.3; }
      const row = Math.floor(k.y / SIZE);
      for (let i = 0; i < k.len; i++) {
        const r = row - i;
        c.fillStyle = `rgba(${k.violet ? '160,147,255' : '142,242,255'},${(i === 0 ? 0.55 : 0.24 * (1 - i / k.len)).toFixed(3)})`;
        c.fillText(i === 0 ? HEX[Math.floor(Math.random() * 16)] : HEX[(r * 7 + k.x * 13 & 0xffff) % 16], k.x, r * SIZE);
      }
    }
  };
  new ResizeObserver(fit).observe(canvas);
  let seen = true, last = 0;
  new IntersectionObserver(([e]) => { seen = e.isIntersecting; }).observe(canvas);
  const loop = (t) => {
    if (seen && !document.hidden && t - last > 45) { draw(hot() ? 5 : 2.2); last = t; }
    requestAnimationFrame(loop);
  };
  if (!calm.matches) requestAnimationFrame(loop);
}

// ---- a new blockhash settles in letter by letter ----
let settle = null;
export function setHash(el, text) {
  if (el.dataset.v === text) return;
  el.dataset.v = text;
  clearInterval(settle);
  if (calm.matches) { el.textContent = text; return; }
  const B = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let n = 0;
  settle = setInterval(() => {
    n += 2;
    el.textContent = text.slice(0, n) + Array.from({ length: Math.max(0, text.length - n) }, () => B[Math.floor(Math.random() * B.length)]).join('');
    if (n >= text.length) clearInterval(settle);
  }, 28);
}

export function startReveal() {
  if (calm.matches) return;
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { rootMargin: '0px 0px -8% 0px' });
  document.querySelectorAll('.sec .wrap').forEach((el) => { el.classList.add('rise'); io.observe(el); });
}
