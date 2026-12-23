// Truth + ensemble forecasting layer on top of IsoSim.
(function (root) {
  const S = typeof require !== 'undefined' ? require('./sim.js') : root.IsoSim;
  const { N, Model, makeTruth, rng } = S;
  const FR_H = 3;        // truth frame spacing (hours)
  const FC_H = 6;        // forecast frame spacing (hours)
  function makeEvents(seed, horizonDays, nEv) {
    const r = rng(seed * 7919 + 13), ev = [];
    for (let i = 0; i < nEv; i++) {
      const t0 = 0.8 + (horizonDays - 3.2) * (i + r() * 0.7) / nEv;
      ev.push({ t0, dur: 0.7, x: 6 + r() * 52, y: 6 + r() * 20, sg: 2.6 + r() * 1.4, amp: (r() < .8 ? 1 : -1) * (10 + r() * 6) });
    }
    return ev;
  }
  function cloneEv(list) { return list.map(e => ({ t0: e.t0, dur: e.dur, x: e.x, y: e.y, sg: e.sg, amp: e.amp })); }
  class Weather {
    constructor(seed, horizonDays, nEv) {
      this.seed = seed; this.H = horizonDays;
      this.events = Array.isArray(nEv) ? nEv.map(e => ({ dur: 0.7, sg: 3.2, ...e })) : makeEvents(seed, horizonDays, nEv == null ? 3 : nEv);
      const m = makeTruth(seed, 7); m.t = 0; m.events = cloneEv(this.events);
      this.states = [];   // model state every 12 h
      const nf = Math.round(horizonDays * 24 / FR_H) + 1;
      this.nf = nf; this.u = new Float32Array(nf * N); this.v = new Float32Array(nf * N); this.psi = new Float32Array(nf * N);
      for (let f = 0; f < nf; f++) {
        if ((f * FR_H) % 12 === 0) this.states.push(m.getState());
        const fl = m.fields(); this.u.set(fl.u, f * N); this.v.set(fl.v, f * N); this.psi.set(fl.psi, f * N);
        m.run(FR_H / 24, 0.015);
      }
    }
    // ensemble forecast starting at hour T (multiple of 12), lead hours L
    forecast(T, L, nMem, amp) {
      const base = this.states[T / 12], nf = Math.floor(L / FC_H) + 1, out = [];
      for (let k = 0; k < nMem; k++) {
        const m = new Model(); m.setState(base);
        const rr = rng(this.seed * 131 + T * 17 + k * 7 + 5);
        m.events = [];
        for (const e of this.events) {
          const lead = e.t0 - T / 24; if (lead + e.dur < 0) continue;   // already finished
          if (lead <= 0.05) { m.events.push({ ...e }); continue; }  // underway: known
          if (lead > L / 24 + 0.5) continue;
          const g = () => S.gauss(rr);
          if (rr() > Math.min(0.95, 0.45 + 0.25 * lead)) continue;   // may not develop
          m.events.push({ t0: e.t0 + g() * (0.15 + 0.25 * lead), dur: e.dur, x: e.x + g() * (0.8 + 1.5 * lead), y: e.y + g() * (0.6 + 0.9 * lead), sg: e.sg, amp: Math.sign(e.amp) * Math.min(17, Math.abs(e.amp) * Math.exp(Math.max(-1.2, Math.min(1.2, g())) * (0.12 + 0.13 * lead))) });
        }
        m.perturb(this.seed * 1000 + T * 7 + k + 1, amp);
        const u = new Float32Array(nf * N), v = new Float32Array(nf * N), p = new Float32Array(nf * N);
        for (let f = 0; f < nf; f++) { const fl = m.fields(); u.set(fl.u, f * N); v.set(fl.v, f * N); p.set(fl.psi, f * N); m.run(FC_H / 24, 0.015); }
        out.push({ u, v, psi: p });
      }
      return { T, nf, members: out };
    }
  }
  const api = { Weather, FR_H, FC_H };
  if (typeof module !== 'undefined') module.exports = api; else root.IsoWeather = api;
})(typeof self !== 'undefined' ? self : this);
