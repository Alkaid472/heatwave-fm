import test from 'node:test';
import assert from 'node:assert/strict';
import { LiveAI, cleanLine, parseJsonObject } from '../src/ai/llm.js';
import { Director } from '../src/ai/director.js';
import { fill, LinePicker, placeholdersIn, PLACEHOLDERS } from '../src/ai/templates.js';
import { Rng } from '../src/core/rng.js';
import { Sim } from '../src/sim/sim.js';
import { Autopilot } from '../src/sim/autopilot.js';
import pack from '../src/data/pack.js';

const provider = { url: 'https://example.test/v1', model: 'm', minGapMs: 45000 };
const okFetch = (content, delay = 0) => async () => { if (delay) await new Promise((r) => setTimeout(r, delay)); return { ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content } }] }), headers: { get: () => null } }; };

test('cleanLine strips speaker tags, quotes and refuses junk', () => {
  assert.equal(cleanLine('Rex Static: "Neon never sleeps, Port Solana."'), 'Neon never sleeps, Port Solana.');
  assert.equal(cleanLine('As an AI language model I cannot'), null);
  assert.equal(cleanLine('visit https://spam.example now'), null);
  assert.equal(cleanLine(''), null);
  assert.ok(cleanLine('word '.repeat(80)).length <= 201);
});

test('parseJsonObject finds JSON inside chatty output', () => {
  assert.deepEqual(parseJsonObject('Sure! ```json\n{"a": 1}\n```'), { a: 1 });
  assert.equal(parseJsonObject('no json here'), null);
  assert.equal(parseJsonObject('{broken'), null);
});

test('LiveAI keeps to one call per free-tier slot', async () => {
  let now = 0;
  const ai = new LiveAI(provider, { fetchImpl: okFetch('hi there friend'), now: () => now });
  assert.ok(ai.canCall());
  const r = await ai.chat([]);
  assert.ok(r.ok);
  assert.equal(ai.canCall(), false);
  assert.equal((await ai.chat([])).error, 'budget');
  now += 46000;
  assert.ok(ai.canCall());
});

test('LiveAI honours the server retry hint on a 402 free-limit reply', async () => {
  let now = 0;
  const fetchImpl = async () => ({ ok: false, status: 402, text: async () => JSON.stringify({ error: { message: 'Free limit reached: 1 reply every 45 seconds per IP. Retry after 18s' } }), headers: { get: () => null } });
  const ai = new LiveAI(provider, { fetchImpl, now: () => now });
  const r = await ai.chat([]);
  assert.equal(r.ok, false);
  assert.equal(ai.status, 'cooldown');
  assert.ok(ai.secondsUntilSlot() >= 18);
});

test('LiveAI times out instead of hanging the game', async () => {
  const ai = new LiveAI(provider, { fetchImpl: (url, o) => new Promise((_, rej) => o.signal.addEventListener('abort', () => rej(Object.assign(new Error('aborted'), { name: 'AbortError' })))) });
  const r = await ai.chat([], { timeoutMs: 30 });
  assert.equal(r.error, 'timeout');
});

test('templates: fill and the no-repeat picker', () => {
  assert.equal(fill('{cargo} to {district}', { cargo: 'a crate of crabs', district: 'Neon Docks' }), 'A crate of crabs to Neon Docks');
  assert.equal(fill('{cargo} to {nope}', { cargo: 'x' }), null);
  const p = new LinePicker(new Rng(1));
  const lines = ['a', 'b', 'c', 'd'];
  const seen = new Set(Array.from({ length: 3 }, () => p.pick(lines, {}, 'k')));
  assert.equal(seen.size, 3);
});

test('content pack: every line uses only known placeholders and has enough variety', () => {
  for (const [k, lines] of Object.entries(pack.dj)) {
    assert.ok(lines.length >= 4, k);
    for (const l of lines) for (const ph of placeholdersIn(l)) assert.ok(PLACEHOLDERS.includes(ph), `${k}: ${l}`);
  }
  for (const b of pack.briefings) { assert.ok(b.includes('{cargo}') && b.includes('{district}'), b); }
  assert.equal(pack.districts.length, 4);
  assert.ok(pack.cargo.every((c) => c.risk >= 1 && c.risk <= 3));
});

function runWithDirector(ai, night = 120) {
  const said = [];
  const sim = new Sim({ seed: 'director', content: pack, night });
  const d = new Director({ pack, ai, seed: 'director', say: (l) => said.push(l) });
  const ap = new Autopilot();
  while (!sim.over) { sim.step(1 / 60, ap.input(sim, 1 / 60)); d.onEvents(sim.drain(), sim); }
  return { said, d, sim };
}

test('with no AI at all, the radio still talks for every key moment (offline pack)', () => {
  const { said, d } = runWithDirector(null);
  assert.ok(said.length >= 8);
  assert.ok(said.every((l) => l.source === 'pack' && l.text && !l.text.includes('{')));
  assert.ok(d.headline && d.headline.headline && d.headline.pending === false);
});

test('live job scripts are used, with the real payout filled in', async () => {
  const script = JSON.stringify({ briefing: 'Move my crabs, sugar.', pickup: 'And they are off with the crabs!', complete: 'Crabs delivered, {cash} in the bag.', failed: 'No crabs tonight.' });
  let now = 0;
  const ai = new LiveAI({ ...provider, minGapMs: 1 }, { fetchImpl: okFetch(script), now: () => (now += 5) });
  const said = [];
  const sim = new Sim({ seed: 'live', content: pack, night: 150 });
  const d = new Director({ pack, ai, seed: 'live', say: (l) => said.push(l) });
  const ap = new Autopilot();
  while (!sim.over) {
    sim.step(1 / 60, ap.input(sim, 1 / 60)); d.onEvents(sim.drain(), sim);
    await new Promise((r) => setImmediate(r));
  }
  const live = said.filter((l) => l.source === 'live');
  assert.ok(live.length > 0, 'some live lines');
  assert.ok(live.some((l) => /Crabs delivered, \$[\d,]+ in the bag\./.test(l.text)), 'payout filled');
  assert.ok(said.every((l) => !l.text.includes('{')));
});

test('garbage from the model never reaches the screen', async () => {
  let now = 0;
  const ai = new LiveAI({ ...provider, minGapMs: 1 }, { fetchImpl: okFetch('As an AI language model, {\"briefing\": 5}'), now: () => (now += 5) });
  const said = [];
  const sim = new Sim({ seed: 'junk', content: pack, night: 90 });
  const d = new Director({ pack, ai, seed: 'junk', say: (l) => said.push(l) });
  const ap = new Autopilot();
  while (!sim.over) { sim.step(1 / 60, ap.input(sim, 1 / 60)); d.onEvents(sim.drain(), sim); await new Promise((r) => setImmediate(r)); }
  assert.ok(said.length > 0);
  assert.ok(said.every((l) => l.source === 'pack'));
});
