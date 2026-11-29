"""Generate speech clips with edge-tts (free Microsoft neural voices, no key).

Usage: python scripts/gen_tts.py jobs.json
jobs.json is a list of {"text": ..., "voice": ..., "out": ..., "rate"?: "+0%", "pitch"?: "+0Hz"}.
Existing files are skipped.
Used for two things: the app's spoken Tamil lines (public/audio) and the
calibration clips for the scorer (scripts/calibrate.mjs).
"""
import asyncio
import json
import os
import sys

import edge_tts


async def make(job, sem):
    if os.path.exists(job["out"]) and os.path.getsize(job["out"]) > 0:
        return "skip"
    async with sem:
        for attempt in range(3):
            try:
                os.makedirs(os.path.dirname(job["out"]) or ".", exist_ok=True)
                await edge_tts.Communicate(job["text"], job["voice"], rate=job.get("rate", "+0%"),
                                         pitch=job.get("pitch", "+0Hz")).save(job["out"])
                return "ok"
            except Exception as exc:  # network hiccups: retry a couple of times
                if attempt == 2:
                    print(f"FAILED {job['out']}: {exc}", file=sys.stderr)
                    return "fail"
                await asyncio.sleep(1.5)


async def main(path):
    with open(path, encoding="utf-8") as f:
        jobs = json.load(f)
    sem = asyncio.Semaphore(6)
    results = await asyncio.gather(*(make(j, sem) for j in jobs))
    print({r: results.count(r) for r in set(results)})


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1]))
