// The deterministic game simulation. No DOM, no network: it takes inputs and emits events.
// The browser renders it, the AI director narrates its events, and tests/bots run it headless.
import { Rng } from '../core/rng.js';
import { dist, clamp } from '../core/math.js';
import { generateCity, TILE, T } from '../world/city.js';
import { flowField, tileDistance } from '../world/pathing.js';
import { Car, collideCars } from './car.js';
import { followField } from './drive.js';

export const NIGHT_SECONDS = 240;
export const MAX_BUSTS = 3;
const PICKUP_RADIUS = 46;
const BUST_TIME = 2.4;

export class Sim {
  constructor({ seed = 'heatwave', content, night = NIGHT_SECONDS, traffic = 16 } = {}) {
    this.seed = String(seed);
    this.content = content;
    this.city = generateCity(this.seed);
    this.rng = new Rng('night:' + this.seed);
    this.night = night;
    const s = this.city.spawn;
    this.player = new Car(s.x, s.y, 0, { maxSpeed: 440 });
    this.police = [];
    this.traffic = [];
    this.t = 0; this.cash = 0; this.stars = 0; this.busts = 0;
    this.jobsDone = 0; this.jobsFailed = 0; this.bestDrift = 0; this.nearMisses = 0;
    this.bust = 0; this.cool = 0; this.rammed = 0; this.sprayCd = 0;
    this.drift = { time: 0, score: 0, off: 0 };
    this.events = [];
    this.over = false;
    this.fieldToPlayer = null; this.fieldTimer = 0;
    this.job = null; this.nextJob = null; this.jobDelay = 0;
    for (let i = 0; i < traffic; i++) this.spawnCivilian();
    this.emit('night_start', {});
    this.nextJob = this.makeJob(this.player);
    this.emit('job_queued', { job: this.nextJob });
    this.jobDelay = 2.0;
  }

  emit(type, data) { this.events.push({ type, t: this.t, ...data }); }
  drain() { const e = this.events; this.events = []; return e; }
  get clock() { return 22 * 60 + (this.t / this.night) * 6 * 60; } // minutes after midnight-ish, 22:00 -> 04:00
  districtName(x, y) { return this.content.districts[this.city.district(x, y)].name; }

  makeJob(from) {
    const { city, rng } = this;
    const pick = (minD, maxD, origin) => {
      for (let i = 0; i < 80; i++) {
        const t = rng.pick(city.curbTiles);
        const p = { x: (t.x + 0.5) * TILE, y: (t.y + 0.5) * TILE };
        const d = dist(p, origin);
        if (d >= minD && d <= maxD) return p;
      }
      const t = rng.pick(city.curbTiles);
      return { x: (t.x + 0.5) * TILE, y: (t.y + 0.5) * TILE };
    };
    const a = pick(450, 1400, from);
    const b = pick(1100, 2500, a);
    const field = flowField(city, Math.floor(b.x / TILE), Math.floor(b.y / TILE));
    const tiles = Math.max(8, tileDistance(field, city, a.x, a.y));
    const cargoIdx = rng.int(0, this.content.cargo.length - 1);
    const clientIdx = rng.int(0, this.content.clients.length - 1);
    const cargo = this.content.cargo[cargoIdx];
    return {
      id: (this.jobSerial = (this.jobSerial || 0) + 1),
      from: a, to: b, field,
      cargo: cargo.name, risk: clamp(cargo.risk | 0, 1, 3), client: this.content.clients[clientIdx].name,
      fromDistrict: this.districtName(a.x, a.y), toDistrict: this.districtName(b.x, b.y),
      limit: Math.round((tiles * TILE) / 285 + 14),
      reward: Math.round((260 + tiles * 11 + cargo.risk * 140) / 10) * 10,
      phase: 'pickup', timeLeft: 0,
      pickupField: null,
    };
  }

  activateNextJob() {
    this.job = this.nextJob;
    this.job.pickupField = flowField(this.city, Math.floor(this.job.from.x / TILE), Math.floor(this.job.from.y / TILE));
    this.emit('job_offer', { job: this.job });
    this.nextJob = this.makeJob(this.job.to);
    this.emit('job_queued', { job: this.nextJob });
  }

