// Autopilot: drives the player car to the current objective. Powers the title-screen attract mode
// and the headless balance bot (tools/bot.mjs).
import { followField } from './drive.js';

export class Autopilot {
  constructor({ drift = false } = {}) { this.mem = {}; this.drift = drift; }
  input(sim, dt) {
    const goal = sim.objective;
    const field = sim.objectiveField;
    if (!goal || !field) return { throttle: 0.3, steer: 0 };
    const cmd = followField(sim.player, sim.city, field, goal, this.mem, dt, { directRange: 90, cornerSpeed: 230, stopAtGoal: true, drift: this.drift });
    return cmd;
  }
}
