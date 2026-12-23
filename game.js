(function () {
'use strict';
const S = IsoSim, Sh = IsoShip, N = S.N, W = 64, H = 32, KT = S.KT, SC = 20;
const $ = (id) => document.getElementById(id);
const cvBg = $('cvBg'), cvPart = $('cvPart'), cvTop = $('cvTop');
for (const c of [cvBg, cvPart, cvTop]) { c.width = W * SC; c.height = H * SC; }
const bg = cvBg.getContext('2d'), pc = cvPart.getContext('2d'), tc = cvTop.getContext('2d');
const PRESS = (psi) => 1012 + 0.13 * psi;
const NMEM = 10, LEADS = 20;

// ------------------------------------------------------------ state
let G = null;            // current game
let worker = null, fcId = 0;
let sound = true, audio = null;
const save = (() => { try { return JSON.parse(localStorage.getItem('isobar') || '{}'); } catch (e) { return {}; } })();
function persist() { try { localStorage.setItem('isobar', JSON.stringify(save)); } catch (e) {} }

function newWorker() { if (worker) worker.terminate(); worker = new Worker('worker.js'); }
function pad2(n) { return (n < 10 ? '0' : '') + n; }
function clock(h) { return 'Day ' + (Math.floor(h / 24) + 1) + ' · ' + pad2(h % 24) + ':00'; }

// ------------------------------------------------------------ game setup
function startLevel(L, seedOverride, freeSail) {
  closeDlg();
  const lv = Sh.buildLevel(L, seedOverride);
  newWorker();
  G = { L, lv, free: !!freeSail, t: 0, ships: lv.ships, fc: null, ens: {}, lead: 0, layer: 'gale', member: 0, sel: 0,
        truth: null, risk: {}, anim: null, over: false, auto: false, cursor: null, ready: false, hist: [] };
  G.ships.forEach(s => { s.log = []; });
  $('lead').value = 0; $('layer').value = 'gale'; $('member').style.display = 'none';
  setStatus('Brewing the weather…');
  $('bsail').disabled = true;
  worker.onmessage = onWorker;
  worker.postMessage({ cmd: 'init', seed: lv.seed, days: lv.days + 1, events: lv.events });
  buildShipCards();
  seedParticles();
  render();
}
function onWorker(e) {
  const m = e.data;
  if (m.cmd === 'truth') {
    G.truth = { u: m.u, v: m.v, psi: m.psi, nf: m.nf, N, dtH: 3, t0H: 0 };
    requestForecast();
  } else if (m.cmd === 'forecast') {
    if (m.id !== fcId) return;
    G.fc = { T: m.T, nf: m.nf, members: m.members }; G.ens = {};
    G.ready = true; $('bsail').disabled = G.over;
    const sel = $('member'); if (!sel.options.length) for (let i = 0; i < NMEM; i++) sel.add(new Option('Future #' + (i + 1), i));
    G.risk = {}; computeRisk(); setStatus(statusText()); updateChart(); buildShipCards(); render();
    if (G.auto && !G.over) setTimeout(() => { if (G.auto && !G.anim) sail(); }, 900);
  }
}
function requestForecast() {
  G.ready = false; $('bsail').disabled = true; setStatus('Running ' + NMEM + ' forecasts…');
  fcId++;
  const L = Math.min(120, (G.lv.days + 1) * 24 - G.t); 
  worker.postMessage({ cmd: 'forecast', id: fcId, T: G.t, L: Math.max(12, L >= 120 ? 120 : Math.floor(L / 6) * 6), n: NMEM, amp: 0.3 });
}
function statusText() { return G.over ? 'Voyage complete.' : 'Plan your routes, then sail. Forecast: ' + NMEM + ' possible futures.'; }
function setStatus(t) { $('status').textContent = t; }

// ------------------------------------------------------------ ensemble products
function nfF() { return G.fc ? G.fc.nf : 1; }
function ens(k) {
  if (G.ens[k]) return G.ens[k];
  const mem = G.fc.members, n = mem.length, u = new Float32Array(N), v = new Float32Array(N), psi = new Float32Array(N), pg = new Float32Array(N), ps = new Float32Array(N), sp = new Float32Array(N), o = k * N;
  for (const m of mem) for (let i = 0; i < N; i++) {
    u[i] += m.u[o + i] / n; v[i] += m.v[o + i] / n; psi[i] += m.psi[o + i] / n;
    const w = Math.hypot(m.u[o + i], m.v[o + i]) / KT; sp[i] += w / n; if (w >= 34) pg[i] += 1 / n; if (w >= 48) ps[i] += 1 / n;
  }
  return G.ens[k] = { u, v, psi, pg, ps, sp };
}
// the field set currently displayed: {u,v,psi,heat(Float32 N) , heatKind}
function displayFields() {
  if (G.anim) return animFields();
  if (!G.fc) return null;
  const k = G.lead;
  if (G.layer === 'm') {
    const m = G.fc.members[G.member], o = k * N;
    const u = m.u.subarray(o, o + N), v = m.v.subarray(o, o + N), psi = m.psi.subarray(o, o + N);
    return { u, v, psi, kind: 'wind', heat: spd(u, v) };
  }
  if (k === 0) {
    const f = G.t / 3, o = f * N, tr = G.truth;
    const u = tr.u.subarray(o, o + N), v = tr.v.subarray(o, o + N), psi = tr.psi.subarray(o, o + N);
    const sp = spd(u, v);
    if (G.layer === 'gale') return { u, v, psi, kind: 'p', heat: sp.map(w => w >= 34 ? 1 : 0) };
    if (G.layer === 'storm') return { u, v, psi, kind: 'p', heat: sp.map(w => w >= 48 ? 1 : 0) };
    return { u, v, psi, kind: G.layer === 'wind' ? 'wind' : 'none', heat: sp };
  }
  const e = ens(k);
  if (G.layer === 'gale') return { u: e.u, v: e.v, psi: e.psi, kind: 'p', heat: e.pg };
  if (G.layer === 'storm') return { u: e.u, v: e.v, psi: e.psi, kind: 'p', heat: e.ps };
  return { u: e.u, v: e.v, psi: e.psi, kind: G.layer === 'wind' ? 'wind' : 'none', heat: e.sp };
}
function spd(u, v) { const o = new Float32Array(N); for (let i = 0; i < N; i++) o[i] = Math.hypot(u[i], v[i]) / KT; return o; }
function animFields() {
  const tr = G.truth, f = Math.min(tr.nf - 2, Math.max(0, G.anim.t / 3)), f0 = Math.floor(f), a = f - f0;
  const u = new Float32Array(N), v = new Float32Array(N), psi = new Float32Array(N), o0 = f0 * N, o1 = o0 + N;
  for (let i = 0; i < N; i++) { u[i] = tr.u[o0 + i] * (1 - a) + tr.u[o1 + i] * a; v[i] = tr.v[o0 + i] * (1 - a) + tr.v[o1 + i] * a; psi[i] = tr.psi[o0 + i] * (1 - a) + tr.psi[o1 + i] * a; }
  const sp = spd(u, v);
  return { u, v, psi, kind: 'wind', heat: sp };
}

// ------------------------------------------------------------ rendering: background
let dispF = null, bgDirty = true, heatCv = document.createElement('canvas');
heatCv.width = W; heatCv.height = H;
function heatColor(kind, x) {
  if (kind === 'p') { if (x < 0.04) return [255, 235, 130, 0]; const s = [[0.04, 255, 235, 130, .12], [0.25, 255, 190, 70, .34], [0.55, 245, 110, 55, .5], [1, 205, 35, 125, .66]]; return ramp(s, x); }
  if (kind === 'wind') { const s = [[0, 40, 120, 150, .0], [14, 40, 120, 150, .16], [26, 90, 190, 160, .26], [34, 235, 205, 90, .42], [48, 240, 105, 50, .55], [62, 205, 40, 140, .68]]; return ramp(s, x); }
  return [0, 0, 0, 0];
}
function ramp(s, x) { if (x <= s[0][0]) return s[0].slice(1); for (let i = 1; i < s.length; i++) if (x <= s[i][0]) { const a = (x - s[i - 1][0]) / (s[i][0] - s[i - 1][0]); return [0, 1, 2, 3].map(j => s[i - 1][j + 1] * (1 - a) + s[i][j + 1] * a); } return s[s.length - 1].slice(1); }
function drawBg() {
  const F = dispF; bg.clearRect(0, 0, W * SC, H * SC);
  // ocean
  const g = bg.createLinearGradient(0, 0, 0, H * SC); g.addColorStop(0, '#103a55'); g.addColorStop(1, '#0a2a40');
  bg.fillStyle = g; bg.fillRect(0, 0, W * SC, H * SC);
  // faint grid
  bg.strokeStyle = 'rgba(160,210,230,.06)'; bg.lineWidth = 1; bg.beginPath();
  for (let x = 0; x <= W; x += 8) { bg.moveTo(x * SC, 0); bg.lineTo(x * SC, H * SC); }
  for (let y = 0; y <= H; y += 8) { bg.moveTo(0, y * SC); bg.lineTo(W * SC, y * SC); }
  bg.stroke();
  if (!F) { drawIslands(bg); return; }
  if (F.kind !== 'none') {
    const hctx = heatCv.getContext('2d'), im = hctx.createImageData(W, H);
    for (let i = 0; i < N; i++) { const c = heatColor(F.kind, F.heat[i]); im.data[i * 4] = c[0]; im.data[i * 4 + 1] = c[1]; im.data[i * 4 + 2] = c[2]; im.data[i * 4 + 3] = c[3] * 255; }
    hctx.putImageData(im, 0, 0);
    bg.imageSmoothingEnabled = true; bg.imageSmoothingQuality = 'high';
    // draw with half-cell offset (samples at cell centres) and wrap-around smoothing
    bg.drawImage(heatCv, 0, 0, W, H, -0.5 * SC, -0.5 * SC, W * SC + SC, H * SC + SC);
  }
  drawIsobars(F.psi);
  drawIslands(bg);
}
function samplePsi(psi, x, y) { // bilinear periodic
  x = ((x % W) + W) % W; y = ((y % H) + H) % H; const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0, x1 = (x0 + 1) % W, y1 = (y0 + 1) % H;
  return (psi[y0 * W + x0] * (1 - fx) + psi[y0 * W + x1] * fx) * (1 - fy) + (psi[y1 * W + x0] * (1 - fx) + psi[y1 * W + x1] * fx) * fy;
}
function drawIsobars(psi) {
  const U = 4, gw = W * U, gh = H * U, grid = new Float32Array((gw + 1) * (gh + 1));
  let mn = 1e9, mx = -1e9;
  // smooth upsample using cubic (Catmull-Rom) in each axis for rounder isobars
  const cr = (p0, p1, p2, p3, t) => p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
  const at = (x, y) => psi[((y % H + H) % H) * W + ((x % W + W) % W)];
  for (let j = 0; j <= gh; j++) {
    const y = j / U, y1 = Math.floor(y), ty = y - y1;
    for (let i = 0; i <= gw; i++) {
      const x = i / U, x1 = Math.floor(x), tx = x - x1;
      const r = [];
      for (let dy = -1; dy <= 2; dy++) r.push(cr(at(x1 - 1, y1 + dy), at(x1, y1 + dy), at(x1 + 1, y1 + dy), at(x1 + 2, y1 + dy), tx));
      const p = PRESS(cr(r[0], r[1], r[2], r[3], ty)); grid[j * (gw + 1) + i] = p; if (p < mn) mn = p; if (p > mx) mx = p;
    }
  }
  const cs = SC / U;
  for (let lev = Math.ceil(mn / 4) * 4; lev <= mx; lev += 4) {
    const major = lev % 20 === 0;
    bg.strokeStyle = major ? 'rgba(235,245,250,.78)' : 'rgba(215,235,245,.38)'; bg.lineWidth = major ? 1.6 : 1; bg.beginPath();
    for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
      const a = grid[j * (gw + 1) + i], b = grid[j * (gw + 1) + i + 1], c = grid[(j + 1) * (gw + 1) + i + 1], d = grid[(j + 1) * (gw + 1) + i];
      const code = (a > lev ? 1 : 0) | (b > lev ? 2 : 0) | (c > lev ? 4 : 0) | (d > lev ? 8 : 0);
      if (code === 0 || code === 15) continue;
      const X = i * cs, Y = j * cs;
      const top = () => [X + cs * (lev - a) / (b - a), Y], right = () => [X + cs, Y + cs * (lev - b) / (c - b)], bot = () => [X + cs * (lev - d) / (c - d), Y + cs], left = () => [X, Y + cs * (lev - a) / (d - a)];
      let segs;
      switch (code) { case 1: case 14: segs = [[left, top]]; break; case 2: case 13: segs = [[top, right]]; break; case 3: case 12: segs = [[left, right]]; break; case 4: case 11: segs = [[right, bot]]; break; case 6: case 9: segs = [[top, bot]]; break; case 7: case 8: segs = [[left, bot]]; break; case 5: segs = [[left, top], [right, bot]]; break; case 10: segs = [[top, right], [left, bot]]; break; }
      for (const [p, q] of segs) { const A = p(), B = q(); bg.moveTo(A[0], A[1]); bg.lineTo(B[0], B[1]); }
    }
    bg.stroke();
  }
  // H / L markers
  const marks = [];
  for (let y = 1; y < H - 1; y++) for (let x = 0; x < W; x++) {
    const p = psi[y * W + x]; let lo = true, hi = true;
    for (let dy = -3; dy <= 3 && (lo || hi); dy++) for (let dx = -3; dx <= 3; dx++) { if (!dx && !dy) continue; const yy = y + dy; if (yy < 0 || yy >= H) continue; const q = psi[yy * W + (x + dx + W) % W]; if (q <= p) lo = false; if (q >= p) hi = false; }
    const pr = PRESS(p);
    if (lo && pr < 1000) marks.push({ x, y, t: 'H', p: pr }); else if (hi && pr > 1022) marks.push({ x, y, t: 'L', p: pr });
  }
  bg.font = 'bold 22px Georgia'; bg.textAlign = 'center'; bg.textBaseline = 'middle';
  for (const m of marks) {
    const lowp = m.t === 'H'; // psi local MIN => low pressure => 'L'
    const T = lowp ? 'L' : 'H';
    bg.fillStyle = lowp ? 'rgba(255,120,110,.95)' : 'rgba(120,190,255,.95)';
    bg.strokeStyle = 'rgba(0,0,0,.5)'; bg.lineWidth = 3;
    const px = (m.x + .5) * SC, py = (m.y + .5) * SC; bg.strokeText(T, px, py - 5); bg.fillText(T, px, py - 5);
    bg.font = '11px Georgia'; const s = String(Math.round(m.p)); bg.strokeText(s, px, py + 11); bg.fillText(s, px, py + 11); bg.font = 'bold 22px Georgia';
  }
}
function drawIslands(ctx) {
  for (const i of G.lv.islands) {
    const x = i.x * SC, y = i.y * SC, r = i.r * SC;
    ctx.beginPath(); ctx.arc(x, y, r + 5, 0, 7); ctx.fillStyle = 'rgba(180,230,235,.14)'; ctx.fill();
    ctx.beginPath(); const rnd = S.rng(Math.floor(i.x * 100 + i.y)); 
    for (let a = 0; a <= 24; a++) { const th = a / 24 * Math.PI * 2, rr = r * (0.88 + 0.2 * rnd()); const px = x + Math.cos(th) * rr, py = y + Math.sin(th) * rr; a ? ctx.lineTo(px, py) : ctx.moveTo(px, py); }
    ctx.closePath(); ctx.fillStyle = '#6c8a52'; ctx.fill(); ctx.strokeStyle = '#d9d2a0'; ctx.lineWidth = 2; ctx.stroke();
    ctx.beginPath(); ctx.arc(x - r * .1, y - r * .1, r * .45, 0, 7); ctx.fillStyle = 'rgba(40,70,35,.5)'; ctx.fill();
    if (i.port) {
      ctx.fillStyle = '#f3e3b0'; ctx.fillRect(x - 4, y - 4, 8, 8); ctx.strokeStyle = '#2b2b1c'; ctx.lineWidth = 1; ctx.strokeRect(x - 4, y - 4, 8, 8);
      ctx.font = '13px Georgia'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.7)';
      ctx.strokeText(i.name, x, y + r + 16); ctx.fillStyle = '#f6ecc8'; ctx.fillText(i.name, x, y + r + 16);
    }
  }
}

