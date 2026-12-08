# HEATWAVE FM

**A neon top-down getaway game narrated live by an AI radio DJ.**

Port Solana, 22:00. You haul strange cargo across a procedurally generated beach city, the cops chase you, and the late-night DJ of HEATWAVE 98.7 FM — Rex Static, voiced by your browser — talks about *what you are actually doing*: the crate of angry lobsters you just picked up, the five-star chase on Velvet Boulevard, the drift you held through Chrome Alley. When the night ends at 04:00 an AI writes the front page of tomorrow's paper about your run.

**▶ Play it in your browser (free, no install, no account):** https://alkaid472.github.io/heatwave-fm/

> Entry for the **Ultimate AI Game Hackathon** (Starfield Labs / lablab.ai, Nov 2026 – Jan 2027). Built by Qianji Tang (independent developer, GitHub [@Alkaid472](https://github.com/Alkaid472)) with an AI coding agent. Inspired by the *vibe* of open-world crime games — every character, map, line of dialogue, sound and line of code here is original.

![HEATWAVE FM gameplay](docs/media/cover.png)

🎬 **Demo video (2:28):** [docs/media/heatwave-fm-demo.mp4](docs/media/heatwave-fm-demo.mp4) — real gameplay recorded in the browser with live AI on, plus a walkthrough of how it's built. 📑 **Pitch deck:** [docs/heatwave-fm-deck.pdf](docs/heatwave-fm-deck.pdf)

## How to play

| | |
|---|---|
| Drive | **W A S D** or **arrow keys** · gamepad (stick + triggers) · on-screen buttons on touch screens |
| Handbrake drift | **Space** (or Shift / gamepad A) |
| Pause · music · DJ voice | **P / Esc** · **M** · **V** |

1. Drive to the **cyan** marker to pick up the cargo; the client's briefing appears on the job card.
2. Deliver it to the **yellow** marker before the timer runs out. Faster = bigger tip.
3. Risky cargo brings police **heat** (★1–5) and more cruisers. Lose them by breaking away, by delivering (each delivery cools you by one star) or by ducking into a green **Paint & Spray** garage.
4. If a cruiser pins you while you're nearly stopped, the red bar fills and you're **busted**: you lose 30 % of your cash. Three busts and the night is over.
5. **Drifts** and **near misses** pay style cash. Survive until 04:00 and see your front page.

Every city is generated from a seed: the default is today's date (a "daily city" everyone shares), you can type any seed, and *Copy city link* shares your exact city. Your best score per city is kept in your browser.

## Where the AI is

AI is used in two places: **in the game** while you play, and **in the pipeline** that built it.

### In the game: a live DJ that never makes you wait

The game calls a free, key-less LLM endpoint (Pollinations text API) straight from your browser. The free tier allows **one reply about every 45 seconds per player**, and free services go down, so the game is designed around the assumption that live AI is *scarce and unreliable*:

* **Everything has an offline line.** Every radio moment (pickup, delivery, bust, heat, drift, near miss, paint job, filler, night start/end), every client briefing and every front page has lines from a content pack that an LLM wrote ahead of time (see below). The game never waits on the network.
* **Live calls are spent where they matter, by priority** (`src/ai/director.js`):
  1. **Front page** (priority 10) — written from your real night: cash, deliveries, busts, best drift and the moments the director logged ("held a 3.1s drift", "lost a crate of glittery socks in a bust"). The director keeps the last free slot of the night in reserve so the paper is usually ready when the night ends; until then the pack edition is shown with a countdown, then swapped.
  2. **Job scripts** (priority 5) — fetched **one job ahead** (latency hiding). One call returns a JSON script for that specific job: the client's briefing, Rex's pickup line, a delivery line with a `{cash}` slot for the real payout, and a failure line. One request covers four moments.
  3. **Live banter** (priority 2) — when the radio has been quiet, Rex reacts to the live game state (district, heat, cruisers chasing, speed, cargo, recent moments) and the lines he already said, so he doesn't repeat himself. Stale requests expire instead of arriving late.
* **One request in flight, server hints respected.** `src/ai/llm.js` enforces the slot gap, parses `Retry after Ns` from 402/429/503 replies, times out after 30 s and marks the AI offline after repeated failures.
* **Model output is never trusted.** JSON is extracted from chatty replies, each field is cleaned (speaker tags, quotes, markdown, links and refusals are rejected, length capped) and placeholders are validated. Anything that fails falls back to the pack line.
* **It's honest about it.** Every line on screen is labelled **LIVE AI** or **AI PACK**, a badge shows the live status ("next live slot 23s"), and the front page reports how many lines were live vs. pack.
* **Bring your own model (optional).** Any OpenAI-compatible endpoint with CORS can replace the free one: in the browser console run
  `localStorage.setItem('heatwave.ai', JSON.stringify({url:'https://…/v1/chat/completions', model:'…', key:'…', minGapMs:3000}))`. The key stays in your browser. `?ai=off` forces offline mode.
* **Rex's voice** is the browser's built-in speech synthesis (Web Speech API), ducking the music while he talks. Toggle with **V**.

### In the pipeline

| Tool / model | What it did |
|---|---|
| **AI coding agent (Hark)** | Designed the game with the author and wrote all of the code: simulation, car physics, police AI, procedural city, renderer, synthesised music/SFX, HUD, the AI director and LLM client, the tests, the balance bot, the build scripts, this README and the pitch deck. |
| **`nvidia/nemotron-3-ultra-550b-a55b:free`** via Kilo AI Gateway (free tier) | Wrote the offline **content pack** (`src/data/pack.js`): the 4 districts, 8 clients, 16 cargo items with risk levels, 96 DJ lines across 12 event types, 10 client briefings and 18 front-page headlines. Prompt and raw outputs: `tools/gen_pack.py`, `tools/pack_raw_*.json`. |
| `tools/build_pack.py` (rule-based) | Validated and curated the pack: placeholder rules per event, trimmed filler words, fixed double articles. Report: `docs/content-pack-report.md`. |
| **Pollinations text API** (free, no key; model alias `openai`) | The live DJ, job scripts and front page while you play. |
| **Web Speech API** (built into the browser) | Rex Static's voice. |
| **Web Audio API** | All music (a synthwave loop scheduled in real time) and sound effects are synthesised in code; there are no audio files. |
| **Playwright** + a scripted autopilot | Automated play-testing in a real browser, screenshots and the trailer capture. The headless bot (`tools/bot.mjs`) plays full seeded nights for balance tuning. |
| ffmpeg | Assembled the trailer from captured gameplay. |

No art, music, characters or maps from any existing game are used. All visuals are drawn procedurally on a canvas.

## Architecture

```
index.html, style.css          page, HUD and menus (no framework, no build step, no dependencies)
src/main.js                    boot, fixed-timestep loop (60 Hz), screens, wiring
src/sim/                       deterministic simulation - no DOM, no network
  sim.js                       the night: jobs, heat, police, busts, drift & near-miss scoring, traffic; emits events
  car.js                       arcade car physics (grip vs. handbrake slide), tile and car-to-car collisions
  drive.js, autopilot.js       shared AI driver (police, attract mode, test bot) following BFS flow fields
src/world/city.js, pathing.js  seeded procedural city (street grid, blocks, parks, beach, garages) and BFS flow fields
src/ai/                        llm.js (budgeted client + output hygiene), director.js (radio show), templates.js
src/data/pack.js               the LLM-written offline content pack (generated)
src/render/renderer.js         canvas renderer: parallax buildings, neon, headlights, skid marks, particles, minimap
src/audio/audio.js             Web Audio synth music, engine, sirens, SFX, speech
src/ui/                        input (keyboard, gamepad, touch), DOM HUD
tests/                         node:test suites (city, simulation, AI layer)
tools/                         content-pack generation/curation, balance bot
```

The key design decision is the split between a **pure, deterministic simulation** and everything around it. `Sim.step(dt, input)` takes an input and returns events (`job_start`, `busted`, `heat_up`, `drift`…). The renderer reads the state, the audio reacts to it, and the **AI director only listens to events** — it can never stall or change gameplay. The same simulation runs in the browser, in the unit tests and in the headless balance bot, and the same seed plus the same inputs replays a night exactly.

## Run it locally

No build step and no dependencies. Any static file server works:

```bash
git clone https://github.com/Alkaid472/heatwave-fm && cd heatwave-fm
python3 -m http.server 8080      # then open http://localhost:8080
npm test                          # 60 tests: city generation, simulation, AI layer (Node 20+)
node tools/bot.mjs 50             # balance bot: plays 50 seeded nights headless
```

Useful URL parameters: `?seed=anything` (pick a city), `?ai=off` (offline pack only), `?demo` (the autopilot drives a real night), `?night=90` (shorter night, for testing).

Balance check (`node tools/bot.mjs 50`, simple autopilot that never uses the handbrake or garages): on average 11.6 deliveries, 1.2 failed jobs and 1.5 busts per night; 9 of 50 nights ended in 3 busts. A human who drifts and uses the garages does better.

## Credits & license

Code and content: MIT (see `LICENSE`). Made by Qianji Tang ([@Alkaid472](https://github.com/Alkaid472)) for the Ultimate AI Game Hackathon. Not affiliated with or endorsed by Rockstar Games or Take-Two Interactive; no assets from their games are used.
