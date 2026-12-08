// Boot + game loop. Wires the deterministic simulation to the renderer, audio, HUD and AI director.
import pack from './data/pack.js';
import { Sim, MAX_BUSTS } from './sim/sim.js';
import { Autopilot } from './sim/autopilot.js';
import { Renderer } from './render/renderer.js';
import { Audio } from './audio/audio.js';
import { Input } from './ui/input.js';
import { Hud } from './ui/hud.js';
import { Director, clockString } from './ai/director.js';
import { LiveAI, loadProvider } from './ai/llm.js';
import { fmtCash } from './core/math.js';

const $ = (s) => document.querySelector(s);
const params = new URLSearchParams(location.search);
const canvas = $('#game');
const renderer = new Renderer(canvas);
const audio = new Audio();
const input = new Input(document);
const hud = new Hud(document);
const provider = loadProvider();
const ai = new LiveAI(provider);
const STEP = 1 / 60;

let mode = 'title';
let sim = null, director = null, autopilot = null, acc = 0, last = performance.now(), endShownAt = 0;
const demo = params.has('demo'); // used to record the trailer: the autopilot drives a real night

function today() { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; }
function randomSeed() { return Math.random().toString(36).slice(2, 8); }

const settings = JSON.parse(localStorage.getItem('heatwave.settings') || '{}');
$('#opt-ai').checked = settings.ai ?? !!provider;
$('#opt-voice').checked = settings.voice ?? true;
$('#opt-music').checked = settings.music ?? true;
if (!provider) { $('#opt-ai').checked = false; $('#opt-ai').disabled = true; }
$('#seed').value = params.get('seed') || today();
function saveSettings() {
  localStorage.setItem('heatwave.settings', JSON.stringify({ ai: $('#opt-ai').checked, voice: $('#opt-voice').checked, music: $('#opt-music').checked }));
}
['#opt-ai', '#opt-voice', '#opt-music'].forEach((s) => $(s).addEventListener('change', saveSettings));
showBest();

function showBest() {
  const best = JSON.parse(localStorage.getItem('heatwave.best') || '{}');
  const seed = $('#seed').value.trim();
  $('#best').textContent = best[seed] ? `Your best night in city “${seed}”: ${fmtCash(best[seed])}` : '';
}
$('#seed').addEventListener('input', showBest);

// ---- attract mode: the autopilot drives a city behind the title screen ----
function startAttract() {
  sim = new Sim({ seed: 'attract-' + randomSeed(), content: pack, night: 1e9 });
  autopilot = new Autopilot({ drift: true });
  director = null;
  renderer.attach(sim);
  mode = 'title';
}

function startNight(seed) {
  audio.start();
  audio.setMusic($('#opt-music').checked);
  audio.voiceOn = $('#opt-voice').checked;
  const useAI = $('#opt-ai').checked && !!provider;
  const night = Math.min(600, Math.max(30, Number(params.get('night')) || 240)); // ?night= shortens a night for testing
  sim = new Sim({ seed, content: pack, night });
  autopilot = demo ? new Autopilot({ drift: true }) : null;
  director = new Director({ pack, ai: useAI ? ai : null, seed, say: (line) => onSay(line) });
  renderer.attach(sim);
  hud.reset(sim, useAI ? ai : null);
  { const q = new URLSearchParams(location.search); q.set('seed', seed); history.replaceState(null, '', '?' + q.toString()); }
  mode = 'play';
  for (const id of ['#title', '#end', '#pause']) $(id).classList.add('hidden');
  $('#hud').classList.remove('hidden');
  if (matchMedia('(pointer: coarse)').matches) $('#touch').classList.remove('hidden');
}

function onSay(line) {
  hud.radio(line);
  if (line.source === 'live' || line.important || Math.random() < 0.6) audio.speak(line.text);
}

// ---- events -> juice (popups, sound, shake) ----
function feedback(events) {
  const p = sim.player;
  for (const e of events) {
    switch (e.type) {
      case 'job_start': audio.sfxPickup(); renderer.popup('CARGO LOADED', p.x, p.y - 30, '#40e6ff'); break;
      case 'job_complete': audio.sfxCash(); renderer.popup('+' + fmtCash(e.pay), p.x, p.y - 30, '#8dffb0'); renderer.burst(p.x, p.y, 'rgba(120,255,170,A)', 24); break;
      case 'job_failed': audio.sfxFail(); renderer.popup(e.busted ? 'CARGO SEIZED' : 'TOO LATE', p.x, p.y - 30, '#ff5070'); break;
      case 'drift': audio.sfxCash(); renderer.popup(`DRIFT ${e.seconds}s +${fmtCash(e.amount)}`, p.x, p.y - 30, '#ff9ccb'); break;
      case 'near_miss': renderer.popup(`NEAR MISS +${fmtCash(e.amount)}`, p.x, p.y - 40, '#ffd640'); break;
      case 'crash': audio.sfxCrash(e.impact / 400); renderer.shake(Math.min(14, e.impact / 30)); renderer.burst(p.x, p.y, 'rgba(255,200,90,A)', 8); break;
      case 'heat_up': hud.flashStars(); break;
      case 'busted': audio.sfxFail(); renderer.shake(16); break;
      case 'spray': renderer.popup('FRESH PAINT — HEAT GONE', p.x, p.y - 30, '#50ffaa'); renderer.burst(p.x, p.y, 'rgba(80,255,170,A)', 30); break;
    }
  }
}

