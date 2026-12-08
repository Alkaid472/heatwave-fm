// Breadth-first flow field over drivable tiles. Police and the bot read it to route through streets.
import { isPassable, TILE } from './city.js';

export function flowField(city, tx, ty) {
  const { W, H, tiles } = city;
  const d = new Int16Array(W * H).fill(-1);
  if (tx < 0 || ty < 0 || tx >= W || ty >= H) return d;
  const q = new Int32Array(W * H);
  let h = 0, t = 0;
  const s = ty * W + tx;
  d[s] = 0; q[t++] = s;
  while (h < t) {
    const i = q[h++];
    const x = i % W, y = (i / W) | 0;
    const nd = d[i] + 1;
    if (x + 1 < W) visit(i + 1); if (x > 0) visit(i - 1); if (y + 1 < H) visit(i + W); if (y > 0) visit(i - W);
    function visit(j) { if (d[j] < 0 && isPassable(tiles[j])) { d[j] = nd; q[t++] = j; } }
  }
  return d;
}

// next waypoint (pixel centre of the best neighbour) when following a flow field from (px, py)
export function nextWaypoint(city, field, px, py) {
  const { W, H } = city;
  const x = Math.floor(px / TILE), y = Math.floor(py / TILE);
  if (x < 0 || y < 0 || x >= W || y >= H) return null;
  let best = field[y * W + x], bx = x, by = y;
  if (best < 0) best = 1e9;
  // look two steps ahead so cars cut corners smoothly
  for (let step = 0; step < 2; step++) {
    let improved = false;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = bx + dx, ny = by + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const v = field[ny * W + nx];
      if (v >= 0 && v < best) { best = v; bx = nx; by = ny; improved = true; }
    }
    if (!improved) break;
  }
  return { x: (bx + 0.5) * TILE, y: (by + 0.5) * TILE, d: best };
}

export function tileDistance(field, city, px, py) {
  const x = Math.floor(px / TILE), y = Math.floor(py / TILE);
  if (x < 0 || y < 0 || x >= city.W || y >= city.H) return -1;
  return field[y * city.W + x];
}