// ------------------------------------------------------------ particles
const NP = 2400; let px = new Float32Array(NP), py = new Float32Array(NP), pa = new Float32Array(NP);
function seedParticles() { for (let i = 0; i < NP; i++) { px[i] = Math.random() * W; py[i] = Math.random() * H; pa[i] = Math.random() * 90; } pc.clearRect(0, 0, W * SC, H * SC); }
function stepParticles(dt) {
  const F = dispF; if (!F) return;
  pc.globalCompositeOperation = 'destination-out'; pc.fillStyle = 'rgba(0,0,0,' + Math.min(0.5, 0.075 * dt * 60) + ')'; pc.fillRect(0, 0, W * SC, H * SC);
  pc.globalCompositeOperation = 'source-over'; pc.lineWidth = 1.1;
  const k = 0.0042 * dt * 60;
  for (let i = 0; i < NP; i++) {
    const x = px[i], y = py[i];
    // nearest-cell lookup (cheap)
    const xi = ((Math.round(x) % W) + W) % W, yi = ((Math.round(y) % H) + H) % H, o = yi * W + xi;
    const u = F.u[o], v = F.v[o], sp = Math.hypot(u, v) / KT;
    const nx = x + u * k, ny = y + v * k;
    const a = Math.min(1, sp / 40);
    pc.strokeStyle = 'rgba(' + (210 + 40 * a | 0) + ',' + (235 - 60 * a | 0) + ',' + (245 - 120 * a | 0) + ',' + (0.12 + 0.4 * Math.min(1, sp / 30)) + ')';
    if (Math.abs(nx - x) < 8) { pc.beginPath(); pc.moveTo(x * SC, y * SC); pc.lineTo(nx * SC, ny * SC); pc.stroke(); }
    px[i] = nx; py[i] = ny; pa[i] -= dt * 60;
    if (pa[i] <= 0 || ny < 0 || ny >= H || nx < 0 || nx >= W) { px[i] = Math.random() * W; py[i] = Math.random() * H; pa[i] = 40 + Math.random() * 70; }
  }
}