function showEnd() {
  mode = 'end';
  endShownAt = performance.now();
  const sum = sim.summary();
  const best = JSON.parse(localStorage.getItem('heatwave.best') || '{}');
  const isBest = !best[sim.seed] || sum.cash > best[sim.seed];
  if (isBest) { best[sim.seed] = sum.cash; localStorage.setItem('heatwave.best', JSON.stringify(best)); }
  $('#paper-date').textContent = `Morning edition · city “${sim.seed}” · ${new Date().toDateString()}`;
  $('#paper-stats').innerHTML = [
    ['Cash', fmtCash(sum.cash) + (isBest ? ' ★' : '')], ['Deliveries', sum.jobs], ['Busts', `${sum.busts}/${MAX_BUSTS}`],
    ['Failed', sum.failed], ['Best drift', sum.bestDrift + 's'], ['Near misses', sum.nearMisses],
  ].map(([k, v]) => `<div><b>${v}</b>${k}</div>`).join('');
  renderPaper();
  $('#end').classList.remove('hidden');
  $('#touch').classList.add('hidden');
}

function renderPaper() {
  const h = director.headline;
  if (!h) return;
  $('#paper-headline').textContent = h.headline;
  $('#paper-sub').textContent = h.subhead;
  $('#paper-quote').textContent = h.quote ? `“${h.quote}” — Rex Static, HEATWAVE 98.7 FM` : '';
  const s = director.stats;
  let note;
  if (h.pending) note = `<span class="spin">◐</span> Rex is phoning the live AI for tomorrow's front page${ai.secondsUntilSlot() > 0 ? ` (free-tier slot opens in ${ai.secondsUntilSlot()}s)` : '…'} — the pack edition is shown meanwhile.`;
  else note = h.source === 'live' ? 'Front page written live by AI from what you did tonight.' : 'Front page from the offline AI-written pack (live AI unavailable).';
  note += ` · Tonight's radio: ${s.live} live AI lines, ${s.pack} pack lines, ${s.liveRequests} live requests (${s.liveFailed} fell back).`;
  $('#paper-ai').innerHTML = note;
}

// ---- main loop ----
function loop(now) {
  const dt = Math.min(0.1, (now - last) / 1000); last = now;
  if (mode === 'title' && sim) {
    acc += dt;
    while (acc >= STEP) { sim.step(STEP, autopilot.input(sim, STEP)); sim.drain(); acc -= STEP; }
    renderer.frame(dt);
  } else if (mode === 'play') {
    if (input.consume('KeyP') || input.consume('Escape')) { mode = 'pause'; $('#pause').classList.remove('hidden'); audio.stopVoice(); }
    if (input.consume('KeyM')) { audio.setMusic(!audio.musicOn); }
    if (input.consume('KeyV')) { audio.voiceOn = !audio.voiceOn; if (!audio.voiceOn) audio.stopVoice(); hud.toast(audio.voiceOn ? 'DJ voice on' : 'DJ voice off'); }
    acc += dt;
    let steps = 0;
    while (acc >= STEP && steps < 6) {
      const cmd = autopilot ? autopilot.input(sim, STEP) : input.read();
      sim.step(STEP, cmd);
      const events = sim.drain();
      if (events.length) { feedback(events); director.onEvents(events, sim); }
      acc -= STEP; steps++;
      if (sim.over) break;
    }
    if (steps === 0) director.onEvents([], sim);
    renderer.frame(dt);
    hud.update(sim, renderer, director);
    if (sim.over && !endShownAt) { endShownAt = -1; setTimeout(showEnd, 1600); }
  } else if (mode === 'end') {
    renderer.frame(dt * 0.3);
    director.pump(sim);
    renderPaper();
  } else if (mode === 'pause') {
    if (input.consume('KeyP') || input.consume('Escape')) resume();
    renderer.frame(0);
  }
  audio.update(sim, mode !== 'play');
  input.endFrame();
  requestAnimationFrame(loop);
}
function resume() { mode = 'play'; $('#pause').classList.add('hidden'); last = performance.now(); }

$('#btn-start').onclick = () => { endShownAt = 0; startNight($('#seed').value.trim() || today()); };
$('#btn-daily').onclick = () => { $('#seed').value = today(); showBest(); endShownAt = 0; startNight(today()); };
$('#btn-random').onclick = () => { $('#seed').value = randomSeed(); showBest(); };
$('#btn-resume').onclick = resume;
$('#btn-quit').onclick = () => { $('#pause').classList.add('hidden'); sim.t = sim.night; mode = 'play'; };
$('#btn-again').onclick = () => { endShownAt = 0; startNight(sim.seed); };
$('#btn-menu').onclick = () => { $('#end').classList.add('hidden'); $('#hud').classList.add('hidden'); $('#title').classList.remove('hidden'); showBest(); startAttract(); };
$('#btn-share').onclick = async () => {
  const url = `${location.origin}${location.pathname}?seed=${encodeURIComponent(sim.seed)}`;
  try { await navigator.clipboard.writeText(url); hud.toast('City link copied'); } catch { prompt('Share this city:', url); }
};
addEventListener('keydown', (e) => {
  if (mode === 'title' && e.code === 'Enter') $('#btn-start').click();
  else if (mode === 'end' && e.code === 'Enter' && performance.now() - endShownAt > 1200) $('#btn-again').click();
});

addEventListener('resize', () => renderer.resize());
renderer.resize();
startAttract();
if (params.has('autostart') || demo) startNight($('#seed').value.trim() || today());
requestAnimationFrame(loop);
window.__heatwave = { get sim() { return sim; }, get director() { return director; }, ai, clockString };