  get objective() {
    if (!this.job) return null;
    return this.job.phase === 'pickup' ? this.job.from : this.job.to;
  }
  get objectiveField() {
    if (!this.job) return null;
    return this.job.phase === 'pickup' ? this.job.pickupField : this.job.field;
  }

  setStars(n, why) {
    n = clamp(n, 0, 5);
    if (n === this.stars) return;
    const up = n > this.stars;
    this.stars = n;
    this.cool = 0;
    if (up) this.emit('heat_up', { stars: n, why });
    else if (n === 0) this.emit('heat_lost', { why });
    else this.emit('heat_down', { stars: n });
  }

  step(dt, input = {}) {
    if (this.over) return;
    this.t += dt;
    const p = this.player;
    p.update(dt, input, this.city);
    if (p.lastImpact > 160) this.emit('crash', { impact: p.lastImpact });

    this.updateJob(dt);
    this.updateDrift(dt);
    this.updateTraffic(dt);
    this.updatePolice(dt);
    this.updateHeat(dt);

    if (this.t >= this.night) {
      this.over = true;
      if (this.job && this.job.phase === 'dropoff') this.jobsFailed++;
      this.emit('night_end', { cash: this.cash, jobs: this.jobsDone, busts: this.busts });
    }
  }

  updateJob(dt) {
    const p = this.player;
    if (!this.job) {
      this.jobDelay -= dt;
      if (this.jobDelay <= 0) this.activateNextJob();
      return;
    }
    const j = this.job;
    if (j.phase === 'pickup') {
      if (dist(p, j.from) < PICKUP_RADIUS && p.speed < 230) {
        j.phase = 'dropoff'; j.timeLeft = j.limit;
        this.emit('job_start', { job: j });
        if (this.stars < j.risk) this.setStars(j.risk, 'cargo');
      }
    } else if (j.phase === 'dropoff') {
      j.timeLeft -= dt;
      if (dist(p, j.to) < PICKUP_RADIUS && p.speed < 230) {
        const bonus = Math.round(Math.max(0, j.timeLeft) * 12);
        const pay = j.reward + bonus;
        this.cash += pay; this.jobsDone++;
        this.emit('job_complete', { job: j, pay, bonus });
        if (this.stars > 0) this.setStars(this.stars - 1, 'delivered');
        this.job = null; this.jobDelay = 1.5;
      } else if (j.timeLeft <= 0) {
        this.jobsFailed++;
        this.emit('job_failed', { job: j });
        this.job = null; this.jobDelay = 2.5;
      }
    }
  }

  updateDrift(dt) {
    const p = this.player, d = this.drift;
    if (Math.abs(p.lateral) > 105 && p.speed > 160) {
      d.time += dt; d.score += Math.abs(p.lateral) * dt * 0.12; d.off = 0;
    } else if (d.time > 0) {
      d.off += dt;
      if (d.off > 0.35) {
        if (d.time > 0.9) {
          const amount = Math.round(d.score * (1 + this.stars * 0.25));
          this.cash += amount; this.bestDrift = Math.max(this.bestDrift, d.time);
          this.emit('drift', { amount, seconds: +d.time.toFixed(1) });
        }
        d.time = 0; d.score = 0; d.off = 0;
      }
    }
  }