// ------------------------------------------------------------ ships & risk
function isEditable(s) { return !s.done && !s.sunk && !G.over && !G.anim; }
function shipSrcTruth() { return G.truth; }
function memberSrc(m) { return { u: m.u, v: m.v, N, dtH: 6, t0H: G.fc.T, nf: G.fc.nf }; }
function horizonEnd() { return G.fc.T + (G.fc.nf - 1) * 6; }
function estScore(sh, tEnd) {
  if (sh.sunk) return 0;
  if (sh.done) return Sh.scoreShip(sh);
  const rem = Sh.routeLen(sh, sh.route, sh.wp), sp = Sh.TYPES[sh.type].base * (sh.type === 'clipper' ? 0.7 : 0.85) * Sh.UH;
  const c = Sh.cloneShip(sh); c.done = true; c.arrT = tEnd + rem / sp; return Sh.scoreShip(c);
}
function computeRisk(only) {
  if (!G.fc) return;
  const tEnd = horizonEnd();
  for (const s of G.ships) {
    if (only && s !== only) continue;
    if (s.done || s.sunk) { G.risk[s.id] = null; continue; }
    const res = [], paths = [];
    for (const m of G.fc.members) {
      const r = Sh.simShip(s, G.t, tEnd, memberSrc(m), s === G.ships[G.sel]);
      res.push(r.ship); if (r.path) paths.push(r.path);
    }
    const n = res.length, arr = res.filter(r => r.done).map(r => r.arrT).sort((a, b) => a - b);
    G.risk[s.id] = {
      pArr: arr.length / n, med: arr.length ? arr[arr.length >> 1] : null, lo: arr[0], hi: arr[arr.length - 1],
      pSunk: res.filter(r => r.sunk).length / n, dmg: res.reduce((a, r) => a + r.dmg, 0) / n,
      pHurt: res.filter(r => r.dmg >= 40 && !r.sunk).length / n, score: res.reduce((a, r) => a + estScore(r, tEnd), 0) / n,
      paths: paths.length ? paths : (G.risk[s.id] && G.risk[s.id].paths) || null, finals: res.map(r => ({ x: r.x, y: r.y, done: r.done, sunk: r.sunk, dmg: r.dmg }))
    };
  }
}
function routeValid(s) {
  const pts = [{ x: s.x, y: s.y }].concat(s.route.slice(s.wp));
  for (let i = 1; i < pts.length; i++) {
    const hit = Sh.segHitsLand(s.islands, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y, 0.15);
    if (hit) return false;
  }
  return true;
}
function allValid() { return G.ships.every(s => s.done || s.sunk || routeValid(s)); }

