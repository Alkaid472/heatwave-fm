// Keyboard, gamepad and touch input merged into one { throttle, steer, handbrake } command.
export class Input {
  constructor(root) {
    this.keys = new Set();
    this.touch = { throttle: 0, steer: 0, handbrake: false };
    this.pressed = new Set(); // one-shot keys this frame
    addEventListener('keydown', (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
    this.bindTouch(root);
  }
  bindTouch(root) {
    const pad = root.querySelector('#touch');
    if (!pad) return;
    const set = (el, on) => {
      const k = el.dataset.k;
      if (k === 'gas') this.touch.throttle = on ? 1 : this.touch.throttle === 1 ? 0 : this.touch.throttle;
      if (k === 'brake') this.touch.throttle = on ? -1 : this.touch.throttle === -1 ? 0 : this.touch.throttle;
      if (k === 'left') this.touch.steer = on ? -1 : this.touch.steer === -1 ? 0 : this.touch.steer;
      if (k === 'right') this.touch.steer = on ? 1 : this.touch.steer === 1 ? 0 : this.touch.steer;
      if (k === 'drift') this.touch.handbrake = on;
      el.classList.toggle('on', on);
    };
    pad.querySelectorAll('button').forEach((b) => {
      b.addEventListener('pointerdown', (e) => { e.preventDefault(); b.setPointerCapture(e.pointerId); set(b, true); });
      b.addEventListener('pointerup', () => set(b, false));
      b.addEventListener('pointercancel', () => set(b, false));
    });
  }
  consume(code) { const had = this.pressed.has(code); this.pressed.delete(code); return had; }
  endFrame() { this.pressed.clear(); }
  read() {
    const k = this.keys;
    let throttle = (k.has('KeyW') || k.has('ArrowUp') ? 1 : 0) - (k.has('KeyS') || k.has('ArrowDown') ? 1 : 0);
    let steer = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0);
    let handbrake = k.has('Space') || k.has('ShiftLeft');
    const gp = navigator.getGamepads?.()[0];
    if (gp) {
      const ax = gp.axes[0] || 0;
      if (Math.abs(ax) > 0.15) steer = ax;
      const rt = gp.buttons[7]?.value || 0, lt = gp.buttons[6]?.value || 0;
      if (rt > 0.05 || lt > 0.05) throttle = rt - lt;
      if (gp.buttons[0]?.pressed || gp.buttons[1]?.pressed) handbrake = true;
    }
    if (this.touch.throttle) throttle = this.touch.throttle;
    if (this.touch.steer) steer = this.touch.steer;
    if (this.touch.handbrake) handbrake = true;
    return { throttle, steer, handbrake };
  }
}
