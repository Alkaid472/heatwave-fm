import test from 'node:test';
import assert from 'node:assert/strict';
import { generateCity, connected, T, TILE } from '../src/world/city.js';
import { flowField, tileDistance } from '../src/world/pathing.js';

const seeds = Array.from({ length: 40 }, (_, i) => 'seed-' + i).concat(['2027-01-31', 'demo1', '']);

test('same seed builds the same city', () => {
  const a = generateCity('abc'), b = generateCity('abc'), c = generateCity('abd');
  assert.deepEqual(a.tiles, b.tiles);
  assert.notDeepEqual(a.tiles, c.tiles);
});

for (const seed of seeds) {
  test(`city "${seed}" is fully drivable and well-formed`, () => {
    const city = generateCity(seed);
    assert.ok(connected(city.tiles, city.W, city.H), 'road network connected');
    const at = (p) => city.get(Math.floor(p.x / TILE), Math.floor(p.y / TILE));
    assert.equal(at(city.spawn), T.ROAD, 'spawn on a road');
    assert.ok(city.shops.length >= 2, 'has paint & spray garages');
    for (const s of city.shops) assert.equal(at(s), T.ROAD);
    assert.ok(city.curbTiles.length > 100, 'enough job spots');
    // every curb spot is reachable from spawn
    const f = flowField(city, Math.floor(city.spawn.x / TILE), Math.floor(city.spawn.y / TILE));
    for (const t of city.curbTiles) assert.ok(tileDistance(f, city, (t.x + 0.5) * TILE, (t.y + 0.5) * TILE) >= 0);
    // the edge of the world is closed: walls or water only
    for (let x = 0; x < city.W; x++) for (const y of [0, city.H - 1]) assert.ok([T.WALL, T.WATER].includes(city.get(x, y)));
  });
}