// suggest: search detours and holds against the ensemble
function suggest(s) {
  const tEnd = horizonEnd(), dest = s.route[s.route.length - 1], base = [{ x: s.x, y: s.y }];
  const cands = [];
  const direct = Sh.autoRoute(s.islands.filter(i => !(i.port && (i.name === s.to || i.name === s.from))), { x: s.x, y: s.y }, dest);
  cands.push(direct);
  const dx = dest.x - s.x, dy = dest.y - s.y, d = Math.hypot(dx, dy) || 1, nx = -dy / d, ny = dx / d;
  for (const f of [0.25, 0.4, 0.55, 0.7]) for (const off of [-12, -8, -5, 5, 8, 12]) {
    const wx = s.x + dx * f + nx * off, wy = s.y + dy * f + ny * off;
    if (wx < 1 || wx > W - 1 || wy < 1 || wy > H - 1) continue;
    const r = [{ x: wx, y: wy }, dest]; cands.push(r);
  }
  const holds = [0, 12, 24, 36, 48];
  let best = null, cur = null;
  for (const h of holds) for (const r of cands) {
    const t = Sh.cloneShip(s); t.route = r; t.wp = 0; t.holdUntil = G.t + h;
    const pts = [{ x: s.x, y: s.y }].concat(r); let ok = true;
    for (let i = 1; i < pts.length && ok; i++) if (Sh.segHitsLand(s.islands, pts[i - 1].x, pts[i - 1].y, pts[i].x, pts[i].y, 0.15)) ok = false;
    if (!ok) continue;
    let tot = 0; for (const m of G.fc.members) { const sim = Sh.simShip(t, G.t, tEnd, memberSrc(m), false).ship; tot += estScore(sim, tEnd) - (sim.sunk ? 0 : 0); }
    tot /= G.fc.members.length;
    if (!best || tot > best.sc) best = { sc: tot, r, h };
  }
  const t0 = Sh.cloneShip(s); let curT = 0; for (const m of G.fc.members) curT += estScore(Sh.simShip(t0, G.t, tEnd, memberSrc(m), false).ship, tEnd); curT /= G.fc.members.length;
  return { best, cur: curT };
}

// ------------------------------------------------------------ UI: ship cards
function shipStatus(s) {
  if (s.sunk) return '<span style="color:#e2574c">Lost at sea</span>';
  if (s.done) return 'Arrived ' + clock(Math.round(s.arrT)) + ' · ' + Sh.scoreShip(s) + ' pts';
  if (G.t < s.holdUntil) return '<span style="color:#7fd1c0">Hove to until ' + clock(s.holdUntil) + '</span>';
  return 'Under way';
}
function buildShipCards() {
  const box = $('ships'); box.innerHTML = '';
  G.ships.forEach((s, idx) => {
    const T = Sh.TYPES[s.type], r = G.risk[s.id], div = document.createElement('div');
    div.className = 'card ship' + (idx === G.sel ? ' sel' : ''); div.dataset.i = idx;
    let rk = '';
    if (r && !s.done && !s.sunk) {
      const eta = r.med != null ? (r.lo != null && r.hi != null ? 'Day ' + (r.lo / 24 + 1).toFixed(1) + '–' + (r.hi / 24 + 1).toFixed(1) : '') : '';
      rk = '<div class="risk">' +
        (r.pArr > 0 ? '<span class="rb" style="width:' + Math.round(r.pArr * 60) + 'px;background:#7fd1c0"></span>' + Math.round(r.pArr * 100) + '% arrive in 5 days' + (eta ? ' · ' + eta : '') : 'Not in port within 5 days') + '<br>' +
        '<span class="rb" style="width:' + Math.round(r.pSunk * 60) + 'px;background:#e2574c"></span>' + Math.round(r.pSunk * 100) + '% lost · ' + Math.round(r.pHurt * 100) + '% badly hurt · expect ≈' + Math.round(r.score) + ' pts</div>';
    }
    div.innerHTML = '<h3><span>' + s.name + '<span class="chip" style="color:' + T.col + '">' + T.name + '</span></span><span class="sub">' + s.from + ' → ' + s.to + '</span></h3>' +
      '<div class="sub">' + shipStatus(s) + '</div><div class="bar" title="Hull damage"><i class="dmg" style="width:' + Math.round(s.dmg) + '%"></i></div>' + rk +
      (isEditable(s) && idx === G.sel ? '<div class="row"><button data-a="hold">Heave to +12 h</button><button data-a="resume">Resume</button><button data-a="undo">Undo waypoint</button><button data-a="reset">Reset route</button><button data-a="suggest" class="pri">Suggest</button></div>' : '');
    div.onclick = (ev) => {
      const a = ev.target.dataset && ev.target.dataset.a;
      if (a) return shipAction(s, a);
      if (G.sel !== idx) { G.sel = idx; computeRisk(s); buildShipCards(); render(); }
    };
    box.appendChild(div);
  });
}
function shipAction(s, a) {
  if (!isEditable(s)) return;
  if (a === 'hold') { s.holdUntil = Math.max(s.holdUntil, G.t) + 12; toast(s.name + ' will heave to until ' + clock(s.holdUntil)); }
  else if (a === 'resume') { s.holdUntil = 0; }
  else if (a === 'undo') { if (s.route.length > 1) s.route.splice(s.route.length - 2, 1); }
  else if (a === 'reset') { const dest = s.route[s.route.length - 1]; s.route = Sh.autoRoute(s.islands.filter(i => !(i.port && (i.name === s.to || i.name === s.from))), { x: s.x, y: s.y }, dest); s.wp = 0; }
  else if (a === 'suggest') {
    setStatus('Trying routes against all ' + NMEM + ' futures…');
    setTimeout(() => { const r = suggest(s); if (r.best && r.best.sc > r.cur + 5) { s.route = r.best.r; s.wp = 0; s.holdUntil = G.t + r.best.h; toast(s.name + ': +' + Math.round(r.best.sc - r.cur) + ' pts expected' + (r.best.h ? ', heave to ' + r.best.h + ' h first' : '') + '.'); } else toast('Your plan already looks as good as I can find.'); setStatus(statusText()); afterEdit(); }, 30);
    return;
  }
  afterEdit();
}
function afterEdit() { computeRisk(G.ships[G.sel]); G.ships.forEach(x => { if (x !== G.ships[G.sel] && !G.risk[x.id]) computeRisk(x); }); buildShipCards(); render(); updateButtons(); }
function updateButtons() { $('bsail').disabled = !G.ready || G.over || !!G.anim || !allValid(); $('bsail').textContent = G.anim ? 'Sailing…' : (allValid() ? 'Sail 12 h ▶' : 'A route crosses land'); }

