// Template filling for pack lines and live lines. Unknown or missing placeholders make a line unusable.
export const PLACEHOLDERS = ['district', 'cargo', 'client', 'cash', 'stars', 'jobs', 'busts'];

export function placeholdersIn(s) { return [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]); }

export function fill(template, vars) {
  let ok = true;
  const out = String(template).replace(/\{(\w+)\}/g, (_, k) => {
    if (vars[k] === undefined || vars[k] === null || vars[k] === '') { ok = false; return ''; }
    return String(vars[k]);
  });
  return ok ? out.charAt(0).toUpperCase() + out.slice(1) : null;
}

// Picks a line for an event, avoiding recent repeats and lines whose placeholders can't be filled.
export class LinePicker {
  constructor(rng) { this.rng = rng; this.used = new Map(); }
  pick(lines, vars, key = 'x') {
    if (!lines || !lines.length) return null;
    const used = this.used.get(key) || [];
    const order = lines.map((_, i) => i).sort(() => this.rng.next() - 0.5);
    const fresh = order.filter((i) => !used.includes(i));
    for (const i of [...fresh, ...order]) {
      const s = fill(lines[i], vars);
      if (s) {
        used.push(i); if (used.length > Math.min(5, lines.length - 1)) used.shift();
        this.used.set(key, used);
        return s;
      }
    }
    return null;
  }
}
