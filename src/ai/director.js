// The AI director: turns simulation events into Rex Static's radio show and the client briefings.
//
// Every moment has an offline line from the content pack (written ahead of time by an LLM, see
// tools/gen_pack.py). On top of that, a small live-call budget is spent where it matters most:
//   priority 10  the morning-paper front page when the night ends
//   priority  5  a per-job script (briefing + pickup + delivered + failed lines) fetched one job ahead
//   priority  2  live banter about what the player is actually doing right now
// One live call is allowed at a time, so requests are queued, expire when they go stale, and the
// pack line is used instantly whenever the live text is not ready. The game never waits on the network.
import { Rng } from '../core/rng.js';
import { fmtCash } from '../core/math.js';
import { cleanLine, parseJsonObject } from './llm.js';
import { LinePicker, fill, placeholdersIn } from './templates.js';

const COOLDOWN = { drift: 9, near_miss: 12, heat_up: 2, heat_down: 10, idle: 0, crash: 30 };
const PERSONA = `You are Rex Static, the smooth, self-amused late-night DJ of HEATWAVE 98.7 FM in Port Solana, a fictional neon beach city.
You narrate the night of an unnamed getaway courier who hauls odd, harmless cargo while police chase them.
PG-13, witty, warm, vivid. No real brands, people, games or franchises. No slurs, no graphic violence.`;

export class Director {
  constructor({ pack, ai, seed = 'x', say = () => {}, now = () => Date.now() }) {
    this.pack = pack; this.ai = ai; this.say = say; this.now = now;
    this.rng = new Rng('dj:' + seed);
    this.picker = new LinePicker(this.rng);
    this.queue = [];
    this.scripts = new Map(); // job id -> { briefing, pickup, complete, failed }
    this.lastSaid = -1e9; this.lastByType = {};
    this.recent = [];
    this.history = []; // notable moments for the morning paper
    this.stats = { live: 0, pack: 0, liveRequests: 0, liveFailed: 0 };
    this.headline = null;
    this.simT = 0;
  }

  vars(sim, extra = {}) {
    const p = sim.player;
    return { district: sim.districtName(p.x, p.y), cash: fmtCash(sim.cash), stars: sim.stars, jobs: sim.jobsDone, busts: sim.busts, ...extra };
  }

  speak(text, source, kind, important = false) {
    if (!text) return;
    this.lastSaid = this.simT;
    this.recent.push(text); if (this.recent.length > 4) this.recent.shift();
    this.stats[source === 'live' ? 'live' : 'pack']++;
    this.say({ text, source, kind, important });
  }
  packLine(type, vars) { return this.picker.pick(this.pack.dj[type], vars, type); }

  // called by the game loop with the events of one frame
  onEvents(events, sim) {
    this.simT = sim.t;
    for (const e of events) this.handle(e, sim);
    if (!sim.over && sim.t - this.lastSaid > 20) {
      if (!this.queue.some((q) => q.kind === 'banter')) this.requestBanter(sim);
      if (sim.t - this.lastSaid > 26) this.speak(this.packLine('idle', this.vars(sim)), 'pack', 'idle');
    }
    this.pump(sim);
  }

