// Isobar weather core: barotropic vorticity equation on a doubly-periodic beta-plane, pseudo-spectral.
// Units: 1 length unit = 100 km, time in days. Wind in units/day; 1 knot = 0.4445 units/day.
(function (root) {
  const NX = 64, NY = 32, N = NX * NY;
  const KT = 0.4445;            // units/day per knot
  const P=(typeof process!=="undefined"&&process.env.P)?process.env.P.split(",").map(Number):[0.45,0.06,0.03,7]; const BETA=P[0],DRAG=P[1],NU=P[2],JET=P[3]; // jet amplitude units/day
  // ---------- RNG ----------
  function rng(seed) { let s = seed >>> 0 || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
  function gauss(r) { let u = 0, v = 0; while (!u) u = r(); v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
  // ---------- FFT ----------
  function mkTw(n) { const c = new Float64Array(n / 2), s = new Float64Array(n / 2); for (let i = 0; i < n / 2; i++) { c[i] = Math.cos(2 * Math.PI * i / n); s[i] = Math.sin(2 * Math.PI * i / n); } const rev = new Uint16Array(n); const b = Math.log2(n); for (let i = 0; i < n; i++) { let r = 0; for (let j = 0; j < b; j++) if (i & (1 << j)) r |= 1 << (b - 1 - j); rev[i] = r; } return { c, s, rev, n }; }
  const TX = mkTw(NX), TY = mkTw(NY);
  const bufR = new Float64Array(64), bufI = new Float64Array(64);
  function fft1(re, im, off, stride, T, inv) {
    const n = T.n, rev = T.rev;
    for (let i = 0; i < n; i++) { const j = rev[i]; bufR[j] = re[off + i * stride]; bufI[j] = im[off + i * stride]; }
    for (let len = 2; len <= n; len <<= 1) {
      const h = len >> 1, step = n / len;
      for (let i = 0; i < n; i += len) for (let k = 0; k < h; k++) {
        const wr = T.c[k * step], wi = inv ? T.s[k * step] : -T.s[k * step];
        const a = i + k, b = a + h;
        const tr = bufR[b] * wr - bufI[b] * wi, ti = bufR[b] * wi + bufI[b] * wr;
        bufR[b] = bufR[a] - tr; bufI[b] = bufI[a] - ti; bufR[a] += tr; bufI[a] += ti;
      }
    }
    for (let i = 0; i < n; i++) { re[off + i * stride] = bufR[i]; im[off + i * stride] = bufI[i]; }
  }
  function fft2(re, im, inv) {
    for (let y = 0; y < NY; y++) fft1(re, im, y * NX, 1, TX, inv);
    for (let x = 0; x < NX; x++) fft1(re, im, x, NX, TY, inv);
    if (inv) { const s = 1 / N; for (let i = 0; i < N; i++) { re[i] *= s; im[i] *= s; } }
  }
  // ---------- wavenumbers ----------
  const KX = new Float64Array(N), KY = new Float64Array(N), K2 = new Float64Array(N), MASK = new Float64Array(N);
  for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
    const mx = x <= NX / 2 ? x : x - NX, my = y <= NY / 2 ? y : y - NY, i = y * NX + x;
    KX[i] = 2 * Math.PI * mx / NX; KY[i] = 2 * Math.PI * my / NY; K2[i] = KX[i] * KX[i] + KY[i] * KY[i];
    MASK[i] = (Math.abs(mx) <= NX / 3 && Math.abs(my) <= NY / 3) ? 1 : 0;
    if (x === NX / 2 || y === NY / 2) { KX[i] = x === NX / 2 ? 0 : KX[i]; KY[i] = y === NY / 2 ? 0 : KY[i]; }
  }
  // jet vorticity: u = JET*cos(2 pi y/NY * 1)  => zeta = -du/dy
  const zJet = new Float64Array(N);
  for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) zJet[y * NX + x] = JET * (2 * Math.PI / NY) * Math.sin(2 * Math.PI * y / NY);
  const zJr = new Float64Array(N), zJi = new Float64Array(N); zJr.set(zJet); fft2(zJr, zJi, false);

  // scratch
  const A = new Float64Array(N), B = new Float64Array(N), C = new Float64Array(N), D = new Float64Array(N);
  const E = new Float64Array(N), F = new Float64Array(N);
  function rhs(zr, zi, dr, di) {
    // psi = -zeta/k2; u=-psi_y -> uh = -i ky psi ; v = psi_x -> vh = i kx psi
    for (let i = 0; i < N; i++) {
      let pr = 0, pi = 0; if (K2[i] > 0) { pr = -zr[i] / K2[i]; pi = -zi[i] / K2[i]; }
      const uhr = KY[i] * pi, uhi = -KY[i] * pr;     // -i ky (pr+i pi) = ky pi - i ky pr
      const vhr = -KX[i] * pi, vhi = KX[i] * pr;     // i kx (pr + i pi)
      // pack u + i v : (uhr + i uhi) + i(vhr + i vhi)
      A[i] = uhr - vhi; B[i] = uhi + vhr;
      // zx = i kx z, zy = i ky z ; pack zx + i zy
      const zxr = -KX[i] * zi[i], zxi = KX[i] * zr[i], zyr = -KY[i] * zi[i], zyi = KY[i] * zr[i];
      C[i] = zxr - zyi; D[i] = zxi + zyr;
      E[i] = vhr; F[i] = vhi;
    }
    fft2(A, B, true); fft2(C, D, true);
    // u = A, v = B ; zx = C, zy = D (real parts / imag parts)
    for (let i = 0; i < N; i++) { A[i] = A[i] * C[i] + B[i] * D[i]; B[i] = 0; }
    fft2(A, B, false);
    for (let i = 0; i < N; i++) {
      const m = MASK[i];
      dr[i] = -A[i] * m - BETA * E[i] - DRAG * (zr[i] - zJr[i]) - NU * K2[i] * K2[i] * zr[i];
      di[i] = -B[i] * m - BETA * F[i] - DRAG * (zi[i] - zJi[i]) - NU * K2[i] * K2[i] * zi[i];
    }
  }
  class Model {
    constructor() { this.events = null; this.zr = new Float64Array(N); this.zi = new Float64Array(N); this.t = 0;
      this.k1r = new Float64Array(N); this.k1i = new Float64Array(N); this.tr = new Float64Array(N); this.ti = new Float64Array(N); this.t2r = new Float64Array(N); this.t2i = new Float64Array(N); }
    setZeta(phys) { this.zr.set(phys); this.zi.fill(0); fft2(this.zr, this.zi, false); }
    step(dt) { // Shu-Osher SSP RK3
      const zr = this.zr, zi = this.zi, a = this.k1r, b = this.k1i, tr = this.tr, ti = this.ti, ur = this.t2r, ui = this.t2i;
      rhs(zr, zi, a, b);
      for (let i = 0; i < N; i++) { tr[i] = zr[i] + dt * a[i]; ti[i] = zi[i] + dt * b[i]; }
      rhs(tr, ti, a, b);
      for (let i = 0; i < N; i++) { ur[i] = 0.75 * zr[i] + 0.25 * (tr[i] + dt * a[i]); ui[i] = 0.75 * zi[i] + 0.25 * (ti[i] + dt * b[i]); }
      rhs(ur, ui, a, b);
      for (let i = 0; i < N; i++) { zr[i] = zr[i] / 3 + 2 / 3 * (ur[i] + dt * a[i]); zi[i] = zi[i] / 3 + 2 / 3 * (ui[i] + dt * b[i]); }
      if (this.events) for (const e of this.events) {
        if (this.t >= e.t0 && this.t < e.t0 + e.dur) {
          if (!e.sr) { const pr = new Float64Array(N), pi = new Float64Array(N);
            for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) { let dx = Math.abs(x - e.x); if (dx > NX / 2) dx = NX - dx; let dy = Math.abs(y - e.y); if (dy > NY / 2) dy = NY - dy; pr[y * NX + x] = Math.exp(-(dx * dx + dy * dy) / (2 * e.sg * e.sg)); }
            fft2(pr, pi, false); e.sr = pr; e.si = pi; }
          const f = dt * e.amp / e.dur; for (let i = 0; i < N; i++) { zr[i] += f * e.sr[i]; zi[i] += f * e.si[i]; }
        }
      }
      this.t += dt;
    }
    run(days, dt) { const n = Math.max(1, Math.round(days / dt)); for (let i = 0; i < n; i++) this.step(days / n); }
    // physical fields: psi, u, v (units/day)
    fields() {
      const pr = new Float64Array(N), pi = new Float64Array(N), ur = new Float64Array(N), ui = new Float64Array(N);
      for (let i = 0; i < N; i++) { if (K2[i] > 0) { pr[i] = -this.zr[i] / K2[i]; pi[i] = -this.zi[i] / K2[i]; }
        ur[i] = KY[i] * pi[i] - (KX[i] * pr[i]) * 0; }
      // u: -i ky psi ; v: i kx psi ; pack u + i v
      const Ar = new Float64Array(N), Ai = new Float64Array(N);
      for (let i = 0; i < N; i++) { const uhr = KY[i] * pi[i], uhi = -KY[i] * pr[i], vhr = -KX[i] * pi[i], vhi = KX[i] * pr[i]; Ar[i] = uhr - vhi; Ai[i] = uhi + vhr; }
      fft2(Ar, Ai, true);
      fft2(pr, pi, true);
      return { psi: pr, u: Ar, v: Ai };
    }
    clone() { const m = new Model(); m.zr.set(this.zr); m.zi.set(this.zi); m.t = this.t; return m; }
    getState() { return { zr: Float64Array.from(this.zr), zi: Float64Array.from(this.zi), t: this.t }; }
    setState(s) { this.zr.set(s.zr); this.zi.set(s.zi); this.t = s.t; }
    // add smooth random perturbation (analysis error). amp = fraction of rms vorticity
    perturb(seed, amp) {
      const r = rng(seed), nr = new Float64Array(N), ni = new Float64Array(N);
      let rms = 0; for (let i = 0; i < N; i++) rms += this.zr[i] * this.zr[i]; rms = Math.sqrt(rms / N) / 1; // spectral rms ~ physical rms/N-scaling; handled below
      for (let i = 0; i < N; i++) { const k = Math.sqrt(K2[i]); if (k === 0 || k > 2.2) continue; const w = Math.exp(-Math.pow((k - 1.2) / 0.6, 2)); nr[i] = gauss(r) * w; ni[i] = gauss(r) * w; }
      // make hermitian-ish by taking real part of ifft
      fft2(nr, ni, true); ni.fill(0); fft2(nr, ni, false);
      // scale so that perturbation physical rms = amp * vortRms
      const pz = new Float64Array(N), qr = Float64Array.from(this.zr), qi = Float64Array.from(this.zi); fft2(qr, qi, true);
      let vr = 0; for (let i = 0; i < N; i++) vr += qr[i] * qr[i]; vr = Math.sqrt(vr / N);
      const tr = Float64Array.from(nr), ti = Float64Array.from(ni); fft2(tr, ti, true);
      let pr = 0; for (let i = 0; i < N; i++) pr += tr[i] * tr[i]; pr = Math.sqrt(pr / N) || 1;
      const s = amp * vr / pr; for (let i = 0; i < N; i++) { this.zr[i] += nr[i] * s; this.zi[i] += ni[i] * s; }
    }
  }
  // initial truth: random vortices + jet, spun up
  function makeTruth(seed, spinDays) {
    const r = rng(seed), z = new Float64Array(N);
    const nv = 14;
    for (let q = 0; q < nv; q++) {
      const cx = r() * NX, cy = 3 + r() * (NY - 6), sg = 2.2 + r() * 2.6, sgn = r() < .5 ? 1 : -1, amp = sgn * (2 + r() * 3.5);
      for (let y = 0; y < NY; y++) for (let x = 0; x < NX; x++) {
        let dx = Math.abs(x - cx); if (dx > NX / 2) dx = NX - dx; let dy = Math.abs(y - cy); if (dy > NY / 2) dy = NY - dy;
        z[y * NX + x] += amp * Math.exp(-(dx * dx + dy * dy) / (2 * sg * sg));
      }
    }
    const m = new Model(); m.setZeta(z); for (let i = 0; i < N; i++) { m.zr[i] += zJr[i]; m.zi[i] += zJi[i]; }
    m.zr[0] = 0; m.zi[0] = 0;
    m.run(spinDays, 0.02); m.t = 0; return m;
  }
  const api = { NX, NY, N, KT, Model, makeTruth, rng, gauss, fft2, JET };
  if (typeof module !== 'undefined') module.exports = api; else root.IsoSim = api;
})(typeof self !== 'undefined' ? self : this);