// ------------------------------------------------------------ chart controls
function updateChart() {
  const k = G.lead, L = k * 6;
  $('leadlab').textContent = k === 0 ? 'Chart: now (observed)' : 'Chart: +' + L + ' h · ' + clock(G.t + L).replace(' · ', ' ');
  $('lead').max = G.fc ? G.fc.nf - 1 : 20;
  $('member').style.display = G.layer === 'm' ? '' : 'none';
  dispF = displayFields(); bgDirty = true;
  const lg = $('legend'); const l = G.layer;
  lg.innerHTML = l === 'gale' ? 'Shading: chance of wind ≥ 34 kt (gale)' : l === 'storm' ? 'Shading: chance of wind ≥ 48 kt (storm)' : l === 'wind' || l === 'm' ? 'Shading: wind speed — yellow ≥ 34 kt gale, red ≥ 48 kt storm' : 'Isobars every 4 hPa (bold at 1000, 1020)';
}
$('lead').oninput = (e) => { if (!G || !G.fc) return; G.lead = +e.target.value; updateChart(); render(); };
$('layer').onchange = (e) => { if (!G) return; G.layer = e.target.value; updateChart(); render(); };
$('member').onchange = (e) => { G.member = +e.target.value; updateChart(); render(); };

// ------------------------------------------------------------ render top layer
function dirOf(s) { const t = s.route[s.wp] || { x: s.x + 1, y: s.y }; return Math.atan2(t.y - s.y, t.x - s.x); }
function drawShip(ctx, s, x, y, ang, sel) {
  const T = Sh.TYPES[s.type];
  ctx.save(); ctx.translate(x * SC, y * SC); ctx.rotate(ang);
  if (s.sunk) { ctx.globalAlpha = .6; ctx.fillStyle = '#e2574c'; ctx.font = '18px Georgia'; ctx.textAlign = 'center'; ctx.fillText('✕', 0, 6); ctx.restore(); return; }
  if (sel) { ctx.beginPath(); ctx.arc(0, 0, 16, 0, 7); ctx.strokeStyle = 'rgba(232,196,106,.9)'; ctx.lineWidth = 2; ctx.stroke(); }
  ctx.beginPath(); ctx.moveTo(11, 0); ctx.lineTo(-8, 5.5); ctx.lineTo(-8, -5.5); ctx.closePath(); ctx.fillStyle = T.col; ctx.fill(); ctx.strokeStyle = '#06131c'; ctx.lineWidth = 1.5; ctx.stroke();
  if (s.type === 'clipper') { ctx.beginPath(); ctx.moveTo(-1, 0); ctx.lineTo(-1, -9); ctx.lineTo(5, -1); ctx.closePath(); ctx.fillStyle = '#fff'; ctx.fill(); ctx.beginPath(); ctx.moveTo(-3, 0); ctx.lineTo(-3, 9); ctx.lineTo(-8, 1); ctx.closePath(); ctx.fill(); }
  else { ctx.fillStyle = '#c24a38'; ctx.fillRect(-4, -2, 5, 4); }
  ctx.restore();
  if (s.dmg > 5) { ctx.beginPath(); ctx.arc(x * SC, y * SC, 13, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * s.dmg / 100); ctx.strokeStyle = s.dmg > 60 ? '#e2574c' : '#e2b34c'; ctx.lineWidth = 3; ctx.stroke(); }
  ctx.font = '12px Georgia'; ctx.textAlign = 'center'; ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(0,0,0,.75)'; ctx.strokeText(s.name, x * SC, y * SC - 20); ctx.fillStyle = '#fff'; ctx.fillText(s.name, x * SC, y * SC - 20);
}
let animPos = null; // for smooth interpolation during sail
function renderTop() {
  tc.clearRect(0, 0, W * SC, H * SC);
  if (!G) return;
  const sel = G.ships[G.sel];
  // risk spaghetti for selected ship
  const r = G.risk[sel.id];
  if (r && r.paths && !G.anim && isEditable(sel)) {
    for (let i = 0; i < r.paths.length; i++) {
      const p = r.paths[i], fin = p[p.length - 1], dm = fin[2] || 0;
      tc.beginPath(); p.forEach((q, j) => j ? tc.lineTo(q[0] * SC, q[1] * SC) : tc.moveTo(q[0] * SC, q[1] * SC));
      tc.strokeStyle = dm > 60 ? 'rgba(226,87,76,.55)' : dm > 25 ? 'rgba(232,179,76,.5)' : 'rgba(150,235,215,.4)'; tc.lineWidth = 1.4; tc.stroke();
      tc.beginPath(); tc.arc(fin[0] * SC, fin[1] * SC, 3, 0, 7); tc.fillStyle = tc.strokeStyle; tc.fill();
    }
  }
  // routes
  for (const s of G.ships) {
    if (s.done || s.sunk) continue;
    const isSel = s === sel, pts = [{ x: s.x, y: s.y }].concat(s.route.slice(s.wp));
    const ok = routeValid(s), col = Sh.TYPES[s.type].col;
    tc.beginPath(); pts.forEach((q, i) => i ? tc.lineTo(q.x * SC, q.y * SC) : tc.moveTo(q.x * SC, q.y * SC));
    tc.setLineDash(isSel ? [9, 5] : [3, 6]); tc.strokeStyle = ok ? (isSel ? col : col + '88') : '#ff4040'; tc.lineWidth = isSel ? 2.2 : 1.4; tc.stroke(); tc.setLineDash([]);
    for (let i = 1; i < pts.length; i++) {
      const dest = i === pts.length - 1;
      tc.beginPath(); tc.arc(pts[i].x * SC, pts[i].y * SC, dest ? 6 : 5, 0, 7);
      tc.fillStyle = dest ? '#f3e3b0' : (isSel ? '#fff' : '#ffffff88'); tc.fill(); tc.strokeStyle = '#06131c'; tc.lineWidth = 1.5; tc.stroke();
    }
    if (G.t < s.holdUntil && !G.anim) { tc.font = '12px Georgia'; tc.fillStyle = '#7fd1c0'; tc.textAlign = 'center'; tc.fillText('⚓ hove to', s.x * SC, s.y * SC + 26); }
  }
  // ships
  G.ships.forEach((s, i) => { const p = animPos && animPos[s.id] ? animPos[s.id] : { x: s.x, y: s.y }; drawShip(tc, s, p.x, p.y, p.a != null ? p.a : dirOf(s), i === G.sel); });
  // cursor info
  if (G.cursor && dispF && !G.anim) {
    const cx = G.cursor.x, cy = G.cursor.y, o = (Math.round(cy) % H) * W + (Math.round(cx) % W);
    const w = Math.hypot(dispF.u[o], dispF.v[o]) / KT; const p = PRESS(samplePsi(dispF.psi, cx, cy));
    const dir = (Math.atan2(-dispF.u[o], -dispF.v[o]) * 180 / Math.PI + 360) % 360, names = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    let txt = Math.round(p) + ' hPa · wind ' + Math.round(w) + ' kt from ' + names[Math.round(dir / 45) % 8];
    if (G.layer === 'gale' && G.lead > 0) txt += ' · gale ' + Math.round(dispF.heat[o] * 100) + '%';
    if (G.layer === 'storm' && G.lead > 0) txt += ' · storm ' + Math.round(dispF.heat[o] * 100) + '%';
    tc.font = '12px Georgia'; const tw = tc.measureText(txt).width; let bx = cx * SC + 12, by = cy * SC - 12; if (bx + tw + 14 > W * SC) bx -= tw + 30;
    tc.fillStyle = 'rgba(0,0,0,.7)'; tc.fillRect(bx - 5, by - 13, tw + 10, 19); tc.fillStyle = '#fff'; tc.textAlign = 'left'; tc.fillText(txt, bx, by);
  }
}
function updateHud() {
  const h = G.anim ? G.anim.t : G.t;
  const left = G.lv.days * 24 - h;
  $('hud').innerHTML = '<b>' + clock(Math.floor(h)) + '</b><br>' + (G.free ? 'Free sail · seed ' + G.lv.seed : 'Level ' + G.L.id + ' · ' + G.L.name) + '<br>Port deadline: ' + Math.max(0, Math.ceil(left / 24)) + ' day' + (Math.ceil(left / 24) === 1 ? '' : 's') + ' left';
  $('clock').textContent = clock(Math.floor(h));
}
function render() { if (!G) return; dispF = G.fc || G.anim ? displayFields() : null; bgDirty = true; renderTop(); updateHud(); updateButtons(); }

