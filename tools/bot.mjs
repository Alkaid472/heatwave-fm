// Headless balance bot: plays full seeded nights with the autopilot and prints stats.
// usage: node tools/bot.mjs [nights=20] [--json]
import { Sim } from '../src/sim/sim.js';
import { Autopilot } from '../src/sim/autopilot.js';

const content = (await import('../src/data/pack.js').catch(() => import('../tests/fixtures/content.js'))).default;
const nights = Number(process.argv[2] || 20);
const rows = [];
const t0 = Date.now();
for (let i = 0; i < nights; i++) {
  const sim = new Sim({ seed: 'bot-' + i, content });
  const ap = new Autopilot({ drift: process.argv.includes('--drift') });
  const dt = 1 / 60;
  const counts = {};
  while (!sim.over) {
    sim.step(dt, ap.input(sim, dt));
    for (const e of sim.drain()) counts[e.type] = (counts[e.type] || 0) + 1;
  }
  rows.push({ ...sim.summary(), events: counts });
}
const avg = (k) => rows.reduce((a, r) => a + r[k], 0) / rows.length;
const out = {
  nights, seconds: (Date.now() - t0) / 1000,
  avgCash: Math.round(avg('cash')), avgJobs: +avg('jobs').toFixed(2), avgFailed: +avg('failed').toFixed(2), avgBusts: +avg('busts').toFixed(2),
  bustedOut: rows.filter((r) => r.busts >= 3).length,
};
if (process.argv.includes('--json')) console.log(JSON.stringify({ summary: out, rows }, null, 1));
else { console.table(rows.map(({ events, ...r }) => r)); console.log(out); }
