// Ship model, route planning, levels. Pure logic (node-testable).
(function (root) {
  const KT = 0.4445, UH = KT / 24;   // knots -> units per hour
  const W = 64, H = 32;
  const TYPES = {
    steamer: { name: 'Steamer', base: 20, hull: 0.75, col: '#e8c46a', value: 1.0, blurb: 'Steady 20 kt whatever the wind. Sturdy hull, slowed in heavy seas.' },
    clipper: { name: 'Clipper', base: 25, hull: 1.25, col: '#9ad6c4', value: 1.3, blurb: 'Fast under a beam or following wind, helpless into it or in a calm. Fragile in gales.' },
  };
  function wrapIdx(x, y) { x = ((x % W) + W) % W; y = Math.min(H - 1.0001, Math.max(0, y)); return [x, y]; }
  // bilinear sample of frame arrays
  function sampleFrame(arr, f, N, x, y) {
    x = ((x % W) + W) % W; y = ((y % H) + H) % H;
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, x1 = (x0 + 1) % W, y1 = (y0 + 1) % H, o = f * N;
    return (arr[o + y0 * W + x0] * (1 - fx) + arr[o + y0 * W + x1] * fx) * (1 - fy) + (arr[o + y1 * W + x0] * (1 - fx) + arr[o + y1 * W + x1] * fx) * fy;
  }
  // windSource: {u,v,N,dtH, t0H, nf}: returns [uKt,vKt] at hour t
  function windAt(src, t, x, y) {
    let f = (t - src.t0H) / src.dtH; if (f < 0) f = 0; if (f > src.nf - 1) f = src.nf - 1;
    const f0 = Math.floor(f), f1 = Math.min(src.nf - 1, f0 + 1), a = f - f0;
    const u = sampleFrame(src.u, f0, src.N, x, y) * (1 - a) + sampleFrame(src.u, f1, src.N, x, y) * a;
    const v = sampleFrame(src.v, f0, src.N, x, y) * (1 - a) + sampleFrame(src.v, f1, src.N, x, y) * a;
    return [u / KT, v / KT];
  }
  function sailPolar(beta) { // beta = angle between heading and the direction wind comes FROM (rad)
    const d = beta * 180 / Math.PI;
    if (d < 35) return 0.08;
    if (d < 55) return 0.08 + (d - 35) / 20 * 0.55;
    if (d < 90) return 0.63 + (d - 55) / 35 * 0.37;
    if (d < 140) return 1.0 - (d - 90) / 50 * 0.08;
    return 0.92 - (d - 140) / 40 * 0.12;
  }
  function inLand(islands, x, y, pad) { for (const i of islands) { const dx = x - i.x, dy = y - i.y; if (dx * dx + dy * dy < (i.r + (pad || 0)) ** 2) return i; } return null; }
  function segHitsLand(islands, ax, ay, bx, by, pad) {
    for (const i of islands) {
      if (i.port) { /* ports are small coastal islands; allow reaching own destination */ }
      const dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy || 1e-9;
      let t = ((i.x - ax) * dx + (i.y - ay) * dy) / l2; t = Math.max(0, Math.min(1, t));
      const px = ax + dx * t - i.x, py = ay + dy * t - i.y;
      if (px * px + py * py < (i.r + (pad || 0)) ** 2) return i;
    }
    return null;
  }
  // advance one ship by dtH hours (1) at time t. ship: {x,y,dmg,type,route:[{x,y}],wp,holdUntil,done,sunk,arrT,hitR}
  function stepShip(sh, t, src, dtH) {
    if (sh.done || sh.sunk) return;
    const T = TYPES[sh.type];
    const [wu, wv] = windAt(src, t, sh.x, sh.y), w = Math.hypot(wu, wv);
    let vx = 0, vy = 0, dmgMul = 1, spd = 0;
    const holding = t < sh.holdUntil;
    const tgt = sh.route[sh.wp];
    let hx = 0, hy = 0;
    if (tgt) { const dx = tgt.x - sh.x, dy = tgt.y - sh.y, d = Math.hypot(dx, dy) || 1e-9; hx = dx / d; hy = dy / d; }
    if (holding) { dmgMul = 0.55; spd = 0; }
    else if (tgt) {
      const along = (wu * hx + wv * hy);   // kt tailwind component
      if (sh.type === 'steamer') {
        spd = T.base + 0.1 * along; spd *= 1 - 0.45 * Math.max(0, Math.min(1, (w - 25) / 35));
      } else {
        const cosT = w > 0.1 ? Math.max(-1, Math.min(1, along / w)) : 0;
        const beta = Math.PI - Math.acos(cosT);   // angle between heading and where wind comes from
        const g = w < 22 ? Math.pow(w / 22, 0.85) : (w < 35 ? 1 : Math.max(0.4, 1 - 0.5 * (w - 35) / 25));
        spd = T.base * sailPolar(beta) * g + 0.7;
      }
      spd = Math.max(0.5, spd);
      vx = hx * spd; vy = hy * spd;
    }
    // leeway/drift, in kt
    vx += 0.03 * wu; vy += 0.03 * wv;
    let nx = sh.x + vx * UH * dtH, ny = sh.y + vy * UH * dtH;
    ny = Math.min(H - 0.5, Math.max(0.5, ny)); nx = Math.min(W - 0.3, Math.max(0.3, nx));
    if (tgt && !holding) {   // arrive at waypoint without overshoot
      const dx = tgt.x - sh.x, dy = tgt.y - sh.y;
      if (Math.hypot(dx, dy) <= spd * UH * dtH + 1e-6) { nx = tgt.x; ny = tgt.y; sh.wp++; if (sh.wp >= sh.route.length) { sh.done = true; sh.arrT = t + dtH; } }
    }
    const land = inLand(sh.islands, nx, ny, 0.05);
    if (land && !land.dest) { /* drifted onto rocks */ sh.dmg += 25 * dtH; } else { sh.x = nx; sh.y = ny; }
    if (w > 40) { const k = (w - 40) / 8; sh.dmg += dtH * 0.95 * k * k * T.hull * dmgMul; }
    if (sh.dmg >= 100) { sh.dmg = 100; sh.sunk = true; }
  }
  function cloneShip(s) { return { id: s.id, type: s.type, x: s.x, y: s.y, dmg: s.dmg, route: s.route, wp: s.wp, holdUntil: s.holdUntil, done: s.done, sunk: s.sunk, arrT: s.arrT, islands: s.islands, name: s.name, from: s.from, to: s.to, par: s.par }; }
  // simulate to hour tEnd; returns {ship, path:[x,y per hour]}
  function simShip(sh0, t0, tEnd, src, recordPath) {
    const sh = cloneShip(sh0), path = recordPath ? [[sh.x, sh.y]] : null;
    for (let t = t0; t < tEnd && !sh.done && !sh.sunk; t++) { stepShip(sh, t, src, 1); if (path) path.push([sh.x, sh.y, sh.dmg]); }
    return { ship: sh, path };
  }
  function scoreShip(sh, spec) {
    if (sh.sunk || !sh.done) return 0;
    const cond = 1 - sh.dmg / 100 * 0.7;
    const tf = Math.max(0.45, Math.min(1.35, 1 + (sh.par - sh.arrT) / sh.par * 0.9));
    return Math.round(1000 * TYPES[sh.type].value * cond * tf);
  }
  function maxScore(sh) { return Math.round(1000 * TYPES[sh.type].value * 1.0); }
  function routeLen(from, route, wp) { let l = 0, x = from.x, y = from.y; for (let i = wp; i < route.length; i++) { l += Math.hypot(route[i].x - x, route[i].y - y); x = route[i].x; y = route[i].y; } return l; }

  // straight route a->b with detour waypoints around islands in the way
  function autoRoute(islands, a, b, depth) {
    depth = depth || 0;
    const hit = segHitsLand(islands, a.x, a.y, b.x, b.y, 0.9);
    if (!hit || depth > 4) return [b];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1, nx = -dy / d, ny = dx / d, off = hit.r + 1.6;
    let best = null;
    for (const sgn of [1, -1]) {
      const m = { x: hit.x + nx * off * sgn, y: Math.min(H - 1, Math.max(1, hit.y + ny * off * sgn)) };
      if (inLand(islands, m.x, m.y, 0.9)) continue;
      const r = autoRoute(islands, a, m, depth + 1).concat(autoRoute(islands, m, b, depth + 1));
      const len = routeLen(a, r, 0);
      if (!best || len < best.len) best = { r, len };
    }
    return best ? best.r : [b];
  }
  function rng(seed) { let s = seed >>> 0 || 1; return function () { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
  const ISL = (x, y, r, name, port) => ({ x, y, r, name, port });
  const LEVELS = [
    { id: 1, name: 'Maiden Voyage', seed: 3, days: 10, aims: [[0,.5,14],[0,.2,-9]], blurb: 'One steamer, one ocean crossing. Learn to read the chart.',
      islands: [ISL(5, 22, 1.4, 'Port Alder', 1), ISL(58, 10, 1.4, 'Cape Wren', 1), ISL(24, 16, 2.2), ISL(40, 22, 1.6), ISL(32, 7, 1.3)],
      ships: [{ type: 'steamer', name: 'Marigold', from: 0, to: 1 }] },
    { id: 2, name: 'Two Cargoes', seed: 3, days: 10, aims: [[0,.4,14],[1,.55,13],[0,.75,-10]], blurb: 'Two steamers, opposite directions, and a storm that may or may not form.',
      islands: [ISL(5, 8, 1.4, 'Hollow Bay', 1), ISL(58, 24, 1.4, 'Saltmere', 1), ISL(30, 26, 1.8, 'Port Quill', 1), ISL(30, 5, 1.5), ISL(46, 14, 2.4), ISL(16, 17, 1.7)],
      ships: [{ type: 'steamer', name: 'Dunlin', from: 0, to: 1 }, { type: 'steamer', name: 'Corvid', from: 1, to: 2 }] },
    { id: 3, name: 'Under Sail', seed: 5, days: 11, aims: [[0,.4,15],[0,.7,14],[1,.5,13]], blurb: 'A clipper joins you. Wind is her engine: beam reaches are heaven, headwinds are purgatory.',
      islands: [ISL(5, 16, 1.5, 'Westmouth', 1), ISL(58, 15, 1.5, 'Eastering', 1), ISL(31, 6, 1.9, 'Sable Isle', 1), ISL(24, 24, 2.0), ISL(44, 20, 1.7), ISL(14, 5, 1.2)],
      ships: [{ type: 'clipper', name: 'Silver Gull', from: 0, to: 1 }, { type: 'steamer', name: 'Barnacle', from: 1, to: 2 }] },
    { id: 4, name: 'Roaring Latitudes', seed: 31, days: 12, aims: [[0,.35,14],[1,.5,15],[2,.45,14],[0,.7,15]], blurb: 'Three ships and four chances of a gale. Heave to, or run for it?',
      islands: [ISL(4, 6, 1.4, 'Fogbank', 1), ISL(59, 27, 1.4, 'Nine Elms', 1), ISL(6, 26, 1.4, 'Cape Dunmore', 1), ISL(58, 5, 1.4, 'Highwater', 1), ISL(31, 16, 2.6), ISL(18, 12, 1.5), ISL(45, 24, 1.4), ISL(46, 9, 1.5)],
      ships: [{ type: 'clipper', name: 'Zephyr', from: 0, to: 1 }, { type: 'steamer', name: 'Ironside', from: 3, to: 2 }, { type: 'clipper', name: 'Kestrel', from: 2, to: 3 }] },
    { id: 5, name: 'The Long Convoy', seed: 47, days: 13, aims: [[0,.4,14],[1,.45,16],[2,.5,14],[3,.4,15],[1,.75,14]], blurb: 'Four ships, five storms, thirteen days. Everything you have learned.',
      islands: [ISL(4, 16, 1.5, 'Haven', 1), ISL(59, 8, 1.4, 'Far Quay', 1), ISL(59, 25, 1.4, 'Lantern Point', 1), ISL(31, 4, 1.4, 'North Rock', 1), ISL(31, 28, 1.4, 'South Rock', 1), ISL(20, 16, 2.0), ISL(40, 17, 2.4), ISL(30, 14, 1.2)],
      ships: [{ type: 'steamer', name: 'Atlas', from: 0, to: 1 }, { type: 'clipper', name: 'Wren', from: 0, to: 2 }, { type: 'clipper', name: 'Sparrow', from: 3, to: 4 }, { type: 'steamer', name: 'Anchor', from: 2, to: 0 }] },
  ];
  function buildLevel(L, seedOverride) {
    const islands = L.islands.map(i => ({ ...i }));
    const ports = islands.filter(i => i.port);
    const ships = L.ships.map((s, i) => {
      const a = ports[s.from], b = ports[s.to];
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const start = { x: a.x + Math.cos(ang) * (a.r + 0.5), y: a.y + Math.sin(ang) * (a.r + 0.5) };
      const dest = { x: b.x - Math.cos(ang) * (b.r + 0.5), y: b.y - Math.sin(ang) * (b.r + 0.5), dest: true };
      const nominal = TYPES[s.type].base * (s.type === 'clipper' ? 0.75 : 1.0);
      const par = Math.hypot(dest.x - start.x, dest.y - start.y) / (nominal * UH) * 1.1;
      return { id: i, type: s.type, name: s.name, from: a.name, to: b.name, x: start.x, y: start.y, dmg: 0, route: autoRoute(islands.filter(i => i !== a && i !== b), start, dest), wp: 0, holdUntil: 0, done: false, sunk: false, arrT: 0, islands, par };
    });
    for (const s of ships) for (const i of islands) if (i.port && i.name === s.to) i.dest = false;
    const r = rng((seedOverride || L.seed) * 31 + 7), events = [];
    for (const [si, f, amp] of (L.aims || [])) {
      const sh = ships[si], T = sh.par / 1.1 / 24;   // nominal days
      const route = [{ x: sh.x, y: sh.y }].concat(sh.route); let tot = 0; for (let i = 1; i < route.length; i++) tot += Math.hypot(route[i].x - route[i - 1].x, route[i].y - route[i - 1].y);
      let d = f * tot, px = sh.x, py = sh.y;
      for (let i = 1; i < route.length; i++) { const sl = Math.hypot(route[i].x - route[i - 1].x, route[i].y - route[i - 1].y); if (d <= sl) { const a = d / sl; px = route[i - 1].x + (route[i].x - route[i - 1].x) * a; py = route[i - 1].y + (route[i].y - route[i - 1].y) * a; break; } d -= sl; }
      const t0 = Math.max(0.3, f * T - 0.9);
      events.push({ t0, x: Math.min(58, Math.max(6, px + (r() - 0.5) * 3)), y: Math.min(27, Math.max(5, py + (r() - 0.5) * 5)), amp, sg: 3 + r() });
    }
    events.sort((a, b) => a.t0 - b.t0);
    return { islands, ships, seed: seedOverride || L.seed, days: L.days, events };
  }
  const api = { KT, UH, W, H, TYPES, LEVELS, buildLevel, autoRoute, stepShip, simShip, cloneShip, scoreShip, maxScore, windAt, segHitsLand, inLand, routeLen };
  if (typeof module !== 'undefined') module.exports = api; else root.IsoShip = api;
})(typeof self !== 'undefined' ? self : this);
