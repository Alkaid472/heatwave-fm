"""Generate the offline content pack for HEATWAVE FM with a free LLM (Kilo AI Gateway).

usage: python3 tools/gen_pack.py [model]   -> writes tools/pack_raw_<n>.json
The raw output is then validated/cleaned by tools/build_pack.py into src/data/pack.js.
"""
import json, sys, time, urllib.request, pathlib

MODEL = sys.argv[1] if len(sys.argv) > 1 else "nvidia/nemotron-3-ultra-550b-a55b:free"
URL = "https://ai-gateway.kilo.ai/api/v1/chat/completions"

PROMPT = """You are the writers' room for an ORIGINAL arcade game called HEATWAVE FM.
Setting: Port Solana, a fictional neon beach city at night (1980s-meets-today synthwave vibe).
The player is an unnamed getaway courier hauling odd, mostly harmless cargo for colourful clients
while the police chase them. The late-night radio DJ "Rex Static" on HEATWAVE 98.7 FM narrates
the player's night live. Tone: PG-13, witty, warm, a little absurd. No real brands, no real people,
no real games or franchises, no slurs, no graphic violence, no drugs or weapons as cargo.

Return ONLY one JSON object (no markdown fences) with exactly these keys:
{
 "districts": [4 objects {"name": str (2-3 words), "blurb": str (<= 12 words)}],
 "clients": [8 objects {"name": str (a quirky character name), "tagline": str (<= 10 words)}],
 "cargo": [16 objects {"name": str (lowercase, 2-5 words, harmless but funny, e.g. "a crate of angry lobsters"), "risk": 1|2|3}],
 "dj": {
   "night_start": [8 strings], "job_start": [8], "job_complete": [8], "job_failed": [8],
   "busted": [8], "heat_up": [8], "heat_lost": [8], "drift": [8], "near_miss": [8],
   "spray": [8], "idle": [8], "night_end": [8]
 },
 "briefings": [10 strings: what the client tells the courier when offering a job],
 "headlines": {"good": [6], "mid": [6], "bad": [6]}
}
What each DJ event means (write lines that fit exactly this moment):
- night_start: the show opens at 22:00, the courier starts the night shift.
- job_start: the courier just picked up {cargo} from {client} and must race it across town to {district}.
- job_complete: the courier delivered {cargo} for {client} and got paid {cash}.
- job_failed: the clock ran out (or the courier got caught) and {cargo} never reached {client}.
- busted: police boxed the courier in and stopped them; they lose {cash} and restart at the safehouse.
- heat_up: police heat just rose to {stars} stars (1-5); more cruisers are coming.
- heat_lost: the courier shook every cruiser; heat is back to zero. (Do not use {stars} here.)
- drift: the courier just held a long, stylish handbrake drift and earned {cash} in style points.
- near_miss: the courier flew past a police cruiser by inches at full speed.
- spray: the courier ducked into a Paint & Spray garage for a quick new paint job, so the cops lost track of the car.
- idle: filler between events: weather, the city at night, a call-in, a song intro.
- night_end: 04:00, the shift and the show are over.
Rex Static's voice: a smooth, self-amused late-night DJ who treats the courier as his favourite listener,
uses vivid little images of the city, and occasionally talks to "you" directly. Vary the sentence shapes.
Example of the style (do not reuse): "That's the third angry-lobster delivery this week, Port Solana. Somebody down at the docks is running a seafood syndicate."

Rules for the strings:
- Every DJ line is one or two short spoken sentences, 10 to 24 words, said by Rex Static on air. No two lines alike.
- You MAY use these placeholders and no others: {district} {cargo} {client} {cash} {stars} {jobs} {busts}.
  {cash} is a dollar amount already formatted like $1,250. {stars} is a number 1-5 (police heat level).
- job_start/job_complete/job_failed/briefings should use {cargo} and/or {client} and/or {district}.
- busted lines may use {cash}; heat_up lines may use {stars}.
- briefings are spoken by the client in first person, max 25 words, and must contain {cargo} and {district}.
- headlines are newspaper front-page headlines (max 12 words) for the morning after; use {cash} {jobs} {busts} where natural.
  good = a legendary night, mid = an average night, bad = a disaster.
"""

def ask():
    body = {"model": MODEL, "max_tokens": 16000, "temperature": 0.9,
            "messages": [{"role": "user", "content": PROMPT}]}
    req = urllib.request.Request(URL, data=json.dumps(body).encode(), headers={"content-type": "application/json"})
    t = time.time()
    with urllib.request.urlopen(req, timeout=300) as r:
        d = json.loads(r.read())
    return d, time.time() - t

if __name__ == "__main__":
    out = pathlib.Path(__file__).parent
    d, secs = ask()
    n = len(list(out.glob("pack_raw_*.json"))) + 1
    meta = {"model": MODEL, "seconds": round(secs, 1), "generated_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "prompt": PROMPT, "response": d}
    (out / f"pack_raw_{n}.json").write_text(json.dumps(meta, ensure_ascii=False, indent=1))
    print("wrote", n, secs, d.get("choices", [{}])[0].get("message", {}).get("content", "")[:300])
