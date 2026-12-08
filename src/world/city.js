// Procedural city generator: a seeded street grid, city blocks, parks, a beach and the ocean.
// Pure data, no DOM, so the same code runs in the browser, in tests and in the headless bot.
import { Rng } from '../core/rng.js';

export const TILE = 48;
export const T = { ROAD: 0, BUILDING: 1, PARK: 2, SAND: 3, WATER: 4, WALL: 5 };
const PASSABLE = new Set([T.ROAD, T.PARK, T.SAND]);

export function isPassable(t) { return PASSABLE.has(t); }

export function generateCity(seed, opts = {}) {
  const W = opts.w ?? 72, H = opts.h ?? 56;
  const rng = new Rng('city:' + seed);
  const tiles = new Uint8Array(W * H).fill(T.BUILDING);
  const set = (x, y, v) => { if (x >= 0 && y >= 0 && x < W && y < H) tiles[y * W + x] = v; };
  const get = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? T.WALL : tiles[y * W + x]);

  const coastX = W - 12; // two-lane coastal boulevard
  const roadsV = [];
  for (let x = 2; x < coastX - 4; x += rng.int(6, 9)) roadsV.push(x);
  roadsV.push(coastX);
  const roadsH = [];
  for (let y = 2; y < H - 4; y += rng.int(5, 8)) roadsH.push(y);
  roadsH.push(H - 4);

  const top = roadsH[0], bottom = roadsH[roadsH.length - 1] + 1;
  const left = roadsV[0], right = coastX + 1;
  for (const x of roadsV) for (let y = top; y <= bottom; y++) { set(x, y, T.ROAD); set(x + 1, y, T.ROAD); }
  for (const y of roadsH) for (let x = left; x <= right; x++) { set(x, y, T.ROAD); set(x, y + 1, T.ROAD); }

  // beach + ocean on the east side; roads reach the sand so you can tear across the beach
  for (let y = 0; y < H; y++) {
    for (let x = coastX + 2; x < W; x++) set(x, y, x < W - 6 ? T.SAND : T.WATER);
  }
  // a few jetty roads out onto the beach
  for (const y of roadsH) if (rng.chance(0.5)) for (let x = coastX + 2; x < W - 7; x++) { set(x, y, T.ROAD); set(x, y + 1, T.ROAD); }

  // knock out some road segments for variety, but never disconnect the network
  const segments = [];
  for (let i = 0; i < roadsV.length - 1; i++)
    for (let j = 1; j < roadsH.length - 1; j++) segments.push({ kind: 'h', y: roadsH[j], x0: roadsV[i] + 2, x1: roadsV[i + 1] - 1 });
  for (let i = 1; i < roadsV.length - 1; i++)
    for (let j = 0; j < roadsH.length - 1; j++) segments.push({ kind: 'v', x: roadsV[i], y0: roadsH[j] + 2, y1: roadsH[j + 1] - 1 });
  const cells = (s) => {
    const out = [];
    if (s.kind === 'h') for (let x = s.x0; x <= s.x1; x++) out.push([x, s.y], [x, s.y + 1]);
    else for (let y = s.y0; y <= s.y1; y++) out.push([s.x, y], [s.x + 1, y]);
    return out;
  };
  for (const s of segments) {
    if (!rng.chance(0.14)) continue;
    const c = cells(s);
    c.forEach(([x, y]) => set(x, y, T.BUILDING));
    if (!connected(tiles, W, H)) c.forEach(([x, y]) => set(x, y, T.ROAD));
  }

  // outer frame: walls everywhere except the sea
  for (let x = 0; x < W; x++) { if (get(x, 0) !== T.WATER) set(x, 0, T.WALL); if (get(x, H - 1) !== T.WATER) set(x, H - 1, T.WALL); }
  for (let y = 0; y < H; y++) set(0, y, T.WALL);

  // blocks: rectangles of non-road tiles between roads; some become parks
  const blocks = [];
  const xs = [0, ...roadsV.flatMap((x) => [x, x + 2])];
  const ys = [0, ...roadsH.flatMap((y) => [y, y + 2]), H - 1];
  for (let bi = 0; bi < xs.length - 1; bi += 2) {
    for (let bj = 0; bj < ys.length - 1; bj += 2) {
      const bx = xs[bi] === 0 ? 1 : xs[bi], by = ys[bj] === 0 ? 1 : ys[bj];
      const bw = xs[bi + 1] - bx, bh = ys[bj + 1] - by;
      if (bw <= 0 || bh <= 0) continue;
      const isEdge = bx <= 1 || by <= 1;
      const park = !isEdge && rng.chance(0.13);
      if (park) for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) if (get(x, y) === T.BUILDING) set(x, y, T.PARK);
      const parts = [];
      if (!park) {
        // split the block into 1-4 buildings with their own height
        const splitX = bw >= 5 && rng.chance(0.6) ? rng.int(2, bw - 2) : 0;
        const splitY = bh >= 4 && rng.chance(0.6) ? rng.int(2, bh - 2) : 0;
        const xsP = splitX ? [[0, splitX], [splitX, bw]] : [[0, bw]];
        const ysP = splitY ? [[0, splitY], [splitY, bh]] : [[0, bh]];
        for (const [x0, x1] of xsP) for (const [y0, y1] of ysP)
          parts.push({ x: bx + x0, y: by + y0, w: x1 - x0, h: y1 - y0, height: rng.int(1, 5), sign: rng.chance(0.35) });
      }
      const trees = [];
      if (park) for (let k = 0; k < bw * bh * 0.5; k++) trees.push({ x: (bx + rng.range(0.3, bw - 0.3)) * TILE, y: (by + rng.range(0.3, bh - 0.3)) * TILE, r: rng.range(10, 18) });
      blocks.push({ x: bx, y: by, w: bw, h: bh, park, parts, edge: isEdge, hue: rng.int(0, 359), trees });
    }
  }
  // palms along the beach
  const palms = [];
  for (let y = 2; y < H - 2; y += 2) if (rng.chance(0.55) && get(coastX + 3, y) === T.SAND) palms.push({ x: (coastX + rng.range(2.5, 5)) * TILE, y: (y + rng.range(0, 1)) * TILE, r: rng.range(12, 18) });

  const roadTiles = [];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (tiles[y * W + x] === T.ROAD) roadTiles.push({ x, y });

  // tiles that sit next to a building make good pickup / drop-off spots
  const curbTiles = roadTiles.filter(({ x, y }) => [get(x + 1, y), get(x - 1, y), get(x, y + 1), get(x, y - 1)].some((t) => t === T.BUILDING) && x < coastX + 2);

  const district = (px, py) => (px < (coastX * TILE) / 2 ? 0 : 1) + (py < (H * TILE) / 2 ? 0 : 2);

  // spawn near the middle; three paint & spray garages spread over the map
  const mid = { x: roadsV[Math.floor(roadsV.length / 2)], y: roadsH[Math.floor(roadsH.length / 2)] };
  const spawn = { x: (mid.x + 1) * TILE, y: (mid.y + 1) * TILE, angle: 0 };
  const shops = [];
  const quads = [[0, 0], [1, 0], [0, 1], [1, 1]];
  rng.pick([0, 1, 2, 3]);
  for (const [qx, qy] of quads) {
    if (shops.length >= 3) break;
    const opts2 = curbTiles.filter((t) => (t.x < coastX / 2 ? 0 : 1) === qx && (t.y < H / 2 ? 0 : 1) === qy && Math.hypot(t.x - mid.x, t.y - mid.y) > 8);
    if (opts2.length) { const t = rng.pick(opts2); shops.push({ x: (t.x + 0.5) * TILE, y: (t.y + 0.5) * TILE }); }
  }

  return { seed, W, H, tiles, get, roadsV, roadsH, coastX, blocks, palms, roadTiles, curbTiles, spawn, shops, district, pxW: W * TILE, pxH: H * TILE };
}

export function connected(tiles, W, H) {
  let start = -1, total = 0;
  for (let i = 0; i < tiles.length; i++) if (tiles[i] === T.ROAD) { total++; if (start < 0) start = i; }
  if (start < 0) return false;
  const seen = new Uint8Array(tiles.length);
  const q = [start]; seen[start] = 1; let count = 0;
  while (q.length) {
    const i = q.pop(); count++;
    const x = i % W, y = (i / W) | 0;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const j = ny * W + nx;
      if (!seen[j] && tiles[j] === T.ROAD) { seen[j] = 1; q.push(j); }
    }
  }
  return count === total;
}