  // --- civilians: kinematic cars that follow the street grid ---
  spawnCivilian(awayFrom) {
    const { city, rng } = this;
    for (let i = 0; i < 40; i++) {
      const t = rng.pick(city.roadTiles);
      const x = (t.x + 0.5) * TILE, y = (t.y + 0.5) * TILE;
      if (awayFrom && Math.hypot(x - awayFrom.x, y - awayFrom.y) < 700) continue;
      if (Math.hypot(x - city.spawn.x, y - city.spawn.y) < 150) continue;
      const c = new Car(x, y, 0, { r: 13 });
      c.tx = t.x; c.ty = t.y; c.dir = rng.int(0, 3); c.speedT = rng.range(95, 150); c.stun = 0; c.hue = rng.int(0, 359); c.nearCd = 0;
      this.chooseCivTarget(c);
      this.traffic.push(c);
      return c;
    }
  }
  chooseCivTarget(c) {
    const dirs = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    const opts = [];
    for (let k = 0; k < 4; k++) {
      if (k === (c.dir + 2) % 4) continue;
      const [dx, dy] = dirs[k];
      if (this.city.get(c.tx + dx, c.ty + dy) === T.ROAD) opts.push(k);
    }
    // prefer going straight
    if (opts.includes(c.dir) && this.rng.chance(0.7)) c.dir = c.dir;
    else if (opts.length) c.dir = this.rng.pick(opts);
    else c.dir = (c.dir + 2) % 4;
    c.tx += dirs[c.dir][0]; c.ty += dirs[c.dir][1];
  }
  updateTraffic(dt) {
    const p = this.player;
    for (const c of this.traffic) {
      c.nearCd = Math.max(0, c.nearCd - dt);
      const gx = (c.tx + 0.5) * TILE, gy = (c.ty + 0.5) * TILE;
      if (c.stun > 0) {
        c.stun -= dt; c.x += c.vx * dt; c.vy *= 0.9; c.vx *= 0.9; c.y += c.vy * dt;
      } else {
        const dx = gx - c.x, dy = gy - c.y, d = Math.hypot(dx, dy);
        if (d < 6) { this.chooseCivTarget(c); continue; }
        c.vx = (dx / d) * c.speedT; c.vy = (dy / d) * c.speedT;
        c.x += c.vx * dt; c.y += c.vy * dt;
        const want = Math.atan2(dy, dx);
        c.a += Math.atan2(Math.sin(want - c.a), Math.cos(want - c.a)) * Math.min(1, dt * 8);
      }
      const hit = collideCars(p, c, 1, 0.7);
      if (hit > 40) { c.stun = 1.4; if (hit > 160) this.emit('crash', { impact: hit, civilian: true }); }
      this.nearMiss(c, false);
      if (Math.hypot(c.x - p.x, c.y - p.y) > 2200) c.dead = true; // recycled near the player below
    }
    const before = this.traffic.length;
    this.traffic = this.traffic.filter((c) => !c.dead);
    for (let i = this.traffic.length; i < before; i++) this.spawnCivilianNear();
  }
  spawnCivilianNear() {
    const { city, rng, player: p } = this;
    for (let i = 0; i < 60; i++) {
      const t = rng.pick(city.roadTiles);
      const x = (t.x + 0.5) * TILE, y = (t.y + 0.5) * TILE, d = Math.hypot(x - p.x, y - p.y);
      if (d > 750 && d < 1500) {
        const c = new Car(x, y, 0, { r: 13 });
        c.tx = t.x; c.ty = t.y; c.dir = rng.int(0, 3); c.speedT = rng.range(95, 150); c.stun = 0; c.hue = rng.int(0, 359); c.nearCd = 0;
        this.chooseCivTarget(c); this.traffic.push(c); return;
      }
    }
  }

  nearMiss(other, isPolice) {
    const p = this.player;
    const d = Math.hypot(other.x - p.x, other.y - p.y) - other.r - p.r;
    if (other.nearCd <= 0 && p.speed > 250 && d > 1 && d < 14) {
      other.nearCd = 4;
      const amount = isPolice ? 60 : 20;
      this.cash += amount; this.nearMisses++;
      this.emit('near_miss', { amount, police: isPolice });
    }
  }

