// Canvas 2D renderer: GTA-2-style top-down city with parallax building heights, neon, headlights,
// skid marks, smoke and screen shake. Reads the simulation; never changes it.
import { TILE, T } from '../world/city.js';
import { clamp, lerp } from '../core/math.js';

const DISTRICT_HUES = [300, 190, 30, 260];

export class Renderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.cam = { x: 0, y: 0, shake: 0 };
    this.skids = [];
    this.particles = [];
    this.popups = [];
    this.time = 0;
    this.sim = null;
  }

  attach(sim) {
    this.sim = sim;
    this.cam.x = sim.player.x; this.cam.y = sim.player.y;
    this.skids = []; this.particles = []; this.popups = [];
    this.minimap = buildMinimap(sim.city);
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight;
    this.canvas.width = Math.round(w * dpr); this.canvas.height = Math.round(h * dpr);
    this.dpr = dpr; this.vw = w; this.vh = h;
    this.zoom = clamp(Math.min(w, h) / 720, 0.62, 1.25);
  }

  popup(text, x, y, color = '#fff') { this.popups.push({ text, x, y, color, t: 0 }); }
  shake(amount) { this.cam.shake = Math.max(this.cam.shake, amount); }

  frame(dt) {
    const { ctx, sim } = this;
    if (!sim) return;
    this.time += dt;
    const p = sim.player;
    // camera: follow with look-ahead
    const lx = p.x + p.vx * 0.42, ly = p.y + p.vy * 0.42;
    this.cam.x = lerp(this.cam.x, lx, clamp(dt * 3.2, 0, 1));
    this.cam.y = lerp(this.cam.y, ly, clamp(dt * 3.2, 0, 1));
    this.cam.shake = Math.max(0, this.cam.shake - dt * 30);
    const sx = (Math.random() - 0.5) * this.cam.shake, sy = (Math.random() - 0.5) * this.cam.shake;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = '#0b0a14';
    ctx.fillRect(0, 0, this.vw, this.vh);
    const z = this.zoom;
    ctx.setTransform(this.dpr * z, 0, 0, this.dpr * z, this.dpr * (this.vw / 2 - (this.cam.x + sx) * z), this.dpr * (this.vh / 2 - (this.cam.y + sy) * z));
    const view = { x0: this.cam.x - this.vw / 2 / z - TILE, y0: this.cam.y - this.vh / 2 / z - TILE, x1: this.cam.x + this.vw / 2 / z + TILE, y1: this.cam.y + this.vh / 2 / z + TILE };
    this.view = view;

    this.drawGround(view);
    this.drawSkids();
    this.drawMarkers();
    this.trackEffects(dt);
    for (const c of sim.traffic) if (inView(c, view)) drawCar(ctx, c, `hsl(${c.hue},55%,48%)`, false, this.time);
    for (const c of sim.police) if (inView(c, view)) drawCar(ctx, c, '#e8ecf5', true, this.time);
    drawCar(ctx, p, '#ff3e9a', false, this.time, true);
    this.drawParticles(dt);
    this.drawBuildings(view);
    this.drawPalms(view);
    this.drawLights();
    this.drawPopups(dt);

    // screen-space overlays
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const g = ctx.createRadialGradient(this.vw / 2, this.vh / 2, Math.min(this.vw, this.vh) * 0.3, this.vw / 2, this.vh / 2, Math.max(this.vw, this.vh) * 0.75);
    g.addColorStop(0, 'rgba(10,6,30,0)'); g.addColorStop(1, 'rgba(10,6,30,0.65)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, this.vw, this.vh);
    if (sim.stars > 0 && sim.policeClose) {
      const a = 0.08 + 0.06 * Math.sin(this.time * 9);
      ctx.fillStyle = Math.sin(this.time * 9) > 0 ? `rgba(255,40,80,${a})` : `rgba(40,90,255,${a})`;
      ctx.fillRect(0, 0, this.vw, this.vh);
    }
    this.drawObjectiveArrow();
  }

  drawGround(v) {
    const { ctx, sim } = this; const city = sim.city;
    const tx0 = Math.max(0, Math.floor(v.x0 / TILE)), ty0 = Math.max(0, Math.floor(v.y0 / TILE));
    const tx1 = Math.min(city.W - 1, Math.floor(v.x1 / TILE)), ty1 = Math.min(city.H - 1, Math.floor(v.y1 / TILE));
    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const t = city.tiles[ty * city.W + tx];
        const x = tx * TILE, y = ty * TILE;
        if (t === T.ROAD) ctx.fillStyle = '#1c1a29';
        else if (t === T.PARK) ctx.fillStyle = '#0f2a22';
        else if (t === T.SAND) ctx.fillStyle = ((tx + ty) & 1) ? '#3b2f43' : '#3f3247';
        else if (t === T.WATER) ctx.fillStyle = '#081634';
        else ctx.fillStyle = '#2a2440'; // sidewalk around buildings
        ctx.fillRect(x, y, TILE + 0.5, TILE + 0.5);
        if (t === T.WATER) {
          const w = Math.sin(this.time * 1.4 + tx * 0.7 + ty * 1.3);
          ctx.strokeStyle = `rgba(80,160,255,${0.12 + 0.1 * w})`;
          ctx.beginPath(); ctx.moveTo(x + 6, y + 24 + w * 6); ctx.lineTo(x + 30, y + 22 + w * 6); ctx.stroke();
        }
      }
    }
    // lane markings along the two-tile roads
    ctx.strokeStyle = 'rgba(255,214,120,0.55)'; ctx.lineWidth = 2; ctx.setLineDash([14, 16]);
    ctx.beginPath();
    for (const rx of city.roadsV) {
      const x = (rx + 1) * TILE; if (x < v.x0 || x > v.x1) continue;
      for (let ty = ty0; ty <= ty1; ty++) {
        if (city.get(rx, ty) === T.ROAD && city.get(rx - 1, ty) !== T.ROAD && city.get(rx + 2, ty) !== T.ROAD) { ctx.moveTo(x, ty * TILE); ctx.lineTo(x, ty * TILE + TILE); }
      }
    }
    for (const ry of city.roadsH) {
      const y = (ry + 1) * TILE; if (y < v.y0 || y > v.y1) continue;
      for (let tx = tx0; tx <= tx1; tx++) {
        if (city.get(tx, ry) === T.ROAD && city.get(tx, ry - 1) !== T.ROAD && city.get(tx, ry + 2) !== T.ROAD) { ctx.moveTo(tx * TILE, y); ctx.lineTo(tx * TILE + TILE, y); }
      }
    }
    ctx.stroke(); ctx.setLineDash([]);
    // park trees (low) + spray garages
    for (const b of city.blocks) {
      if (!b.park || !rectInView(b, v)) continue;
      for (const t of b.trees) { ctx.fillStyle = '#16402f'; ctx.beginPath(); ctx.arc(t.x, t.y, t.r, 0, 7); ctx.fill(); ctx.fillStyle = '#1f5a3f'; ctx.beginPath(); ctx.arc(t.x - 3, t.y - 3, t.r * 0.6, 0, 7); ctx.fill(); }
    }
    for (const s of city.shops) {
      if (!inView(s, v)) continue;
      const pulse = 0.6 + 0.4 * Math.sin(this.time * 3);
      ctx.strokeStyle = `rgba(80,255,170,${pulse})`; ctx.lineWidth = 3;
      ctx.strokeRect(s.x - 26, s.y - 26, 52, 52);
      ctx.fillStyle = 'rgba(80,255,170,0.12)'; ctx.fillRect(s.x - 26, s.y - 26, 52, 52);
      ctx.fillStyle = '#7dffc4'; ctx.font = 'bold 11px system-ui, sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('PAINT', s.x, s.y - 2); ctx.fillText('& SPRAY', s.x, s.y + 11);
    }
  }

  drawBuildings(v) {
    const { ctx, sim } = this; const city = sim.city;
    const cx = this.cam.x, cy = this.cam.y;
    for (const b of city.blocks) {
      if (b.park || !rectInView(b, v)) continue;
      const hueBase = DISTRICT_HUES[city.district((b.x + b.w / 2) * TILE, (b.y + b.h / 2) * TILE)];
      for (const part of b.parts) {
        const inset = 7;
        const x = part.x * TILE + inset, y = part.y * TILE + inset, w = part.w * TILE - inset * 2, h = part.h * TILE - inset * 2;
        if (w <= 0 || h <= 0) continue;
        const k = part.height * 0.035;
        const ox = (x + w / 2 - cx) * k, oy = (y + h / 2 - cy) * k;
        const hue = (hueBase + (b.hue % 40) - 20 + 360) % 360;
        // walls: quads between footprint and roof
        ctx.fillStyle = `hsl(${hue},30%,${9 + part.height}%)`;
        quad(ctx, x, y, x + w, y, x + w + ox, y + oy, x + ox, y + oy);
        quad(ctx, x + w, y, x + w, y + h, x + w + ox, y + h + oy, x + w + ox, y + oy);
        quad(ctx, x, y + h, x + w, y + h, x + w + ox, y + h + oy, x + ox, y + h + oy);
        quad(ctx, x, y, x, y + h, x + ox, y + h + oy, x + ox, y + oy);
        // roof
        const rx = x + ox, ry = y + oy;
        ctx.fillStyle = `hsl(${hue},28%,${13 + part.height * 2}%)`;
        ctx.fillRect(rx, ry, w, h);
        ctx.strokeStyle = `hsla(${hue},90%,65%,0.55)`; ctx.lineWidth = 1.5;
        ctx.strokeRect(rx + 0.5, ry + 0.5, w - 1, h - 1);
        // rooftop details: vents, lit windows
        const seed = part.x * 31 + part.y * 17;
        ctx.fillStyle = `hsl(${hue},20%,${8 + part.height}%)`;
        ctx.fillRect(rx + w * 0.2, ry + h * 0.25, Math.min(18, w * 0.25), Math.min(14, h * 0.2));
        if (seed % 3 === 0) { ctx.fillStyle = 'rgba(255,220,140,0.65)'; ctx.fillRect(rx + w - 16, ry + 8, 6, 6); }
        if (part.sign && w > 40) {
          const flick = Math.sin(this.time * 2 + seed) > -0.95 ? 1 : 0.2;
          ctx.globalCompositeOperation = 'lighter';
          ctx.strokeStyle = `hsla(${(hue + 160) % 360},100%,62%,${0.9 * flick})`; ctx.lineWidth = 3;
          ctx.beginPath(); ctx.moveTo(rx + 8, ry + h - 8); ctx.lineTo(rx + w - 8, ry + h - 8); ctx.stroke();
          ctx.strokeStyle = `hsla(${(hue + 160) % 360},100%,62%,${0.25 * flick})`; ctx.lineWidth = 9; ctx.stroke();
          ctx.globalCompositeOperation = 'source-over';
        }
      }
    }
  }

  drawPalms(v) {
    const { ctx } = this;
    for (const p of this.sim.city.palms) {
      if (!inView(p, v)) continue;
      ctx.fillStyle = 'rgba(0,0,0,0.3)'; ctx.beginPath(); ctx.arc(p.x + 6, p.y + 6, p.r, 0, 7); ctx.fill();
      ctx.strokeStyle = '#2f8f62'; ctx.lineWidth = 4; ctx.lineCap = 'round';
      for (let i = 0; i < 6; i++) {
        const a = i * 1.047 + Math.sin(this.time * 0.8 + p.x) * 0.06;
        ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(p.x + Math.cos(a) * p.r, p.y + Math.sin(a) * p.r); ctx.stroke();
      }
      ctx.fillStyle = '#6b4a2b'; ctx.beginPath(); ctx.arc(p.x, p.y, 3.5, 0, 7); ctx.fill();
    }
  }

  drawMarkers() {
    const { ctx, sim } = this; const j = sim.job;
    if (!j) return;
    const target = j.phase === 'pickup' ? j.from : j.to;
    const color = j.phase === 'pickup' ? '64,230,255' : '255,214,64';
    const r = 34 + Math.sin(this.time * 5) * 5;
    ctx.fillStyle = `rgba(${color},0.15)`; ctx.beginPath(); ctx.arc(target.x, target.y, r, 0, 7); ctx.fill();
    ctx.strokeStyle = `rgba(${color},0.95)`; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(target.x, target.y, r, 0, 7); ctx.stroke();
    ctx.beginPath(); ctx.arc(target.x, target.y, r * 0.45, 0, 7); ctx.stroke();
    // beam of light for visibility
    ctx.globalCompositeOperation = 'lighter';
    const g = ctx.createRadialGradient(target.x, target.y, 0, target.x, target.y, 120);
    g.addColorStop(0, `rgba(${color},0.35)`); g.addColorStop(1, `rgba(${color},0)`);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(target.x, target.y, 120, 0, 7); ctx.fill();
    ctx.globalCompositeOperation = 'source-over';
  }

  trackEffects(dt) {
    const p = this.sim.player;
    if (Math.abs(p.lateral) > 90 && p.speed > 120) {
      const fx = Math.cos(p.a), fy = Math.sin(p.a), rx = -fy, ry = fx;
      for (const s of [-1, 1]) {
        const wx = p.x - fx * 10 + rx * 7 * s, wy = p.y - fy * 10 + ry * 7 * s;
        const last = this.lastWheel?.[s];
        if (last) this.skids.push([last.x, last.y, wx, wy]);
        (this.lastWheel ||= {})[s] = { x: wx, y: wy };
      }
      if (Math.random() < 0.6) this.particles.push({ x: p.x - Math.cos(p.a) * 12, y: p.y - Math.sin(p.a) * 12, vx: (Math.random() - 0.5) * 30, vy: (Math.random() - 0.5) * 30, life: 0.9, r: 6 + Math.random() * 6 });
    } else this.lastWheel = null;
    if (this.skids.length > 900) this.skids.splice(0, this.skids.length - 900);
  }

  drawSkids() {
    const { ctx } = this;
    ctx.strokeStyle = 'rgba(5,4,10,0.55)'; ctx.lineWidth = 3;
    ctx.beginPath();
    for (const s of this.skids) { ctx.moveTo(s[0], s[1]); ctx.lineTo(s[2], s[3]); }
    ctx.stroke();
  }

  drawParticles(dt) {
    const { ctx } = this;
    for (const q of this.particles) {
      q.life -= dt; q.x += q.vx * dt; q.y += q.vy * dt; q.r += dt * 14;
      ctx.fillStyle = q.color ? q.color.replace('A', Math.max(0, q.life).toFixed(2)) : `rgba(200,190,230,${Math.max(0, q.life) * 0.25})`;
      ctx.beginPath(); ctx.arc(q.x, q.y, q.r, 0, 7); ctx.fill();
    }
    this.particles = this.particles.filter((q) => q.life > 0);
  }

  burst(x, y, color = 'rgba(255,200,80,A)', n = 14) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * 7, s = 60 + Math.random() * 160;
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, life: 0.7, r: 2 + Math.random() * 3, color });
    }
  }

  drawLights() {
    const { ctx, sim } = this;
    ctx.globalCompositeOperation = 'lighter';
    const cars = [sim.player, ...sim.police, ...sim.traffic.filter((c) => inView(c, this.view))];
    for (const c of cars) {
      const fx = Math.cos(c.a), fy = Math.sin(c.a);
      const len = c === sim.player ? 190 : 120;
      const g = ctx.createRadialGradient(c.x + fx * 16, c.y + fy * 16, 4, c.x + fx * 16, c.y + fy * 16, len);
      g.addColorStop(0, c === sim.player ? 'rgba(255,245,200,0.22)' : 'rgba(255,240,200,0.12)'); g.addColorStop(1, 'rgba(255,240,200,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.moveTo(c.x + fx * 14, c.y + fy * 14);
      ctx.arc(c.x + fx * 14, c.y + fy * 14, len, c.a - 0.38, c.a + 0.38);
      ctx.closePath(); ctx.fill();
    }
    for (const c of sim.police) {
      const red = Math.sin(this.time * 14 + c.seed) > 0;
      const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, 70);
      g.addColorStop(0, red ? 'rgba(255,40,60,0.45)' : 'rgba(50,110,255,0.45)'); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(c.x, c.y, 70, 0, 7); ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';
  }

  drawPopups(dt) {
    const { ctx } = this;
    ctx.textAlign = 'center';
    for (const p of this.popups) {
      p.t += dt;
      const a = clamp(1.6 - p.t, 0, 1);
      ctx.font = `800 ${18 + Math.min(p.t * 20, 6)}px system-ui, sans-serif`;
      ctx.fillStyle = `rgba(0,0,0,${a * 0.6})`; ctx.fillText(p.text, p.x + 2, p.y - p.t * 40 + 2);
      ctx.fillStyle = p.color; ctx.globalAlpha = a; ctx.fillText(p.text, p.x, p.y - p.t * 40); ctx.globalAlpha = 1;
    }
    this.popups = this.popups.filter((p) => p.t < 1.6);
  }

  drawObjectiveArrow() {
    const { ctx, sim } = this; const j = sim.job; if (!j) return;
    const t = j.phase === 'pickup' ? j.from : j.to;
    const z = this.zoom;
    const sx = this.vw / 2 + (t.x - this.cam.x) * z, sy = this.vh / 2 + (t.y - this.cam.y) * z;
    const m = 46;
    if (sx > m && sy > m && sx < this.vw - m && sy < this.vh - m) return;
    const a = Math.atan2(sy - this.vh / 2, sx - this.vw / 2);
    const ex = clamp(sx, m + 10, this.vw - m - 10), ey = clamp(sy, 150, this.vh - 110);
    ctx.save(); ctx.translate(ex, ey); ctx.rotate(a);
    ctx.fillStyle = j.phase === 'pickup' ? '#40e6ff' : '#ffd640';
    ctx.beginPath(); ctx.moveTo(18, 0); ctx.lineTo(-10, -12); ctx.lineTo(-4, 0); ctx.lineTo(-10, 12); ctx.closePath(); ctx.fill();
    ctx.restore();
    const d = Math.hypot(t.x - sim.player.x, t.y - sim.player.y);
    ctx.fillStyle = '#fff'; ctx.font = '700 12px system-ui, sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(Math.round(d / 10) + ' m', ex - Math.cos(a) * 28, ey - Math.sin(a) * 28 + 4);
  }

  drawMinimap(mctx, w, h) {
    const { sim } = this; const city = sim.city;
    mctx.clearRect(0, 0, w, h);
    const s = Math.min(w / city.pxW, h / city.pxH);
    mctx.drawImage(this.minimap, 0, 0, city.W * 3, city.H * 3, 0, 0, city.pxW * s, city.pxH * s);
    const dot = (x, y, c, r = 3) => { mctx.fillStyle = c; mctx.beginPath(); mctx.arc(x * s, y * s, r, 0, 7); mctx.fill(); };
    for (const sh of city.shops) dot(sh.x, sh.y, '#50ffaa', 2.5);
    for (const c of sim.police) dot(c.x, c.y, Math.sin(this.time * 12) > 0 ? '#ff3050' : '#3a6bff', 2.5);
    if (sim.job) { const t = sim.job.phase === 'pickup' ? sim.job.from : sim.job.to; dot(t.x, t.y, sim.job.phase === 'pickup' ? '#40e6ff' : '#ffd640', 4 + Math.sin(this.time * 6)); }
    dot(sim.player.x, sim.player.y, '#ff3e9a', 3.5);
  }
}

