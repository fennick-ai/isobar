importScripts('sim.js', 'weather.js');
let wx = null;
onmessage = (e) => {
  const m = e.data;
  if (m.cmd === 'init') {
    wx = new IsoWeather.Weather(m.seed, m.days, m.events);
    postMessage({ cmd: 'truth', nf: wx.nf, u: wx.u, v: wx.v, psi: wx.psi }, [wx.u.buffer, wx.v.buffer, wx.psi.buffer]);
  } else if (m.cmd === 'forecast') {
    const f = wx.forecast(m.T, m.L, m.n, m.amp);
    const tr = []; f.members.forEach(x => { tr.push(x.u.buffer, x.v.buffer, x.psi.buffer); });
    postMessage({ cmd: 'forecast', id: m.id, T: f.T, nf: f.nf, members: f.members }, tr);
  }
};
