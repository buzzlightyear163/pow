import '@fontsource-variable/geist/index.css';
import '@fontsource-variable/geist-mono/index.css';
import './style.css';
import { SITE, pumpUrl, dexUrl, explorerTx, explorerAddr } from './config.js';
import * as api from './api.js';
import { Rig, formatRate } from './miner.js';
import { startSampler, startTestnet, startRain, startReveal, setHash, SAMPLES_PER_SECOND } from './alive.js';
import { isSolanaAddress, shortAddr } from './lib/share.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n, d = 0) => (n == null ? '–' : Number(n).toLocaleString('en-US', { maximumFractionDigits: d, minimumFractionDigits: d }));
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* storage off */ } },
};

const state = { round: null, found: 0, pointsToday: 0, address: '', stream: [], hold: 100000 };
let rig;

// ---- links and CA ----
function setupLinks() {
  const ca = SITE.ca;
  $('caText').textContent = ca ? shortAddr(ca) : 'set at launch';
  $('caFoot').textContent = ca || 'Added at launch';
  $('buyLink').href = pumpUrl();
  $('pumpLink').href = pumpUrl();
  $('dexLink').href = dexUrl();
  $('xLink').href = SITE.x;
  const copy = async () => {
    if (!ca) return toast('The contract address is added at launch.');
    try { await navigator.clipboard.writeText(ca); toast('CA copied'); } catch { toast(ca); }
  };
  $('caBtn').onclick = copy;
  $('caCopy').onclick = copy;
}

function toast(msg) {
  const t = document.createElement('div');
  t.className = 'toast'; t.textContent = msg;
  document.body.append(t);
  setTimeout(() => t.remove(), 2600);
}

// ---- rig ----
function setupRig() {
  const cores = Math.max(1, Math.min(16, navigator.hardwareConcurrency || 4));
  const def = Math.max(1, Math.floor(cores / 2));
  const saved = Number(store.get('pow.threads')) || def;
  $('threads').innerHTML = Array.from({ length: cores }, (_, i) => i + 1)
    .map((n) => `<option value="${n}"${n === Math.min(saved, cores) ? ' selected' : ''}>${n}</option>`).join('');
  $('threads').onchange = () => {
    store.set('pow.threads', $('threads').value);
    if (rig.running) rig.start(rig.job, Number($('threads').value));
  };

  const addr = $('addr');
  addr.value = store.get('pow.addr') || '';
  addr.oninput = () => { addr.removeAttribute('aria-invalid'); hint(); snapshot(); };

  rig = new Rig({
    onTick: drawRig,
    onNear: (n) => pushStream({ ...n, share: false }),
    onShare: onShare,
  });

  $('rigForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (rig.running) { rig.stop(); setRunning(false); return; }
    const a = addr.value.trim();
    if (!isSolanaAddress(a)) {
      addr.setAttribute('aria-invalid', 'true');
      hint('That is not a Solana address. Paste the address of the wallet you want to be paid in.');
      addr.focus();
      return;
    }
    if (!state.round) { hint('Waiting for a testnet blockhash. Try again in a second.'); return; }
    state.address = a;
    store.set('pow.addr', a);
    rig.start({ blockhash: state.round.blockhash, address: a, difficulty: state.round.difficulty }, Number($('threads').value));
    setRunning(true);
  });
  renderStream();
}

function hint(msg) {
  $('addrHint').textContent = msg || `No wallet connect, no signing. Hold ${fmt(state.hold)} $POW in this wallet to get paid.`;
}

const WARM = `Warm-up: about ${SAMPLES_PER_SECOND} real sample hashes a second, so you can see the work. They earn no points. Start mining for millions a second.`;
function setRunning(on) {
  $('rig').classList.toggle('on', on);
  $('go').classList.toggle('on', on);
  $('go').textContent = on ? 'Stop mining' : 'Start mining';
  $('rigState').textContent = on ? `Mining for ${shortAddr(state.address)}` : 'Rig warm, ready to mine';
  $('ledText').textContent = on ? 'Every light is a hash with 16 or more leading zero bits. The bright ones are shares.' : 'Every light is a sample hash. Start mining to fill the board.';
  $('rigNote').textContent = on ? '' : WARM;
  state.stream = [];
  renderStream();
}

// the light board: one light per near miss, a bright one per share
const LEDS = 96;
function setupLeds() {
  $('ledGrid').innerHTML = '<i></i>'.repeat(LEDS);
}
function lightLed(share) {
  const all = $('ledGrid').children;
  const el = all[Math.floor(Math.random() * all.length)];
  if (!el) return;
  el.className = share ? 's' : 'n';
  setTimeout(() => { el.className = ''; }, share ? 2600 : 700);
}