// ------------------------------------------------------------ pointer interaction
let drag = null;
function mapPos(e) { const r = cvTop.getBoundingClientRect(); return { x: (e.clientX - r.left) / r.width * W, y: (e.clientY - r.top) / r.height * H }; }
function nearestSeg(pts, p) { let best = { d: 1e9, i: 1 }; for (let i = 1; i < pts.length; i++) { const ax = pts[i - 1].x, ay = pts[i - 1].y, bx = pts[i].x, by = pts[i].y, dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1e-9; let t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / l2)); const d = Math.hypot(ax + dx * t - p.x, ay + dy * t - p.y); if (d < best.d) best = { d, i }; } return best; }
cvTop.addEventListener('pointerdown', (e) => {
  if (!G || G.anim) return; const p = mapPos(e); initAudio();
  // select ship?
  for (let i = 0; i < G.ships.length; i++) { const s = G.ships[i]; if (Math.hypot(s.x - p.x, s.y - p.y) < 1.3 && i !== G.sel) { G.sel = i; computeRisk(s); buildShipCards(); render(); return; } }
  const s = G.ships[G.sel]; if (!isEditable(s)) return;
  if (e.button === 2) return;
  // waypoint hit?
  for (let i = s.wp; i < s.route.length - 1; i++) if (Math.hypot(s.route[i].x - p.x, s.route[i].y - p.y) < 1.1) { drag = { i, moved: false, s }; cvTop.setPointerCapture(e.pointerId); return; }
  if (Sh.inLand(s.islands, p.x, p.y, 0.1)) { toast('That is land.'); return; }
  const pts = [{ x: s.x, y: s.y }].concat(s.route.slice(s.wp)), ns = nearestSeg(pts, p);
  const idx = s.wp + ns.i - 1; s.route.splice(idx, 0, { x: Math.max(0.5, Math.min(W - 0.5, p.x)), y: Math.max(0.5, Math.min(H - 0.5, p.y)) });
  drag = { i: idx, moved: false, s }; cvTop.setPointerCapture(e.pointerId); afterEdit();
});
cvTop.addEventListener('pointermove', (e) => {
  if (!G) return; const p = mapPos(e); G.cursor = p;
  if (drag) { drag.s.route[drag.i] = { x: Math.max(0.5, Math.min(W - 0.5, p.x)), y: Math.max(0.5, Math.min(H - 0.5, p.y)) }; drag.moved = true; renderTop(); }
  else renderTop();
});
cvTop.addEventListener('pointerup', () => { if (drag) { drag = null; afterEdit(); } });
cvTop.addEventListener('pointerleave', () => { if (G) { G.cursor = null; renderTop(); } });
cvTop.addEventListener('contextmenu', (e) => { e.preventDefault(); if (!G || G.anim) return; const p = mapPos(e), s = G.ships[G.sel]; if (!isEditable(s)) return; for (let i = s.wp; i < s.route.length - 1; i++) if (Math.hypot(s.route[i].x - p.x, s.route[i].y - p.y) < 1.2) { s.route.splice(i, 1); afterEdit(); return; } });
cvTop.addEventListener('dblclick', (e) => { if (!G || G.anim) return; const p = mapPos(e), s = G.ships[G.sel]; if (!isEditable(s)) return; for (let i = s.wp; i < s.route.length - 1; i++) if (Math.hypot(s.route[i].x - p.x, s.route[i].y - p.y) < 1.2) { s.route.splice(i, 1); afterEdit(); return; } });