function buildMinimap(city) {
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(city.W * 3, city.H * 3) : Object.assign(document.createElement('canvas'), { width: city.W * 3, height: city.H * 3 });
  const g = c.getContext('2d');
  const col = { [T.ROAD]: '#4a4570', [T.BUILDING]: '#17142a', [T.PARK]: '#14402f', [T.SAND]: '#4a3a52', [T.WATER]: '#0a2050', [T.WALL]: '#0b0a14' };
  for (let y = 0; y < city.H; y++) for (let x = 0; x < city.W; x++) { g.fillStyle = col[city.tiles[y * city.W + x]]; g.fillRect(x * 3, y * 3, 3, 3); }
  return c;
}

function quad(ctx, ax, ay, bx, by, cx, cy, dx, dy) {
  ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.lineTo(cx, cy); ctx.lineTo(dx, dy); ctx.closePath(); ctx.fill();
}
function inView(o, v) { return o.x > v.x0 && o.x < v.x1 && o.y > v.y0 && o.y < v.y1; }
function rectInView(b, v) { return (b.x + b.w) * TILE > v.x0 - 200 && b.x * TILE < v.x1 + 200 && (b.y + b.h) * TILE > v.y0 - 200 && b.y * TILE < v.y1 + 200; }

function drawCar(ctx, c, color, police, time, player = false) {
  ctx.save();
  ctx.translate(c.x, c.y); ctx.rotate(c.a);
  ctx.fillStyle = 'rgba(0,0,0,0.4)'; roundRect(ctx, -15, -8, 34, 20, 5); ctx.fill();
  ctx.fillStyle = color; roundRect(ctx, -17, -10, 34, 20, 5); ctx.fill();
  if (police) { ctx.fillStyle = '#111522'; ctx.fillRect(-17, -10, 9, 20); ctx.fillRect(9, -10, 8, 20); }
  ctx.fillStyle = 'rgba(20,30,60,0.85)'; roundRect(ctx, 2, -8, 8, 16, 2); ctx.fill(); // windshield
  ctx.fillStyle = 'rgba(20,30,60,0.7)'; ctx.fillRect(-12, -7, 5, 14);
  if (police) {
    const red = Math.sin(time * 14 + (c.seed || 0)) > 0;
    ctx.fillStyle = red ? '#ff2a40' : '#2a5bff'; ctx.fillRect(-5, -8, 4, 7);
    ctx.fillStyle = red ? '#2a5bff' : '#ff2a40'; ctx.fillRect(-5, 1, 4, 7);
  }
  ctx.fillStyle = '#fff6d0'; ctx.fillRect(15, -8, 2, 4); ctx.fillRect(15, 4, 2, 4);
  ctx.fillStyle = '#ff2050'; ctx.fillRect(-17, -8, 2, 4); ctx.fillRect(-17, 4, 2, 4);
  if (player) { ctx.strokeStyle = 'rgba(255,120,200,0.9)'; ctx.lineWidth = 1.5; roundRect(ctx, -17, -10, 34, 20, 5); ctx.stroke(); }
  ctx.restore();
}
function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}