  handle(e, sim) {
    const cool = COOLDOWN[e.type];
    if (cool !== undefined && sim.t - (this.lastByType[e.type] ?? -1e9) < cool) return;
    const j = e.job;
    const jobVars = j ? { cargo: j.cargo, client: j.client, district: j.toDistrict } : {};
    switch (e.type) {
      case 'night_start':
        this.speak(this.packLine('night_start', this.vars(sim)), 'pack', 'intro', true); break;
      case 'job_queued':
        this.requestJobScript(j); break;
      case 'job_offer': {
        const live = this.scripts.get(j.id);
        j.briefing = live?.briefing || this.picker.pick(this.pack.briefings, { ...jobVars, district: j.toDistrict }, 'brief') || `Take ${j.cargo} to ${j.toDistrict}.`;
        j.briefingSource = live?.briefing ? 'live' : 'pack';
        break;
      }
      case 'job_start': {
        const live = this.scripts.get(j.id)?.pickup;
        this.speak(live || this.packLine('job_start', this.vars(sim, jobVars)), live ? 'live' : 'pack', e.type);
        this.history.push(`picked up ${j.cargo} for ${j.client}`);
        break;
      }
      case 'job_complete': {
        const vars = this.vars(sim, { ...jobVars, cash: fmtCash(e.pay) });
        const s = this.scripts.get(j.id)?.complete;
        const live = s && fill(s, vars);
        this.speak(live || this.packLine('job_complete', vars), live ? 'live' : 'pack', e.type, true);
        this.history.push(`delivered ${j.cargo} to ${j.toDistrict} for ${fmtCash(e.pay)}`);
        this.dropJob(j.id); break;
      }
      case 'job_failed': {
        const live = this.scripts.get(j.id)?.failed;
        this.speak(live || this.packLine('job_failed', this.vars(sim, jobVars)), live ? 'live' : 'pack', e.type, true);
        this.history.push(`lost ${j.cargo}${e.busted ? ' in a bust' : ' to the clock'}`);
        this.dropJob(j.id); break;
      }
      case 'busted':
        this.speak(this.packLine('busted', this.vars(sim, { cash: fmtCash(e.lost) })), 'pack', e.type, true);
        this.history.push(`got busted and lost ${fmtCash(e.lost)}`); break;
      case 'heat_up':
        this.speak(this.packLine('heat_up', this.vars(sim, { stars: e.stars })), 'pack', e.type, e.stars >= 3);
        if (e.stars >= 4) this.history.push(`hit ${e.stars}-star heat`); break;
      case 'heat_lost':
        this.speak(this.packLine(e.why === 'spray' ? 'spray' : 'heat_lost', this.vars(sim)), 'pack', e.type);
        if (e.why !== 'spray') this.history.push('shook off every cruiser'); break;
      case 'drift':
        this.speak(this.packLine('drift', this.vars(sim, { cash: fmtCash(e.amount) })), 'pack', e.type);
        if (e.seconds >= 2.5) this.history.push(`held a ${e.seconds}s drift`); break;
      case 'near_miss':
        if (e.police) this.speak(this.packLine('near_miss', this.vars(sim)), 'pack', e.type); else return; break;
      case 'night_end':
        this.speak(this.packLine('night_end', this.vars(sim)), 'pack', e.type, true);
        this.requestHeadline(sim); break;
      default: return;
    }
    this.lastByType[e.type] = sim.t;
  }

  dropJob(id) {
    this.queue = this.queue.filter((q) => !(q.kind === 'job' && q.jobId === id));
  }

  enqueue(req) { this.queue.push(req); }

  pump(sim) {
    if (!this.ai || !this.ai.canCall()) return;
    this.queue = this.queue.filter((q) => !q.expired || !q.expired(sim));
    if (!this.queue.length) return;
    this.queue.sort((a, b) => b.prio - a.prio);
    // keep the last free-tier slot of the night for the morning paper, so it is ready when the night ends
    if (!sim.over && sim.night - sim.t < 50 && this.ai.p?.minGapMs > 20000) return;
    const req = this.queue.shift();
    this.stats.liveRequests++;
    this.ai.chat(req.messages(sim), { maxTokens: req.maxTokens || 260, timeoutMs: req.timeoutMs || 30000 }).then((r) => {
      if (!r.ok) { this.stats.liveFailed++; req.onFail?.(r.error); return; }
      req.onText(r.text, sim);
    });
  }

  requestJobScript(job) {
    const ctx = { cargo: job.cargo, client: job.client, pickup_district: job.fromDistrict, dropoff_district: job.toDistrict, police_risk: ['low', 'medium', 'high'][job.risk - 1], time_limit_seconds: job.limit };
    this.enqueue({
      kind: 'job', jobId: job.id, prio: 5, maxTokens: 400,
      // a script is still useful until the job's pickup has happened
      expired: (sim) => sim.job?.id === job.id && sim.job.phase !== 'pickup',
      messages: () => [
        { role: 'system', content: PERSONA },
        { role: 'user', content: `Write the script for the courier's next job. Job: ${JSON.stringify(ctx)}.
Return ONLY a JSON object with four string fields:
"briefing": what ${job.client} says to the courier when offering the job (first person, max 25 words, mention the cargo and ${job.toDistrict}),
"pickup": what Rex says on air as the courier grabs the cargo and floors it (max 24 words),
"complete": what Rex says when it is delivered; include the literal placeholder {cash} for the payment (max 24 words),
"failed": what Rex says if it never arrives (max 24 words).` },
      ],
      onText: (text) => {
        const o = parseJsonObject(text);
        if (!o) return;
        const s = {};
        for (const k of ['briefing', 'pickup', 'complete', 'failed']) {
          const v = cleanLine(o[k], 220);
          if (v && placeholdersIn(v).every((p) => p === 'cash')) s[k] = v;
        }
        if (s.complete && !s.complete.includes('{cash}')) s.complete += ' {cash} well earned.';
        if (Object.keys(s).length) this.scripts.set(job.id, s);
      },
    });
  }