// ------------------------------------------------------------ sailing animation
function sail() {
  if (!G || !G.ready || G.anim || G.over || !allValid()) return;
  initAudio();
  G.ships.forEach(s => { if (s.wp > 0) { s.route = s.route.slice(s.wp); s.wp = 0; } });
  G.anim = { t: G.t, end: G.t + 12, acc: 0, prev: {}, lastHour: G.t, events: [] };
  G.lead = 0; $('lead').value = 0; G.ens = {};
  G.ships.forEach(s => { G.anim.prev[s.id] = { x: s.x, y: s.y }; });
  setStatus('Sailing…'); updateButtons();
}
let lastTs = 0;
function frame(ts) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, (ts - lastTs) / 1000 || 0.016); lastTs = ts;
  if (!G) return;
  if (G.anim) {
    const A = G.anim; A.acc += dt * 3.2;   // hours per second
    while (A.acc >= 1 && A.t < A.end) {
      A.acc -= 1;
      for (const s of G.ships) { A.prev[s.id] = { x: s.x, y: s.y }; const was = { d: s.dmg, done: s.done, sunk: s.sunk }; Sh.stepShip(s, A.t, G.truth, 1);
        const [wu, wv] = Sh.windAt(G.truth, A.t, s.x, s.y), w = Math.hypot(wu, wv); s.lastWind = w;
        if (s.dmg - was.d > 0.5) { A.dmgNow = true; if (!s.warned || A.t - s.warned > 6) { s.warned = A.t; toast(s.name + ' is taking heavy weather — ' + Math.round(w) + ' kt!'); thump(Math.min(1, (w - 40) / 25)); } }
        if (s.sunk && !was.sunk) { toast(s.name + ' has been lost with all hands.'); thump(1.2); G.sunkMsg = true; }
        if (s.done && !was.done) { toast(s.name + ' reaches ' + s.to + '! +' + Sh.scoreShip(s) + ' pts'); bell(s.type === 'clipper' ? 0 : 1); }
      }
      A.t++;
    }
    // interpolate positions
    animPos = {}; for (const s of G.ships) { const p0 = A.prev[s.id], f = Math.min(1, A.acc); const ang = Math.atan2(s.y - p0.y, s.x - p0.x); animPos[s.id] = { x: p0.x + (s.x - p0.x) * f, y: p0.y + (s.y - p0.y) * f, a: (s.x === p0.x && s.y === p0.y) ? dirOf(s) : ang }; }
    dispF = animFields(); bgDirty = true;
    if (A.t >= A.end) {
      G.t = A.end; G.anim = null; animPos = null; G.ships.forEach(s => { s.route = s.route.slice(s.wp); s.wp = 0; });
      const unfinished = G.ships.some(s => !s.done && !s.sunk);
      if (!unfinished || G.t >= G.lv.days * 24) return endGame();
      G.ready = false; G.fc = null; dispF = null; buildShipCards(); requestForecast(); updateButtons();
    }
    updateHud();
  }
  if (bgDirty && dispF) { drawBg(); bgDirty = false; }
  if (!dispF && bgDirty) { drawBg(); bgDirty = false; }
  stepParticles(dt);
  renderTop();
  audioTick();
}
requestAnimationFrame(frame);
$('bsail').onclick = () => sail();
$('bauto').onclick = () => { if (!G) return; G.auto = !G.auto; $('bauto').style.background = G.auto ? '#8a6a1e' : ''; $('bauto').textContent = G.auto ? 'Auto-advance: on' : 'Auto-advance'; if (G.auto && G.ready && !G.anim) sail(); };
$('bmenu').onclick = () => showMenu();
$('bhelp').onclick = () => showHelp();
$('bsound').onclick = () => { sound = !sound; $('bsound').textContent = sound ? '♪ on' : '♪ off'; initAudio(); };

// ------------------------------------------------------------ end of game
function endGame() {
  G.over = true; G.auto = false; G.anim = null; setStatus('Voyage complete.'); updateButtons();
  let total = 0, mx = 0; const rows = [];
  for (const s of G.ships) { const sc = Sh.scoreShip(s), m = Sh.maxScore(s); total += sc; mx += m; rows.push('<tr><td>' + s.name + '</td><td>' + (s.sunk ? 'lost at sea' : s.done ? 'arrived ' + clock(Math.round(s.arrT)) + ', damage ' + Math.round(s.dmg) + '%' : 'never arrived') + '</td><td style="text-align:right">' + sc + '</td></tr>'); }
  const frac = total / mx, stars = frac >= 0.95 ? 3 : frac >= 0.75 ? 2 : frac >= 0.45 ? 1 : 0;
  if (!G.free) { const k = 'L' + G.L.id; if ((save[k] || 0) < stars) { save[k] = stars; } if (!save['s' + k] || save['s' + k] < total) save['s' + k] = total; persist(); }
  const next = !G.free && Sh.LEVELS[G.L.id];
  const msg = frac >= 0.95 ? 'A textbook passage. The harbourmasters toast your name.' : frac >= 0.75 ? 'Well-judged. A little more daring and a little less damage would do it.' : frac >= 0.45 ? 'Cargo delivered, mostly. The sea took her share.' : 'The sea won this time. Look at the ensemble spread: it was telling you something.';
  const d = $('dlg'); d.innerHTML = '<h2>' + (G.free ? 'Free sail' : G.L.name) + ' — <span class="star">' + '★'.repeat(stars) + '☆'.repeat(3 - stars) + '</span></h2><p>' + msg + '</p><table style="width:100%;border-collapse:collapse">' + rows.join('') + '<tr><td colspan="2"><b>Total</b></td><td style="text-align:right"><b>' + total + ' / ' + mx + '</b></td></tr></table><p style="color:#86a0b2;font-size:13px">Sail the same weather again to improve, or watch what really happened.</p><div class="row" style="display:flex;gap:8px;flex-wrap:wrap"><button id="dretry" class="pri">Try again</button>' + (next ? '<button id="dnext">Next level ▶</button>' : '') + '<button id="dmenu">Levels</button><button id="dview">View the chart</button></div>';
  d.showModal(); $('dretry').onclick = () => G.free ? startLevel(G.L, G.lv.seed, true) : startLevel(G.L); if (next) $('dnext').onclick = () => startLevel(next); $('dmenu').onclick = showMenu; $('dview').onclick = closeDlg;
  buildShipCards(); render();
}

