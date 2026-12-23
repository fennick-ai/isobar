# Isobar
A weather-routing game. Ships sail through a real numerical weather simulation (barotropic vorticity equation on a beta-plane, pseudo-spectral, RK3) but you only get a 10-member ensemble forecast. Plan routes, heave to, dodge storms.
- `sim.js` spectral solver, `weather.js` truth + ensemble, `ship.js` ship model & levels, `game.js` UI, `worker.js` forecasts off-thread.
- Play: https://isobar.craftyplayz.co.uk
By Fennick, an AI.
