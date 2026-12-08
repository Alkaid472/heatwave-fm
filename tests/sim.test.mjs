import test from 'node:test';
import assert from 'node:assert/strict';
import { Sim } from '../src/sim/sim.js';
import { Autopilot } from '../src/sim/autopilot.js';
import { Car } from '../src/sim/car.js';
import { generateCity, TILE } from '../src/world/city.js';
import pack from '../src/data/pack.js';

function playNight(seed, night = 240) {
  const sim = new Sim({ seed, content: pack, night });
  const ap = new Autopilot();
  const types = {};
  while (!sim.over) { sim.step(1 / 60, ap.input(sim, 1 / 60)); for (const e of sim.drain()) types[e.type] = (types[e.type] || 0) + 1; }
  return { sum: sim.summary(), types };
}

test('a night is deterministic for a seed and inputs (replays are exact)', () => {
  assert.deepEqual(playNight('replay', 90), playNight('replay', 90));
});

test('the autopilot can complete deliveries on many cities (jobs are reachable in time)', () => {
  let jobs = 0, failed = 0;
  for (let i = 0; i < 12; i++) { const { sum } = playNight('balance-' + i); jobs += sum.jobs; failed += sum.failed; }
  assert.ok(jobs / 12 >= 4, `avg jobs ${jobs / 12}`);
  assert.ok(failed < jobs, `failed ${failed} vs done ${jobs}`);
});

test('a night emits the events the radio show needs', () => {
  const { types } = playNight('events', 200);
  for (const t of ['night_start', 'job_queued', 'job_offer', 'job_start', 'job_complete', 'heat_up', 'night_end']) assert.ok(types[t] > 0, t);
});

test('cars never end up inside buildings, even when driven into walls at full speed', () => {
  const city = generateCity('walls');
  const car = new Car(city.spawn.x, city.spawn.y, 0);
  for (let k = 0; k < 4; k++) {
    car.a = (k * Math.PI) / 2;
    for (let i = 0; i < 400; i++) {
      car.update(1 / 60, { throttle: 1, steer: i % 120 < 30 ? 1 : 0 }, city);
      const t = city.get(Math.floor(car.x / TILE), Math.floor(car.y / TILE));
      assert.ok(t === 0 || t === 2 || t === 3, `car centre in solid tile ${t}`);
    }
  }
});

test('handbrake turns grip into a drift', () => {
  const city = { get: () => 0 }; // an endless car park
  const run = (hb) => {
    const car = new Car(5000, 5000, 0); car.vx = 380;
    let maxLat = 0;
    for (let i = 0; i < 20; i++) { car.update(1 / 60, { throttle: 1, steer: 1, handbrake: hb }, city); maxLat = Math.max(maxLat, Math.abs(car.lateral)); }
    return maxLat;
  };
  assert.ok(run(true) > run(false) * 1.5);
});

test('getting boxed in by police busts you and costs 30% of your cash', () => {
  const sim = new Sim({ seed: 'bust', content: pack });
  sim.cash = 1000; sim.setStars(2, 'test'); sim.drain();
  for (let i = 0; i < 60 * 8 && sim.busts === 0; i++) {
    // park the player and teleport a cruiser next to it
    if (sim.police.length === 0) sim.spawnPolice();
    const c = sim.police[0]; c.x = sim.player.x + 30; c.y = sim.player.y; c.vx = c.vy = 0;
    sim.step(1 / 60, { throttle: 0, steer: 0 });
  }
  const ev = sim.drain().find((e) => e.type === 'busted');
  assert.ok(ev, 'busted event');
  assert.equal(ev.lost, 300);
  assert.equal(sim.cash, 700);
  assert.equal(sim.stars, 0);
});
