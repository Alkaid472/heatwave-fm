// Arcade top-down car: grip-based handling, handbrake drifts, tile collisions and car-to-car bumps.
import { T, TILE } from '../world/city.js';
import { clamp } from '../core/math.js';

const SURFACE_DRAG = { [T.ROAD]: 0, [T.PARK]: 1.1, [T.SAND]: 1.5 };

export class Car {
  constructor(x, y, angle = 0, spec = {}) {
    this.x = x; this.y = y; this.a = angle;
    this.vx = 0; this.vy = 0;
    this.r = spec.r ?? 14;
    this.maxSpeed = spec.maxSpeed ?? 430;
    this.accel = spec.accel ?? 400;
    this.brake = spec.brake ?? 760;
    this.turnRate = spec.turnRate ?? 3.1;
    this.grip = spec.grip ?? 9;
    this.lateral = 0; // signed sideways speed, used for drift detection and smoke
    this.lastImpact = 0;
    this.surface = T.ROAD;
  }
  get speed() { return Math.hypot(this.vx, this.vy); }
  get forwardSpeed() { return this.vx * Math.cos(this.a) + this.vy * Math.sin(this.a); }

  update(dt, input, city) {
    const fx = Math.cos(this.a), fy = Math.sin(this.a);
    const rx = -fy, ry = fx;
    let vf = this.vx * fx + this.vy * fy;
    let vl = this.vx * rx + this.vy * ry;
    const thr = clamp(input.throttle || 0, -1, 1);
    const steer = clamp(input.steer || 0, -1, 1);
    const hb = !!input.handbrake;

    if (thr > 0) { if (vf < this.maxSpeed) vf += this.accel * thr * dt; }
    else if (thr < 0) {
      if (vf > 15) vf = Math.max(0, vf - this.brake * -thr * dt);
      else if (vf > -this.maxSpeed * 0.35) vf += this.accel * 0.6 * thr * dt;
    }
    const drag = 0.55 + (SURFACE_DRAG[this.surface] ?? 0) + (hb ? 0.9 : 0);
    vf -= vf * drag * dt;
    if (thr === 0 && Math.abs(vf) < 6) vf = 0;
    const grip = hb ? 1.6 : this.grip * (Math.abs(steer) > 0.5 && Math.abs(vf) > 330 ? 0.55 : 1);
    vl *= Math.exp(-grip * dt);
    this.lateral = vl;

    const turnScale = clamp(Math.abs(vf) / 140, 0, 1) * Math.sign(vf || 1);
    this.a += steer * this.turnRate * (hb ? 1.35 : 1) * turnScale * dt;

    this.vx = fx * vf + rx * vl;
    this.vy = fy * vf + ry * vl;
    this.x += this.vx * dt;
    this.y += this.vy * dt;
    this.lastImpact = collideTiles(this, city);
    const tx = Math.floor(this.x / TILE), ty = Math.floor(this.y / TILE);
    this.surface = city.get(tx, ty);
  }
}

export function collideTiles(car, city) {
  let impact = 0;
  const r = car.r;
  const x0 = Math.floor((car.x - r) / TILE), x1 = Math.floor((car.x + r) / TILE);
  const y0 = Math.floor((car.y - r) / TILE), y1 = Math.floor((car.y + r) / TILE);
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) {
      const t = city.get(tx, ty);
      if (t === T.ROAD || t === T.PARK || t === T.SAND) continue;
      const cx = clamp(car.x, tx * TILE, (tx + 1) * TILE);
      const cy = clamp(car.y, ty * TILE, (ty + 1) * TILE);
      let nx = car.x - cx, ny = car.y - cy;
      let d = Math.hypot(nx, ny);
      if (d >= r) continue;
      if (d < 1e-6) { nx = 0; ny = -1; d = 0; } else { nx /= d; ny /= d; }
      car.x += nx * (r - d); car.y += ny * (r - d);
      const vn = car.vx * nx + car.vy * ny;
      if (vn < 0) {
        car.vx -= 1.3 * vn * nx; car.vy -= 1.3 * vn * ny;
        car.vx *= 0.92; car.vy *= 0.92;
        impact = Math.max(impact, -vn);
      }
    }
  }
  return impact;
}

export function collideCars(a, b, massA = 1, massB = 1) {
  const dx = b.x - a.x, dy = b.y - a.y;
  const d = Math.hypot(dx, dy), min = a.r + b.r;
  if (d >= min || d < 1e-6) return 0;
  const nx = dx / d, ny = dy / d, overlap = min - d;
  const tm = massA + massB;
  a.x -= nx * overlap * (massB / tm); a.y -= ny * overlap * (massB / tm);
  b.x += nx * overlap * (massA / tm); b.y += ny * overlap * (massA / tm);
  const rel = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
  if (rel >= 0) return 0;
  const j = (-(1.4) * rel) / (1 / massA + 1 / massB);
  a.vx -= (j / massA) * nx; a.vy -= (j / massA) * ny;
  b.vx += (j / massB) * nx; b.vy += (j / massB) * ny;
  return -rel;
}