function drawRig(r) {
  // fans spin faster with the hash rate (slowest 3s a turn, fastest 0.25s)
  const spin = r.rate > 0 ? Math.max(0.25, 3 - Math.log10(r.rate) / 2.5) : 3;
  document.documentElement.style.setProperty('--spin', `${spin.toFixed(2)}s`);
  const [v, unit] = formatRate(r.rate || (r.running ? 0 : SAMPLES_PER_SECOND));
  $('rate').textContent = v;
  $('rateUnit').textContent = unit;
  $('sTotal').textContent = compact(r.total);
  $('sBest').textContent = `${r.best} zero bits`;
}

function compact(n) {
  if (n >= 1e12) return (n / 1e12).toFixed(2) + 'T';
  if (n >= 1e9) return (n / 1e9).toFixed(2) + 'B';
  if (n >= 1e6) return (n / 1e6).toFixed(1) + 'M';
  if (n >= 1e3) return (n / 1e3).toFixed(1) + 'k';
  return String(n);
}

async function onShare(s) {
  state.found++;
  $('sFound').textContent = state.found;
  pushStream({ hash: s.hash, zeros: s.zeros, share: true });
  try {
    const r = await api.submit({ address: s.address, blockhash: s.blockhash, nonce: s.nonce });
    if (r.pointsToday != null) $('sPoints').textContent = fmt(r.pointsToday);
    if (r.ok) {
      $('rigNote').textContent = `Share counted, +${r.points} point${r.points > 1 ? 's' : ''}.`;
      soonState();
    } else {
      $('rigNote').textContent = r.error || 'The server did not take that share.';
      if (r.stale) loadState();
      if (r.capped) { rig.stop(); setRunning(false); }
    }
  } catch {
    $('rigNote').textContent = 'Could not reach the server. Shares will count again once it answers.';
  }
}

function pushStream(item) {
  lightLed(item.share);
  state.stream.unshift(item);
  state.stream.length = Math.min(state.stream.length, 9);
  renderStream();
}

let streamQueued = false;
function renderStream() {
  if (streamQueued) return;
  streamQueued = true;
  requestAnimationFrame(() => {
    streamQueued = false;
    const el = $('stream');
    if (!state.stream.length) {
      el.innerHTML = `<li class="idle">${rig?.running ? 'Hashing. Near misses with 16 or more zero bits show up here.' : 'Press Start mining. Hashes with 16 or more leading zero bits show up here, and shares light up.'}</li>`;
      return;
    }
    el.innerHTML = state.stream.map((s) => {
      const nib = Math.floor(s.zeros / 4);
      return `<li class="${s.share ? 'share' : ''}"><span class="h"><span class="z">${s.hash.slice(0, nib)}</span>${s.hash.slice(nib, 40)}</span><span class="n">${s.share ? 'share · ' : ''}${s.zeros} bits</span></li>`;
    }).join('');
  });
}

// ---- everything from the server ----
let soon = null;
function soonState() {
  if (soon) return;
  soon = setTimeout(() => { soon = null; loadState(); }, 4000);
}

let loading = false;
async function loadState() {
  if (loading) return;
  loading = true;
  try {
    const s = await api.state();
    state.hold = s.hold;
    if (s.mint && s.mint !== SITE.ca) { SITE.ca = s.mint; setupLinks(); }
    $('holdText').textContent = fmt(s.hold);
    $('capText').textContent = fmt(s.cap);
    drawRound(s.round);
    drawBoard(s.board, s.mint);
    drawPot(s.pot, s.board, s.last);
    drawSeals(s);
  } catch {
    if (!state.round) $('roundHash').textContent = 'The server is not answering. Retrying.';
  } finally { loading = false; }
}

function drawRound(r) {
  // a round that never changed means testnet is not answering
  if (!r || r.age > 230) { state.round = null; $('roundHash').textContent = 'Solana testnet is not answering. Retrying.'; $('roundLeft').textContent = ''; return; }
  const changed = !state.round || state.round.blockhash !== r.blockhash;
  state.round = { ...r, endsAt: Date.now() + (60 - r.age) * 1000 };
  $('roundNo').textContent = fmt(r.round);
  setHash($('roundHash'), r.blockhash);
  $('tDiff').textContent = `${r.difficulty} zero bits`;
  if (changed && rig?.running) rig.update({ blockhash: r.blockhash, address: state.address, difficulty: r.difficulty });
}

let nextTry = 0;
function tickRound() {
  if (state.round) {
    const left = Math.round((state.round.endsAt - Date.now()) / 1000);
    $('roundBar').style.width = `${Math.max(0, Math.min(100, ((60 - left) / 60) * 100))}%`;
    $('roundLeft').textContent = left > 0 ? `new blockhash in ${left}s` : 'new blockhash soon';
    if (left > 0) return;
  }
  if (Date.now() < nextTry) return;
  nextTry = Date.now() + 4000;
  loadState();
}

