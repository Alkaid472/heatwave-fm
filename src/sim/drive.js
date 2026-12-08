// Shared "AI driver" used by police, the attract-mode autopilot and the headless test bot.
import { angleDiff, clamp } from '../core/math.js';
import { nextWaypoint } from '../world/pathing.js';

export function steerToward(car, tx, ty, opts = {}) {
  const want = Math.atan2(ty - car.y, tx - car.x);
  const diff = angleDiff(car.a, want);
  const steer = clamp(diff * 2.6, -1, 1);
  let throttle = opts.cruise ?? 1;
  const corner = opts.cornerSpeed ?? 190;
  if (opts.drift && Math.abs(diff) > 0.8 && car.speed > 240) return { steer, throttle: 0.6, handbrake: true };
  if (Math.abs(diff) > 1.0 && car.speed > corner) throttle = -0.7;
  else if (Math.abs(diff) > 0.45 && car.speed > corner + 90) throttle = -0.4;
  return { steer, throttle, handbrake: false };
}

// follow a flow field; handles getting stuck against walls by reversing for a moment
export function followField(car, city, field, goal, mem, dt, opts = {}) {
  mem.stuck ??= 0; mem.reverse ??= 0;
  if (mem.reverse > 0) {
    mem.reverse -= dt;
    return { steer: mem.revSteer, throttle: -1, handbrake: false };
  }
  if (car.speed < 25) mem.stuck += dt; else mem.stuck = Math.max(0, mem.stuck - dt * 2);
  if (mem.stuck > 1.1) { mem.stuck = 0; mem.reverse = 0.7; mem.revSteer = (mem.flip = !mem.flip) ? 1 : -1; }
  const near = Math.hypot(goal.x - car.x, goal.y - car.y) < (opts.directRange ?? 120);
  const wp = near ? goal : nextWaypoint(city, field, car.x, car.y) || goal;
  const cmd = steerToward(car, wp.x, wp.y, opts);
  if (near && opts.stopAtGoal) cmd.throttle = car.speed > 190 ? -1 : 0.6;
  return cmd;
}
