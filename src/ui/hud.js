// DOM heads-up display: cash, heat stars, clock, job card, radio ticker, live-AI status, minimap.
import { fmtCash } from '../core/math.js';
import { clockString } from '../ai/director.js';
import { MAX_BUSTS } from '../sim/sim.js';

export class Hud {
  constructor(doc) {
    const $ = (s) => doc.querySelector(s);
    this.el = {
      cash: $('#hud-cash'), stars: $('#hud-stars'), clock: $('#hud-clock'), busts: $('#hud-busts'), bust: $('#bust'), bustBar: $('#bust-bar'),
      job: $('#job'), phase: $('#job-phase'), timer: $('#job-timer'), client: $('#job-client'), text: $('#job-text'), meta: $('#job-meta'),
      radio: $('#radio'), radioText: $('#radio-text'), radioSrc: $('#radio-src'), ai: $('#ai-badge'), mini: $('#minimap'),
    };
    this.mctx = this.el.mini.getContext('2d');
    this.shown = { cash: -1 };
    this.typing = null; this.queue = [];
  }
  reset(sim, ai) {
    this.ai = ai; this.shown = { cash: -1 }; this.queue = []; this.lineUntil = 0;
    this.el.radioText.textContent = '…'; this.el.radioSrc.className = 'src'; this.el.radioSrc.textContent = '';
  }
  radio(line) {
    const now = performance.now();
    if (!line.important && now < this.lineUntil - 2500) { this.queue = [line]; return; }
    this.show(line);
  }
  show(line) {
    const el = this.el;
    el.radio.classList.toggle('important', !!line.important);
    el.radioSrc.className = 'src ' + line.source;
    el.radioSrc.textContent = line.source === 'live' ? 'LIVE AI' : 'AI PACK';
    el.radioSrc.title = line.source === 'live' ? 'Written just now by the live LLM from your game state' : 'Pre-written by an LLM into the offline content pack';
    let i = 0; const text = line.text;
    clearInterval(this.typing);
    this.typing = setInterval(() => { i += 2; el.radioText.textContent = text.slice(0, i); if (i >= text.length) clearInterval(this.typing); }, 22);
    this.lineUntil = performance.now() + 2500 + text.length * 55;
  }
  toast(msg) { this.show({ text: msg, source: 'pack', important: false }); this.el.radioSrc.textContent = 'SYSTEM'; }
  flashStars() { const s = this.el.stars; s.classList.remove('flash'); void s.offsetWidth; s.classList.add('flash'); }

  update(sim, renderer, director) {
    const el = this.el;
    if (this.queue.length && performance.now() > this.lineUntil) this.show(this.queue.shift());
    // cash counts up smoothly
    const target = sim.cash;
    this.shown.cash = this.shown.cash < 0 ? target : this.shown.cash + (target - this.shown.cash) * 0.15;
    if (Math.abs(target - this.shown.cash) < 1) this.shown.cash = target;
    el.cash.textContent = fmtCash(this.shown.cash);
    const starsHtml = [1, 2, 3, 4, 5].map((i) => `<span class="${i <= sim.stars ? 'on' : 'off'}">★</span>`).join('');
    if (starsHtml !== this.lastStars) { el.stars.innerHTML = starsHtml; this.lastStars = starsHtml; }
    el.clock.textContent = clockString(sim.clock);
    el.busts.textContent = sim.busts ? `busts ${sim.busts}/${MAX_BUSTS}` : '';
    el.bust.classList.toggle('hidden', sim.bust <= 0.05);
    el.bustBar.style.width = Math.min(100, (sim.bust / 2.4) * 100) + '%';
    const j = sim.job;
    if (!j) el.job.classList.add('hidden');
    else {
      el.job.classList.remove('hidden');
      el.job.classList.toggle('drop', j.phase === 'dropoff');
      el.phase.textContent = j.phase === 'pickup' ? `PICK UP · ${j.fromDistrict}` : `DELIVER TO · ${j.toDistrict}`;
      el.timer.textContent = j.phase === 'dropoff' ? Math.max(0, j.timeLeft).toFixed(0) + 's' : `${j.limit}s`;
      el.timer.classList.toggle('low', j.phase === 'dropoff' && j.timeLeft < 10);
      el.client.innerHTML = escapeHtml(j.client) + (j.briefingSource ? ` <span class="src ${j.briefingSource}">${j.briefingSource === 'live' ? 'LIVE AI' : 'AI PACK'}</span>` : '');
      el.text.textContent = j.briefing ? `“${j.briefing}”` : '';
      el.meta.textContent = `${j.cargo} · pays ${fmtCash(j.reward)} · heat ${'★'.repeat(j.risk)}`;
    }
    renderer.drawMinimap(this.mctx, el.mini.width, el.mini.height);
    // live AI status, honest about the free tier's rate limit
    const ai = this.ai;
    let cls = 'off', txt = 'AI DJ: offline pack only';
    if (ai) {
      cls = ai.status;
      txt = { ready: 'AI DJ: live slot ready', thinking: 'AI DJ: writing live…', cooldown: `AI DJ: next live slot ${ai.secondsUntilSlot()}s`, offline: 'AI DJ: unreachable — pack lines', off: 'AI DJ: off' }[cls];
      txt += ` · ${director.stats.live} live`;
    }
    el.ai.className = cls; el.ai.textContent = txt;
  }
}

function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }
