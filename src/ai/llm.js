// Live LLM client with a strict call budget. The free Pollinations endpoint allows one reply per
// ~45 s per player IP, so the client never has more than one request in flight, respects the
// server's retry hints, and reports its state so the game can fall back instead of waiting.

export const DEFAULT_PROVIDER = {
  id: 'pollinations',
  label: 'Pollinations (free, no key)',
  url: 'https://text.pollinations.ai/openai',
  model: 'openai',
  minGapMs: 46000,
};

export function loadProvider(storage = globalThis.localStorage, search = globalThis.location?.search || '') {
  const params = new URLSearchParams(search);
  if (params.get('ai') === 'off') return null;
  try {
    const custom = storage && JSON.parse(storage.getItem('heatwave.ai') || 'null');
    if (custom && custom.url) return { id: 'custom', label: 'Custom endpoint', minGapMs: 4000, model: 'gpt-4o-mini', ...custom };
  } catch { /* ignore bad settings */ }
  return { ...DEFAULT_PROVIDER };
}

export class LiveAI {
  constructor(provider, { fetchImpl = globalThis.fetch?.bind(globalThis), now = () => Date.now() } = {}) {
    this.p = provider;
    this.fetch = fetchImpl;
    this.now = now;
    this.inFlight = false;
    this.nextSlotAt = 0;
    this.stats = { calls: 0, ok: 0, failed: 0, lastMs: 0, lastError: '' };
    this.failStreak = 0;
  }
  get enabled() { return !!this.p && !!this.fetch; }
  canCall() { return this.enabled && !this.inFlight && this.now() >= this.nextSlotAt; }
  secondsUntilSlot() { return this.enabled ? Math.max(0, Math.ceil((this.nextSlotAt - this.now()) / 1000)) : Infinity; }
  get status() {
    if (!this.enabled) return 'off';
    if (this.inFlight) return 'thinking';
    if (this.failStreak >= 3) return 'offline';
    return this.now() >= this.nextSlotAt ? 'ready' : 'cooldown';
  }

  async chat(messages, { maxTokens = 260, timeoutMs = 30000, temperature = 0.95 } = {}) {
    if (!this.canCall()) return { ok: false, error: 'budget' };
    this.inFlight = true; this.stats.calls++;
    const t0 = this.now();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
    try {
      const headers = { 'content-type': 'application/json' };
      if (this.p.key) headers.authorization = 'Bearer ' + this.p.key;
      const res = await this.fetch(this.p.url, {
        method: 'POST', headers, signal: ctrl?.signal,
        body: JSON.stringify({ model: this.p.model, messages, max_tokens: maxTokens, temperature }),
      });
      const raw = await res.text();
      let data = null; try { data = JSON.parse(raw); } catch { /* not json */ }
      if (!res.ok) {
        const msg = (data && (data.error?.message || data.message)) || raw.slice(0, 160);
        const m = /retry after (\d+)\s*s/i.exec(msg) || [null, res.headers?.get?.('retry-after')];
        const wait = Math.max(Number(m[1]) || 0, res.status === 402 || res.status === 429 ? 45 : 12) * 1000;
        this.nextSlotAt = this.now() + wait;
        return this.fail(`HTTP ${res.status}: ${msg}`, res.status >= 500 || res.status === 402 || res.status === 429);
      }
      const text = data?.choices?.[0]?.message?.content ?? '';
      this.stats.ok++; this.stats.lastMs = this.now() - t0; this.failStreak = 0;
      this.nextSlotAt = this.now() + this.p.minGapMs;
      return { ok: true, text, ms: this.stats.lastMs };
    } catch (e) {
      this.nextSlotAt = this.now() + 15000;
      return this.fail(e.name === 'AbortError' ? 'timeout' : String(e.message || e), false);
    } finally {
      if (timer) clearTimeout(timer);
      this.inFlight = false;
    }
  }
  fail(error, transient) {
    this.stats.failed++; this.stats.lastError = error;
    if (!transient) this.failStreak++;
    return { ok: false, error };
  }
}

// --- output hygiene: the model's text never reaches the screen unchecked ---
const BANNED = /(as an ai|language model|i cannot|i can't help|pollinations|sponsor|http|www\.|<|>)/i;

export function cleanLine(text, maxLen = 200) {
  if (typeof text !== 'string') return null;
  let s = text.split(/\n/).map((l) => l.trim()).find((l) => l && !/^(-{3,}|\*{3,}|#)/.test(l)) || '';
  s = s.replace(/^\s*(rex static|rex|dj)\s*:\s*/i, '').replace(/^["'“”‘’*\s]+|["'“”‘’*\s]+$/g, '').replace(/\s+/g, ' ');
  if (!s || s.length < 6 || BANNED.test(s)) return null;
  if (s.length > maxLen) {
    const cut = s.slice(0, maxLen);
    const end = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    s = end > 40 ? cut.slice(0, end + 1) : cut.replace(/\s+\S*$/, '') + '…';
  }
  return s;
}

export function parseJsonObject(text) {
  if (typeof text !== 'string') return null;
  const start = text.indexOf('{'), end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try { const o = JSON.parse(text.slice(start, end + 1)); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; }
}