function drawBoard(b, mint) {
  $('tMiners').textContent = fmt(b.miners);
  const max = b.top[0]?.points || 1;
  $('boardBody').innerHTML = b.top.length
    ? b.top.map((r, i) => `<tr class="${r.address === state.address ? 'me' : ''}">
        <td class="rank">${i + 1}</td>
        <td><a href="${esc(explorerAddr(r.address))}"><code>${esc(shortAddr(r.address))}</code></a></td>
        <td>${fmt(r.points)}</td>
        <td>${mint && !r.paid ? '<span class="unpaid">Not holding enough $POW</span>' : `<span class="bar"><i style="width:${Math.max(4, (r.points / max) * 90)}px"></i>${fmt((r.points / (b.payable || 1)) * 100, 1)}%</span>`}</td>
      </tr>`).join('')
    : [100, 74, 52, 34, 20].map((w, i) => `<tr class="open"><td class="rank">${i + 1}</td><td>${i ? 'Open spot' : '<a class="take" href="#mine">Take first place</a>'}</td><td>0</td><td><span class="bar"><i style="width:${w}px"></i></span></td></tr>`).join('');
}

function drawPot(p, b, last) {
  const none = p.feesSol == null;
  $('potSol').textContent = fmt(p.feesSol || 0, 3);
  $('potLabel').textContent = none ? 'SOL in the pot. It starts filling with the first trade.' : 'SOL in creator fees today';
  $('tPot').textContent = `${fmt(p.feesSol || 0, 2)} SOL`;
  $('splitMiners').style.width = `${p.minerShare}%`;
  $('splitPct').textContent = `${p.minerShare}%`;
  $('keepPct').textContent = `${100 - p.minerShare}%`;
  $('potMiners').textContent = `${fmt(p.toMiners || 0, 3)} SOL`;
  $('potPoints').textContent = fmt(b.points);
  $('potPer').textContent = p.perPoint == null ? (b.points ? 'Set when the pot fills' : 'Set by the first points') : `${fmt(p.perPoint, 6)} SOL`;
  $('potWallet').hidden = !p.vault;
  if (p.vault) $('potWallet').href = explorerAddr(p.vault);
  const btn = $('lastList');
  btn.hidden = !(last && last.miners);
  if (last) {
    btn.textContent = `Download the payout list for ${last.day}: ${fmt(last.toMiners, 3)} SOL to ${fmt(last.miners)} miner${last.miners === 1 ? '' : 's'}`;
    btn.onclick = () => downloadList(last.day);
  }
}

async function downloadList(day) {
  try {
    const rows = await api.payouts(day);
    const csv = ['address,points,sol', ...rows.map((r) => `${r.address},${r.points},${Number(r.sol).toFixed(9)}`)].join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv + '\n'], { type: 'text/csv' }));
    a.download = `pow-payouts-${day}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch { toast('The list could not load. Try again.'); }
}

function drawSeals(s) {
  $('seals').innerHTML = s.seals.length
    ? s.seals.map((x) => `<li>
        <span class="count">${fmt(x.count)}<small>share${x.count === 1 ? '' : 's'}</small></span>
        <code>${esc(x.sig)}</code>
        <a href="${esc(explorerTx(x.sig))}">Open on explorer</a>
      </li>`).join('')
    : `<li><span class="count">15<small>shares</small></span><code>4xuBmmwL6wMRcepJ7AEaFjQxWaEnAcQZjmAcVdhC9yffsErec6yuZw8DwXtYqMNPRkQnwpZG94d9n321zdik6iH7</code><a href="${explorerTx('4xuBmmwL6wMRcepJ7AEaFjQxWaEnAcQZjmAcVdhC9yffsErec6yuZw8DwXtYqMNPRkQnwpZG94d9n321zdik6iH7')}">Open our test seal</a></li><li class="empty">${s.keeperOn ? 'No batch sealed yet. The first one goes out within a minute of the first share.' : 'The keeper is not switched on yet, so shares are counted but not sealed.'}</li>`;
}

// keep the typed address across a page reload in the Claude preview
function snapshot() { window.claude?.hot?.snapshot?.(() => ({ addr: $('addr').value })); }

async function boot(data) {
  setupLinks();
  setupLeds();
  startRain($('rain'), () => rig?.running);
  startReveal();
  setupRig();
  if (data?.addr) $('addr').value = data.addr;
  $('rigNote').textContent = WARM;
  drawRig(rig);
  startTestnet();
  startSampler({ blockhash: () => state.round?.blockhash, active: () => !rig.running, onHash: (x) => {
    state.stream.unshift({ ...x, share: false });
    state.stream.length = Math.min(state.stream.length, 9);
    renderStream();
    lightLed(x.zeros >= 5);
  } });
  await loadState();
  setInterval(tickRound, 1000);
  setInterval(() => { if (!document.hidden) loadState(); }, 20000);
}

if (window.claude?.hot?.ready) window.claude.hot.ready(boot); else boot(window.claude?.hot?.data ?? {});