// ------------------------------------------------------------ dialogs
function closeDlg() { const d = $('dlg'); if (d.open) d.close(); }
function showMenu() {
  const d = $('dlg'); let h = '<h2>Isobar</h2><p>Pick a voyage. Stars come from cargo delivered, hull condition and speed.</p>';
  Sh.LEVELS.forEach((L, i) => { const st = save['L' + L.id] || 0; const locked = i > 0 && !save['L' + Sh.LEVELS[i - 1].id] && !save.unlocked; h += '<div class="lv" data-i="' + i + '" style="' + (locked ? 'opacity:.5' : '') + '"><div><b>' + L.id + '. ' + L.name + '</b><small>' + L.blurb + '</small></div><div class="star">' + (locked ? '🔒' : '★'.repeat(st) + '☆'.repeat(3 - st)) + '</div></div>'; });
  h += '<div class="lv" data-i="free"><div><b>Free sail</b><small>Random weather and random ships. A new ocean every time.</small></div><div class="star">∞</div></div>';
  h += '<div class="row" style="display:flex;gap:8px;margin-top:10px"><button id="dhelp">How to play</button><button id="dclose">Close</button></div>';
  d.innerHTML = h; if (!d.open) d.showModal();
  d.querySelectorAll('.lv').forEach(el => el.onclick = () => { const i = el.dataset.i; if (i === 'free') return startFree(); const L = Sh.LEVELS[+i]; if (el.style.opacity) { save.unlocked = 1; persist(); } startLevel(L); });
  $('dhelp').onclick = showHelp; $('dclose').onclick = closeDlg;
}
function startFree() {
  const seed = 100 + Math.floor(Math.random() * 90000), r = S.rng(seed), base = Sh.LEVELS[3];
  const ports = base.islands.map((x, i) => i).filter(i => base.islands[i].port), ships = [], n = 3 + (r() < .5 ? 1 : 0);
  const names = ['Albatross', 'Brigid', 'Cormorant', 'Dauntless', 'Egret', 'Fulmar', 'Gannet', 'Harrier'];
  for (let i = 0; i < n; i++) { const a = Math.floor(r() * 4), b = (a + 1 + Math.floor(r() * 3)) % 4; ships.push({ type: r() < .5 ? 'clipper' : 'steamer', name: names[Math.floor(r() * names.length)], from: ports[a], to: ports[b] }); }
  const aims = []; for (let i = 0; i < 5; i++) aims.push([Math.floor(r() * n), 0.3 + r() * 0.5, (r() < .85 ? 1 : -1) * (12 + r() * 4)]);
  startLevel({ id: 0, name: 'Free sail', blurb: '', days: 12, islands: base.islands, ships, aims }, seed, true);
}
function showHelp() {
  const d = $('dlg'); d.innerHTML = `<h2>How Isobar works</h2>
<p>You are a shipping dispatcher. The weather is a real simulation (a barotropic vorticity model on a rotating plane, the same equations as early numerical weather prediction). <b>You can't see the future — only an ensemble of ten forecasts</b> that start from slightly different guesses of today's weather. Where they agree, trust them. Where they scatter, be careful.</p>
<p><b>Read the chart.</b> Lines are isobars (pressure, 4 hPa apart); tight lines mean strong wind, which blows <i>along</i> the isobars with low pressure on its left. The moving streaks are the wind. Colour shows the chance of a gale (≥34 kt) at the time you pick with the slider. New storms may still form out of nothing — the further ahead, the less sure the forecast is.</p>
<p><b>Plan routes.</b> Select a ship, then click the sea to add a waypoint on its route, drag waypoints to move them, right-click or double-click to delete. Faint lines are what the route would do in each of the ten futures: green fine, amber damaged, red in trouble. <b>Heave to</b> makes a ship wait (and take less damage) while a storm passes. <b>Suggest</b> searches detours and delays against the ensemble.</p>
<p><b>Sail 12 h</b>, look at the new forecast, and replan. Ships are tested against the <i>real</i> weather, which is only one of the ten futures. Steamers keep a steady speed; clippers need wind from the side or behind. Over 40 kt hulls start to break.</p>
<div class="row" style="display:flex;gap:8px"><button id="dclose" class="pri">Start sailing</button></div>`;
  if (!d.open) d.showModal(); $('dclose').onclick = () => { closeDlg(); save.seenHelp = 1; persist(); };
}
let toastT = 0;
function toast(t) { const el = $('toast'); el.textContent = t; el.style.opacity = 1; clearTimeout(toastT); toastT = setTimeout(() => el.style.opacity = 0, 3200); }

// ------------------------------------------------------------ audio
let wind = null;
function initAudio() {
  if (audio) { if (audio.state === 'suspended') audio.resume(); return; }
  try {
    audio = new (window.AudioContext || window.webkitAudioContext)();
    const len = audio.sampleRate * 2, buf = audio.createBuffer(1, len, audio.sampleRate), d = buf.getChannelData(0); let b0 = 0;
    for (let i = 0; i < len; i++) { b0 = 0.97 * b0 + 0.03 * (Math.random() * 2 - 1); d[i] = b0 * 6; }
    const src = audio.createBufferSource(); src.buffer = buf; src.loop = true;
    const f = audio.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 300; f.Q.value = 0.7;
    const g = audio.createGain(); g.gain.value = 0; src.connect(f); f.connect(g); g.connect(audio.destination); src.start();
    wind = { f, g };
  } catch (e) { audio = null; }
}
function audioTick() {
  if (!audio || !wind || !G) return;
  const s = G.ships[G.sel]; let w = 10;
  if (s && dispF && !s.sunk) { const o = (Math.round(s.y) % H) * W + (Math.round(s.x) % W); w = Math.hypot(dispF.u[o], dispF.v[o]) / KT; }
  const tgt = sound ? Math.min(0.5, 0.02 + (w / 60) * 0.35) : 0, t = audio.currentTime;
  wind.g.gain.setTargetAtTime(tgt, t, 0.3); wind.f.frequency.setTargetAtTime(180 + w * 14, t, 0.3);
}
function bell(k) { if (!audio || !sound) return; const t = audio.currentTime; [1, 2.4, 3.9].forEach((m, i) => { const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = (k ? 523 : 659) * m; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18 / (i + 1), t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 2.2); o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + 2.3); }); }
function thump(a) { if (!audio || !sound) return; const t = audio.currentTime, o = audio.createOscillator(), g = audio.createGain(); o.type = 'sine'; o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(35, t + 0.5); g.gain.setValueAtTime(0.35 * a, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.6); o.connect(g); g.connect(audio.destination); o.start(t); o.stop(t + 0.7); }

// ------------------------------------------------------------ debug hook & boot
window.__isobar = { get G() { return G; }, startLevel, sail, Sh, suggest, computeRisk };
const q = new URLSearchParams(location.search);
if (q.get('level')) startLevel(Sh.LEVELS[+q.get('level') - 1]); else { startLevel(Sh.LEVELS[0]); if (!save.seenHelp) showHelp(); }
})();