  requestBanter(sim) {
    const askedAt = sim.t;
    this.enqueue({
      kind: 'banter', prio: 2, maxTokens: 120,
      expired: (s) => s.t - askedAt > 25 || s.over,
      messages: (s) => {
        const p = s.player;
        const state = { time: clockString(s.clock), district: s.districtName(p.x, p.y), police_heat_stars: s.stars, cruisers_chasing: s.police.filter((c) => !c.leaving).length,
          cash: fmtCash(s.cash), jobs_done: s.jobsDone, busts: s.busts, carrying: s.job?.phase === 'dropoff' ? s.job.cargo : 'nothing', speed: Math.round(p.speed / 4) + ' mph', recent: this.history.slice(-3) };
        return [
          { role: 'system', content: PERSONA },
          { role: 'user', content: `Live game state: ${JSON.stringify(state)}. Lines you already said: ${JSON.stringify(this.recent)}.
Say ONE new on-air line (max 24 words) that reacts to this exact situation. Reply with the line only.` },
        ];
      },
      onText: (text, s) => {
        const line = cleanLine(text, 200);
        if (line && !line.includes('{') && !s.over) this.speak(line, 'live', 'banter');
      },
    });
  }

  requestHeadline(sim) {
    const sum = sim.summary();
    const tier = sum.busts >= 3 || sum.jobs <= 2 ? 'bad' : sum.busts === 0 && sum.jobs >= 7 ? 'good' : 'mid';
    const vars = { cash: fmtCash(sum.cash), jobs: sum.jobs, busts: sum.busts };
    this.headline = {
      source: 'pack', tier,
      headline: this.picker.pick(this.pack.headlines[tier], vars, 'head-' + tier) || `Courier ends night with ${vars.cash}`,
      subhead: `${sum.jobs} deliveries, ${sum.busts} busts, ${vars.cash} in the glovebox.`,
      pending: !!(this.ai && this.ai.enabled),
    };
    if (!this.ai || !this.ai.enabled) return;
    const facts = { final_cash: vars.cash, deliveries_completed: sum.jobs, deliveries_failed: sum.failed, times_busted: sum.busts, max_busts: 3,
      best_drift_seconds: sum.bestDrift, near_misses: sum.nearMisses, city: sum.seed, some_moments: this.history.slice(-8) };
    this.enqueue({
      kind: 'headline', prio: 10, maxTokens: 260, timeoutMs: 40000,
      messages: () => [
        { role: 'system', content: 'You write the front page of The Port Solana Morning Tide, a cheeky tabloid in a fictional neon beach city. No real brands, people or games. PG-13.' },
        { role: 'user', content: `Last night an anonymous getaway courier did this: ${JSON.stringify(facts)}.
Use these exact numbers; do not invent other numbers or events. Return ONLY a JSON object: {"headline": max 10 words, punchy, about last night's facts; "subhead": max 20 words; "quote": what DJ Rex Static said about the courier, max 18 words, without quotation marks or attribution}.` },
      ],
      onText: (text) => {
        const o = parseJsonObject(text);
        const h = o && cleanLine(o.headline, 90);
        if (!h || h.includes('{')) { this.headline.pending = false; return; }
        this.headline = { source: 'live', tier, headline: h, subhead: cleanLine(o.subhead, 160) || this.headline.subhead, quote: cleanQuote(o.quote), pending: false };
      },
      onFail: () => { if (this.headline) this.headline.pending = false; },
    });
    // the headline jumps the queue: if a slot is free right now, use it
    this.pump(sim);
  }
}

export function clockString(minutes) {
  const m = Math.floor(minutes) % (24 * 60);
  return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
}

function cleanQuote(q) {
  const s = cleanLine(q, 160);
  if (!s) return null;
  return s.replace(/\s*[—–-]+\s*(dj\s+)?rex( static)?[^]*$/i, '').replace(/["“”]/g, '').trim() || null;
}