  // --- police ---
  updatePolice(dt) {
    const p = this.player;
    const want = this.stars === 0 ? 0 : Math.min(6, this.stars + (this.stars >= 4 ? 1 : 0));
    const active = this.police.filter((c) => !c.leaving);
    if (active.length < want) {
      this.spawnTimer = (this.spawnTimer || 0) - dt;
      if (this.spawnTimer <= 0) { this.spawnPolice(); this.spawnTimer = 1.6; }
    } else if (active.length > want) {
      active.slice(want).forEach((c) => (c.leaving = true));
    }
    this.fieldTimer -= dt;
    if (this.fieldTimer <= 0 || !this.fieldToPlayer) {
      this.fieldToPlayer = flowField(this.city, Math.floor(p.x / TILE), Math.floor(p.y / TILE));
      this.fieldTimer = 0.35;
    }
    let close = false;
    for (const c of this.police) {
      c.nearCd = Math.max(0, c.nearCd - dt);
      c.maxSpeed = 320 + this.stars * 22;
      let cmd;
      if (c.leaving) {
        cmd = { steer: Math.sin(this.t + c.seed) * 0.4, throttle: 0.7 };
      } else {
        cmd = followField(c, this.city, this.fieldToPlayer, p, c.mem, dt, { directRange: 170, cornerSpeed: 210 });
      }
      c.update(dt, cmd, this.city);
      const hit = collideCars(p, c, 1, 1.3);
      if (hit > 120 && !c.leaving) {
        this.rammed -= dt;
        if (this.rammed <= 0 && this.stars > 0 && this.stars < 5 && hit > 220) { this.setStars(this.stars + 1, 'ram'); this.rammed = 5; }
      }
      const d = Math.hypot(c.x - p.x, c.y - p.y);
      if (!c.leaving && d < 330) close = true;
      if (!c.leaving && d < p.r + c.r + 12 && p.speed < 60) this.bust += dt * (this.police.length > 1 ? 1.3 : 1);
      if (!c.leaving) this.nearMiss(c, true);
    }
    for (let i = 0; i < this.police.length; i++)
      for (let k = i + 1; k < this.police.length; k++) collideCars(this.police[i], this.police[k]);
    this.police = this.police.filter((c) => !(c.leaving && Math.hypot(c.x - p.x, c.y - p.y) > 900) && !(this.stars === 0 && Math.hypot(c.x - p.x, c.y - p.y) > 900));
    if (this.stars === 0) this.police.forEach((c) => (c.leaving = true));
    this.policeClose = close;
    if (this.bust > 0 && !this.police.some((c) => !c.leaving && Math.hypot(c.x - p.x, c.y - p.y) < p.r + c.r + 14)) this.bust = Math.max(0, this.bust - dt * 0.8);
    if (this.bust >= BUST_TIME) this.busted();
  }
  spawnPolice() {
    const { city, rng, player: p } = this;
    for (let i = 0; i < 80; i++) {
      const t = rng.pick(city.roadTiles);
      const x = (t.x + 0.5) * TILE, y = (t.y + 0.5) * TILE, d = Math.hypot(x - p.x, y - p.y);
      if (d > 650 && d < 1150) {
        const c = new Car(x, y, Math.atan2(p.y - y, p.x - x), { maxSpeed: 340, accel: 430, turnRate: 3.0, grip: 10, r: 14 });
        c.mem = {}; c.seed = rng.range(0, 100); c.nearCd = 0; c.leaving = false; c.vx = Math.cos(c.a) * 150; c.vy = Math.sin(c.a) * 150;
        this.police.push(c); return;
      }
    }
  }
  busted() {
    const lost = Math.round(this.cash * 0.3);
    this.cash -= lost; this.busts++; this.bust = 0;
    if (this.job && this.job.phase === 'dropoff') { this.jobsFailed++; this.emit('job_failed', { job: this.job, busted: true }); this.job = null; this.jobDelay = 3; }
    this.emit('busted', { lost, busts: this.busts });
    this.stars = 0; this.police = [];
    const s = this.city.spawn; const p = this.player;
    p.x = s.x; p.y = s.y; p.vx = p.vy = 0; p.a = 0;
    this.fieldToPlayer = null;
    if (this.busts >= MAX_BUSTS) { this.over = true; this.emit('night_end', { cash: this.cash, jobs: this.jobsDone, busts: this.busts, early: true }); }
  }

  updateHeat(dt) {
    const p = this.player;
    this.sprayCd = Math.max(0, this.sprayCd - dt);
    for (const s of this.city.shops) {
      if (this.sprayCd <= 0 && Math.hypot(s.x - p.x, s.y - p.y) < 46 && this.stars > 0) {
        const fee = Math.min(this.cash, 150);
        this.cash -= fee; this.sprayCd = 12;
        this.stars = 0; this.cool = 0;
        this.emit('spray', { fee });
        this.emit('heat_lost', { why: 'spray' });
      }
    }
    if (this.stars > 0) {
      if (!this.policeClose) {
        this.cool += dt;
        if (this.cool > 4 + this.stars) this.setStars(this.stars - 1, 'escape');
      } else this.cool = Math.max(0, this.cool - dt * 2);
    }
  }

  summary() {
    return { seed: this.seed, cash: this.cash, jobs: this.jobsDone, failed: this.jobsFailed, busts: this.busts, bestDrift: +this.bestDrift.toFixed(1), nearMisses: this.nearMisses, t: +this.t.toFixed(1) };
  }
}
